import { displayLabel } from '../lib/displayBrand.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { many, one, withTx } from '../db.js';
import { conflict, notFound, unprocessable } from '../lib/errors.js';
import { requireVeo, signLinkToken } from '../lib/tokens.js';
import { MINIAPPS, type MiniappId, type VeoCtx } from './context.js';
import { reversePlace, searchPlaces } from './places.js';
import { fareFor, fareOptions, routeKm, VEHICLE_NAME, type VehicleType } from './pricing.js';
import { dispatchTrip, expireStaleOffers, syncBattery } from './dispatch.js';

const pointSchema = z.object({ name: z.string().min(1), lat: z.number(), lng: z.number() });

export async function veoCustomerRoutes(app: FastifyInstance, ctx: VeoCtx) {
  const { db } = ctx;

  app.get('/places', async (req) => {
    await requireVeo(req);
    const { q, lat, lng } = z.object({ q: z.string().max(120).default(''), lat: z.coerce.number().optional(), lng: z.coerce.number().optional() }).parse(req.query);
    return { places: await searchPlaces(q, lat != null && lng != null ? { lat, lng } : undefined) };
  });

  // Tọa độ → địa chỉ (vị trí hiện tại, ghim trên bản đồ)
  app.get('/places/reverse', async (req) => {
    await requireVeo(req);
    const { lat, lng } = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).parse(req.query);
    return { place: await reversePlace(lat, lng) };
  });

  app.post('/fare-estimate', async (req) => {
    await requireVeo(req, 'customer');
    const { pickup, dropoff } = z.object({ pickup: pointSchema, dropoff: pointSchema }).parse(req.body);
    return fareOptions(pickup, dropoff);
  });

  async function reloopArea(p: { lat: number; lng: number }): Promise<{ supported: boolean; areaName: string | null; unavailable?: boolean }> {
    try {
      const r = await ctx.reloop('GET', `/integration/v1/areas/check?lat=${p.lat}&lng=${p.lng}`);
      if (r.status < 400 && typeof r.body?.supported === 'boolean') {
        return { supported: r.body.supported, areaName: r.body.areaName ?? null };
      }
    } catch { /* TTAP vẫn cho đặt xe thường khi dịch vụ pin gián đoạn. */ }
    return { supported: false, areaName: null, unavailable: true };
  }
  async function heldSubmission(customerId: string) {
    try {
      const r = await ctx.reloop('GET', `/integration/v1/customers/${encodeURIComponent(customerId)}/held-submission`);
      if (r.status < 400 && r.body?.submission !== undefined) return r.body.submission;
    } catch { /* undefined là lỗi kết nối, null là không có lượt chờ. */ }
    return undefined;
  }

  // Lượt pin "Chờ ghép" của khách: màn đặt xe hiện để khách biết sẽ tự gửi kèm
  app.get('/reloop/held', async (req) => {
    const me = await requireVeo(req, 'customer');
    const s = await heldSubmission(me.sub);
    if (s === undefined) return { submission: null, unavailable: true };
    return {
      submission: s ? { submissionId: s.id, code: s.code, totalCount: s.totalCount, estimatedGrams: s.estimatedGrams, estimatedPoints: s.estimatedPoints,
        heldReason: s.held?.reason ?? null, heldAt: s.held?.at ?? null } : null
    };
  });

  // ---------- FR-04: hỏi ReLoop khu vực đón có hỗ trợ "Gửi pin cũ" ----------
  app.get('/reloop/availability', async (req) => {
    const me = await requireVeo(req, 'customer');
    const { lat, lng } = z.object({ lat: z.coerce.number(), lng: z.coerce.number() }).parse(req.query);
    const grant = await one(db, `SELECT 1 FROM veo.miniapp_grants WHERE user_id = $1 AND app_id = 'reloop' AND revoked_at IS NULL`, [me.sub]);
    // NFR-11: ReLoop lỗi thì ẩn nút, việc đặt xe vẫn bình thường
    const a = await reloopArea({ lat, lng });
    return { show: a.supported, areaName: a.areaName, linked: !!grant, ...(a.unavailable ? { unavailable: true } : {}) };
  });

  // ---------- Đặt chuyến (có thể kèm lượt gửi pin) ----------
  app.post('/trips', async (req, reply) => {
    const me = await requireVeo(req, 'customer');
    const body = z.object({
      pickup: pointSchema, dropoff: pointSchema,
      vehicleType: z.enum(['bike', 'car4', 'car7']),
      reloopSubmissionId: z.uuid().optional(),
      /** Khách tắt "gửi kèm" lượt pin đang Chờ ghép cho riêng chuyến này */
      skipHeldBattery: z.boolean().optional(),
      paymentMethod: z.enum(['cash', 'transfer']).default('cash'),
      promoCode: z.string().max(20).optional()
    }).parse(req.body);
    // Lượt pin "Chờ ghép" từ chuyến trước tự gắn vào chuyến này nếu điểm đón trong khu vực có ReLoop
    let submissionId = body.reloopSubmissionId ?? null;
    if (!submissionId && !body.skipHeldBattery) {
      const held = await heldSubmission(me.sub);
      if (held && (await reloopArea(body.pickup)).supported) submissionId = held.id;
    }
    const km = routeKm(body.pickup, body.dropoff);
    const trip = await withTx(db, async (tx) => {
      // Tuần tự hóa hai lần bấm đặt xe, kể cả khi không có mã giảm.
      await tx.query('SELECT id FROM veo.users WHERE id = $1 FOR UPDATE', [me.sub]);
      const active = await one(tx, `SELECT id FROM veo.trips WHERE customer_id = $1 AND status IN ('searching','assigned','arrived','in_progress')`, [me.sub]);
      if (active) throw conflict('active_trip_exists', 'Bạn đang có một chuyến chưa kết thúc', { tripId: active.id });
      const fare = fareFor(body.vehicleType, km);
      let discount = 0; let promo: string | null = null;
      if (body.promoCode) {
        const p = await one(tx, `SELECT * FROM veo.promo_codes WHERE code = $1 AND user_id = $2 AND used_at IS NULL AND used_trip_id IS NULL AND valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date FOR UPDATE`, [body.promoCode, me.sub]);
        if (!p) throw unprocessable('invalid_promo', 'Mã giảm giá không hợp lệ hoặc đã dùng');
        const scope = body.vehicleType === 'bike' ? 'bike' : 'car';
        if (p.vehicle_scope !== 'all' && p.vehicle_scope !== scope)
          throw unprocessable('promo_vehicle_mismatch', 'Mã giảm giá không áp dụng cho loại xe này. Chọn mã khác hoặc bỏ mã.');
        discount = Math.min(fare, p.discount_vnd ?? Math.min(Math.round(fare * (p.discount_pct ?? 0) / 100), p.max_vnd ?? fare));
        if (!(discount > 0)) throw unprocessable('invalid_promo', 'Mã không có giá trị giảm. Hãy chọn mã khác.');
        promo = p.code;
      }
      const trip = await one(tx, `INSERT INTO veo.trips (customer_id, vehicle_type, pickup, dropoff, distance_km, fare, status, reloop_submission_id, payment_method, promo_code, discount_vnd)
        VALUES ($1,$2,$3,$4,$5,$6,'searching',$7,$8,$9,$10) RETURNING id, code`,
        [me.sub, body.vehicleType, JSON.stringify(body.pickup), JSON.stringify(body.dropoff), km, fare, submissionId, body.paymentMethod, promo, discount]);
      if (body.paymentMethod==='transfer' && fare===discount)
        await tx.query("UPDATE veo.trips SET paid_at=now(),payment_ref='COVERED' WHERE id=$1",[trip.id]);
      if (submissionId) await tx.query(`UPDATE veo.trips SET battery_sync = '{"action":"book"}' WHERE id = $1`, [trip.id]);
      if (promo) await tx.query('UPDATE veo.promo_codes SET used_trip_id = $2 WHERE code = $1', [promo, trip.id]);
      return trip;
    });
    if (submissionId) {
      const r = await ctx.reloop('POST', '/integration/v1/trips/battery-booked',
        { externalTripId: trip.code, externalCustomerId: me.sub, submissionId }).catch(() => null);
      const ok = r?.status === 200 && r.body?.accepted === true && r.body.submission?.id === submissionId;
      const confirmed = ok && await db.query(`UPDATE veo.trips SET battery_sync = NULL WHERE id = $1
        AND status = 'searching' AND battery_sync->>'action' = 'book'`, [trip.id]);
      if (!confirmed || !confirmed.rowCount) {
        await db.query(`UPDATE veo.trips SET status = 'cancelled', battery_sync = '{"action":"cancel"}', updated_at = now()
          WHERE id = $1 AND status = 'searching' AND battery_sync->>'action' = 'book'`, [trip.id]);
        await syncBattery(ctx, trip.id);
        throw conflict('battery_booking_failed', 'Chưa xác nhận được lượt gửi pin. Chuyến chưa được đặt. Hãy kiểm tra lượt gửi rồi thử lại.');
      }
    }
    await dispatchTrip(ctx, trip.id);
    reply.code(201);
    return getTrip(trip.id, me.sub);
  });

  app.get('/trips/current', async (req) => {
    const me = await requireVeo(req, 'customer');
    await expireStaleOffers(ctx);
    const t = await one(db, `SELECT id FROM veo.trips WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1`, [me.sub]);
    return { trip: t ? await getTrip(t.id, me.sub) : null };
  });

  app.get('/trips', async (req) => {
    const me = await requireVeo(req, 'customer');
    const rows = await many(db, `SELECT id FROM veo.trips WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`, [me.sub]);
    return { trips: await Promise.all(rows.map((r) => getTrip(r.id, me.sub, false))) };
  });

  app.get('/trips/:id', async (req) => {
    const me = await requireVeo(req, 'customer');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return getTrip(id, me.sub);
  });

  app.post('/trips/:id/cancel', async (req) => {
    const me = await requireVeo(req, 'customer');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const t = await withTx(db, async (tx) => {
      const t = await one(tx, 'SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2 FOR UPDATE', [id, me.sub]);
      if (!t) throw notFound('Không tìm thấy chuyến');
      if (!['searching', 'assigned', 'arrived'].includes(t.status)) throw conflict('cannot_cancel', 'Chuyến đã bắt đầu, không hủy được');
      const refund=t.payment_method==='transfer' && t.paid_at && t.fare>t.discount_vnd
        ? (t.payment_simulated ? 'reversed' : 'pending') : null;
      await tx.query(`UPDATE veo.trips SET status='cancelled',updated_at=now(),refund_status=$2,
        battery_sync=CASE WHEN reloop_submission_id IS NOT NULL THEN '{"action":"cancel"}'::jsonb END,
        refund_requested_at=CASE WHEN $2::text IS NOT NULL THEN now() END WHERE id=$1`, [id,refund]);
      if (refund) await ctx.notifyUser(tx,me.sub,'Đã hủy chuyến '+t.code,refund==='reversed'
        ? 'Đã hoàn tác thanh toán thử nghiệm. Không phát sinh giao dịch ngân hàng.'
        : 'Đã ghi nhận yêu cầu hoàn tiền. Liên hệ hỗ trợ để đối soát với ngân hàng.',{tripId:id});
      await tx.query(`UPDATE veo.trip_offers SET status = 'expired' WHERE trip_id = $1 AND status = 'pending'`, [id]);
      if (t.driver_id) await ctx.notifyUser(tx, t.driver_id, 'Khách đã hủy chuyến', `Chuyến ${t.code} đã bị hủy`, { tripId: id });
      return t;
    });
    if (t.reloop_submission_id) await syncBattery(ctx, id);
    return getTrip(id, me.sub);
  });

  // ---------- Thông báo (bao gồm thông báo do ReLoop gửi qua TTAP) ----------
  app.get('/notifications', async (req) => {
    const me = await requireVeo(req);
    const { since } = z.object({ since: z.iso.datetime().optional() }).parse(req.query);
    const rows = await many(db, `SELECT id, source, title, body, data, created_at AS "createdAt", read_at AS "readAt" FROM veo.notifications
      WHERE user_id = $1 AND ($2::timestamptz IS NULL OR created_at > $2) ORDER BY created_at DESC LIMIT 30`, [me.sub, since ?? null]);
    return { notifications: rows.map(r => ({ ...r, body: displayLabel(r.body) })) };
  });

  // ---------- Nền tảng miniapp ----------
  app.get('/miniapps', async (req) => {
    const me = await requireVeo(req);
    const grants = await many(db, `SELECT app_id, scopes FROM veo.miniapp_grants WHERE user_id = $1 AND revoked_at IS NULL`, [me.sub]);
    return { miniapps: Object.values(MINIAPPS).map(({ driverScopes, ...m }) => ({ ...m, scopes: me.role === 'driver' ? driverScopes : m.scopes, granted: grants.some((g) => g.app_id === m.id) })) };
  });

  // Người dùng bấm "Cho phép" trên bảng hỏi quyền của TTAP
  app.post('/miniapps/:appId/grants', async (req) => {
    const me = await requireVeo(req);
    const { appId } = z.object({ appId: z.enum(Object.keys(MINIAPPS) as [MiniappId]) }).parse(req.params);
    const scopes = (me.role === 'driver' ? MINIAPPS[appId].driverScopes : MINIAPPS[appId].scopes).map((s) => s.id);
    await db.query(`INSERT INTO veo.miniapp_grants (user_id, app_id, scopes) VALUES ($1,$2,$3)
      ON CONFLICT (user_id, app_id) DO UPDATE SET scopes = EXCLUDED.scopes, granted_at = now(), revoked_at = NULL`, [me.sub, appId, scopes]);
    return { granted: true, scopes };
  });

  // Thu hồi quyền (người dùng tắt tính năng trong Tài khoản)
  app.delete('/miniapps/:appId/grants', async (req) => {
    const me = await requireVeo(req);
    const { appId } = z.object({ appId: z.enum(Object.keys(MINIAPPS) as [MiniappId]) }).parse(req.params);
    await db.query(`UPDATE veo.miniapp_grants SET revoked_at = now() WHERE user_id = $1 AND app_id = $2`, [me.sub, appId]);
    return { granted: false };
  });

  // SDK veo.login(): cấp link token ngắn hạn cho miniapp (FR-01)
  app.post('/miniapps/:appId/link-token', async (req) => {
    const me = await requireVeo(req);
    const { appId } = z.object({ appId: z.enum(Object.keys(MINIAPPS) as [MiniappId]) }).parse(req.params);
    const g = await one(db, `SELECT 1 FROM veo.miniapp_grants WHERE user_id = $1 AND app_id = $2 AND revoked_at IS NULL`, [me.sub, appId]);
    if (!g) throw unprocessable('grant_required', 'Bạn chưa cho phép miniapp này dùng tài khoản TTAP');
    return { linkToken: await signLinkToken({ sub: me.sub, role: me.role, app: appId }), expiresInSec: 300 };
  });

  async function getTrip(id: string, customerId: string, withBattery = true) {
    const t = await one(db, `SELECT t.*, u.name AS driver_name, d.vehicle_name, d.plate, d.rating, d.lat AS driver_lat, d.lng AS driver_lng
      FROM veo.trips t LEFT JOIN veo.users u ON u.id = t.driver_id LEFT JOIN veo.drivers d ON d.user_id = t.driver_id
      WHERE t.id = $1 AND t.customer_id = $2`, [id, customerId]);
    if (!t) throw notFound('Không tìm thấy chuyến');
    let battery = null;
    // Tài xế chuyến này không nhận pin → app khách hiện rõ, lượt gửi đang "Chờ ghép"
    let batteryHeld: null | { submissionId: string; code: string | null; reason: string; at: string } = t.battery_note
      ? { submissionId: t.battery_note.submissionId, code: t.battery_note.code, reason: t.battery_note.reason, at: t.battery_note.at } : null;
    let batterySyncPending = !!t.battery_sync;
    let released = false;
    if (withBattery && t.reloop_submission_id && !batterySyncPending && t.status !== 'cancelled') {
      const r = await ctx.reloop('GET', `/integration/v1/trips/${encodeURIComponent(t.code)}/battery`).catch(() => null);
      if (r?.status === 200 && r.body?.hasBattery === true && r.body.submission?.id === t.reloop_submission_id) {
        const s = r.body.submission;
        battery = { submissionId: s.id, code: s.code, status: s.status, statusLabel: s.statusLabel, totalCount: s.totalCount, estimatedGrams: s.estimatedGrams, qrCode: s.qrCode };
      } else if (r?.status === 200 && r.body?.hasBattery === false && r.body.held?.submissionId === t.reloop_submission_id) {
        batteryHeld = r.body.held;
      } else if (r?.status === 200 && r.body?.hasBattery === false && r.body.releasedId === t.reloop_submission_id) {
        released = true;
      } else batterySyncPending = true;
    }
    return {
      id: t.id, code: t.code, status: t.status, vehicleType: t.vehicle_type, vehicleName: VEHICLE_NAME[t.vehicle_type as VehicleType],
      pickup: t.pickup, dropoff: t.dropoff, distanceKm: t.distance_km, fare: t.fare, createdAt: t.created_at,
      discount: t.discount_vnd ?? 0, total: t.fare - (t.discount_vnd ?? 0), promoCode: t.promo_code, paymentMethod: t.payment_method, paid: !!t.paid_at, refundStatus:t.refund_status,
      unreadMessages: withBattery ? (await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM veo.trip_messages WHERE trip_id = $1 AND sender_id <> $2 AND read_at IS NULL`, [t.id, customerId]))!.n : 0,
      hasBattery: !!t.reloop_submission_id && !batteryHeld && !released && t.status !== 'cancelled', batterySyncPending, battery, batteryHeld, dispatchPriority: t.dispatch_priority ?? null,
      driver: t.driver_id ? { name: t.driver_name, vehicleName: t.vehicle_name, plate: t.plate, rating: t.rating, lat: t.driver_lat, lng: t.driver_lng } : null
    };
  }
}
