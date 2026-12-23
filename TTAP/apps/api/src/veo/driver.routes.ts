import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { driverAreas } from '../lib/driverAreas.js';
import { many, one, withTx } from '../db.js';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireVeo } from '../lib/tokens.js';
import type { VeoCtx } from './context.js';
import { DISPATCH, dispatchTrip, expireStaleOffers, readTripBattery, syncBattery } from './dispatch.js';
import { VEHICLE_NAME, type VehicleType } from './pricing.js';
import { settleCash, settleTransfer } from './payment.js';

export async function veoDriverRoutes(app: FastifyInstance, ctx: VeoCtx) {
  const { db } = ctx;

  // Khu vực tự khai không thay đổi GPS, tình trạng phê duyệt hoặc bán kính ghép chuyến.
  app.patch('/driver/areas', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { areas } = z.object({ areas: driverAreas }).strict().parse(req.body);
    const result = await one(db, `UPDATE veo.drivers
      SET profile = jsonb_set(coalesce(profile, '{}'::jsonb), '{areas}', $2::jsonb, true)
      WHERE user_id = $1 RETURNING profile->'areas' AS areas`, [me.sub, JSON.stringify(areas)]);
    if (!result) throw notFound('Không tìm thấy hồ sơ tài xế.');
    return result;
  });

  app.patch('/driver/status', async (req) => {
    const me = await requireVeo(req, 'driver');
    const body = z.object({ online: z.boolean(), lat: z.number().optional(), lng: z.number().optional() }).parse(req.body);
    if (body.online) {
      const d = await one(db, 'SELECT status FROM veo.drivers WHERE user_id = $1', [me.sub]);
      if (d?.status === 'pending') throw forbidden('Hồ sơ tài xế đang chờ TTAP duyệt, chưa bật kết nối được');
      if (d?.status === 'rejected') throw forbidden('Hồ sơ tài xế chưa được duyệt. Bổ sung rồi gửi lại hồ sơ.');
    }
    await db.query(`UPDATE veo.drivers SET online = $2, lat = coalesce($3, lat), lng = coalesce($4, lng), updated_at = now() WHERE user_id = $1`,
      [me.sub, body.online, body.lat ?? null, body.lng ?? null]);
    // Có chuyến đang tìm tài xế mà chưa ai nhận: thử ghép lại
    if (body.online) {
      const waiting = await many(db, `SELECT id FROM veo.trips t WHERE status = 'searching'
        AND NOT EXISTS (SELECT 1 FROM veo.trip_offers o WHERE o.trip_id = t.id AND o.status = 'pending')`);
      for (const w of waiting) await dispatchTrip(ctx, w.id);
    }
    return { online: body.online };
  });

  // Vị trí tài xế khi đang trực tuyến: app gửi đều đặn (mỗi ~10 giây hoặc khi đi được ~30 m) để ghép đơn theo chỗ đứng thật
  app.patch('/driver/location', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { lat, lng } = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).parse(req.body);
    await db.query('UPDATE veo.drivers SET lat = $2, lng = $3, updated_at = now() WHERE user_id = $1', [me.sub, lat, lng]);
    return { ok: true };
  });

  // ---------- Chat tài xế ↔ khách trong chuyến; số điện thoại để gọi ----------
  async function tripFor(userId: string, tripId: string) {
    const t = await one(db, `SELECT t.id, t.status, t.customer_id, t.driver_id FROM veo.trips t WHERE t.id = $1 AND (t.customer_id = $2 OR t.driver_id = $2)`, [tripId, userId]);
    if (!t || !t.driver_id) throw notFound('Không tìm thấy chuyến hoặc chuyến chưa có tài xế');
    return t;
  }
  app.get('/trips/:id/messages', async (req) => {
    const me = await requireVeo(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const t = await tripFor(me.sub, id);
    await db.query('UPDATE veo.trip_messages SET read_at = now() WHERE trip_id = $1 AND sender_id <> $2 AND read_at IS NULL', [id, me.sub]);
    const peerId = t.customer_id === me.sub ? t.driver_id : t.customer_id;
    const peer = await one(db, 'SELECT name, phone FROM veo.users WHERE id = $1', [peerId]);
    const rows = await many(db, `SELECT id, body, created_at AS "at", (sender_id = $2) AS mine FROM veo.trip_messages WHERE trip_id = $1 ORDER BY created_at LIMIT 300`, [id, me.sub]);
    return { messages: rows, canSend: ['assigned', 'arrived', 'in_progress'].includes(t.status), peer: { name: peer.name, phone: peer.phone } };
  });
  app.post('/trips/:id/messages', async (req, reply) => {
    const me = await requireVeo(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { body } = z.object({ body: z.string().trim().min(1, 'Nhập tin nhắn').max(500) }).parse(req.body);
    const t = await tripFor(me.sub, id);
    if (!['assigned', 'arrived', 'in_progress'].includes(t.status)) throw conflict('chat_closed', 'Chuyến đã kết thúc, không nhắn tin được nữa');
    const m = await one(db, `INSERT INTO veo.trip_messages (trip_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id, body, created_at AS "at"`, [id, me.sub, body]);
    reply.code(201);
    return { ...m, mine: true };
  });

  // "Nhận pin trong ca này": công tắc nhanh trên trang chủ TTAP Driver, ReLoop giữ trạng thái thật
  app.get('/driver/reloop-shift', async (req) => {
    const me = await requireVeo(req, 'driver');
    const r = await ctx.reloop('GET', `/integration/v1/drivers/${encodeURIComponent(me.sub)}/shift`).catch(() => null);
    if (!r || r.status >= 400) return { available: false };
    return { available: true, ...r.body };
  });

  app.patch('/driver/reloop-shift', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { acceptingPins } = z.object({ acceptingPins: z.boolean() }).parse(req.body);
    const r = await ctx.reloop('PATCH', `/integration/v1/drivers/${encodeURIComponent(me.sub)}/shift`, { acceptingPins });
    if (r.status >= 400) throw new AppError(r.status, r.body?.code ?? 'reloop_error', r.body?.message ?? 'ReLoop chưa nhận được thay đổi, thử lại sau');
    return { available: true, ...r.body };
  });

  // FR-23: đơn mời kèm biểu tượng "Có pin" và nội dung khai báo
  app.get('/driver/offers', async (req) => {
    const me = await requireVeo(req, 'driver');
    await expireStaleOffers(ctx);
    const rows = await many(db, `SELECT o.id AS offer_id, o.created_at AS offered_at, t.* FROM veo.trip_offers o JOIN veo.trips t ON t.id = o.trip_id
      WHERE o.driver_id = $1 AND o.status = 'pending' AND t.status = 'searching' ORDER BY o.created_at`, [me.sub]);
    const ttlMs = DISPATCH.offerTtlSec * 1000;
    const offers = await Promise.all(rows.map(async (t) => ({
      offerId: t.offer_id, trip: await tripView(t),
      expiresAtMs: Math.min(new Date(t.offered_at).getTime() + ttlMs, new Date(t.created_at).getTime() + DISPATCH.searchTimeoutSec * 1000)
    })));
    // Dùng cùng đồng hồ PostgreSQL với lệnh nhận chuyến, kể cả khi giờ điện thoại bị lệch.
    const serverNowMs = offers.length
      ? Number((await one(db, 'SELECT floor(extract(epoch FROM clock_timestamp()) * 1000) AS ms')).ms)
      : Date.now();
    return { serverNowMs, ttlMs, offers: offers.filter(o => o.expiresAtMs > serverNowMs) };
  });

  app.post('/driver/offers/:id/accept', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    // Tài xế báo túi thu gom đã đầy ngay lúc nhận: nhận chuyến nhưng không nhận pin
    const { bagFull } = z.object({ bagFull: z.boolean().optional() }).parse(req.body ?? {});
    let holdReason: string | null = null;
    const { o, pending } = await withTx(db, async (tx) => {
      // Hai lời mời khác nhau có thể cùng đến trước lần bấm nhận đầu tiên.
      const d = await one(tx, 'SELECT online, status, vehicle_type FROM veo.drivers WHERE user_id = $1 FOR UPDATE', [me.sub]);
      const o = await one(tx, `SELECT o.*, t.status AS trip_status, t.vehicle_type, t.code, t.reloop_submission_id, t.customer_id,
        (o.created_at <= clock_timestamp() - make_interval(secs => $3)
        OR t.created_at <= clock_timestamp() - make_interval(secs => $4)) AS expired FROM veo.trip_offers o
        JOIN veo.trips t ON t.id = o.trip_id WHERE o.id = $1 AND o.driver_id = $2 FOR UPDATE OF t, o`, [id, me.sub, DISPATCH.offerTtlSec, DISPATCH.searchTimeoutSec]);
      if (!o) throw notFound('Không tìm thấy đơn');
      if (o.status !== 'pending' || o.trip_status !== 'searching') throw conflict('offer_expired', 'Đơn đã hết hạn hoặc đã có tài xế khác nhận');
      const busy = await one(tx, `SELECT 1 FROM veo.trips WHERE driver_id = $1 AND status IN ('assigned','arrived','in_progress')`, [me.sub]);
      if (!d?.online || d.status !== 'active' || d.vehicle_type !== o.vehicle_type || busy || o.expired) {
        await tx.query("UPDATE veo.trip_offers SET status = 'expired' WHERE id = $1", [id]);
        return { o: null, pending: [{ trip_id: o.trip_id }] };
      }
      if (o.reloop_submission_id && bagFull) {
        holdReason = 'Túi thu gom của tài xế đã đầy';
      } else if (o.reloop_submission_id) {
        // Tài xế vừa hết túi / tắt nhận pin sau khi có đơn: vẫn nhận chuyến, lượt gửi pin về "Chờ ghép"
        const r = await ctx.reloop('POST', '/integration/v1/trips/driver-assigned', { externalTripId: o.code, externalDriverId: me.sub }).catch(() => null);
        if (r?.status === 422 && r.body?.code === 'driver_not_eligible') holdReason = r.body.details?.reason ?? 'Tài xế chuyến này không nhận pin';
        else if (r?.status === 404 && (await readTripBattery(ctx, { code: o.code, reloop_submission_id: o.reloop_submission_id }))?.released) {
          await tx.query('UPDATE veo.trips SET reloop_submission_id = NULL WHERE id = $1', [o.trip_id]);
        } else if (r?.status !== 200 || r.body?.ok !== true) throw conflict('battery_unavailable', 'Chưa xác nhận được lượt gửi pin với ReLoop. Hãy thử nhận lại.');
      }
      await tx.query(`UPDATE veo.trip_offers SET status = 'accepted' WHERE id = $1`, [id]);
      await tx.query(`UPDATE veo.trips SET status = 'assigned', driver_id = $2, updated_at = now(), battery_sync = $3 WHERE id = $1`,
        [o.trip_id, me.sub, holdReason ? JSON.stringify({ action: 'hold', reason: holdReason }) : null]);
      const profile = await one(tx, `SELECT u.name, d.plate FROM veo.users u JOIN veo.drivers d ON d.user_id = u.id WHERE u.id = $1`, [me.sub]);
      await ctx.notifyUser(tx, o.customer_id, 'Đã có tài xế', `${profile.name} · ${profile.plate} đang đến điểm đón`, { tripId: o.trip_id });
      const pending = await many(tx, `UPDATE veo.trip_offers SET status = 'expired'
        WHERE driver_id = $1 AND status = 'pending' RETURNING trip_id`, [me.sub]);
      return { o, pending };
    });
    for (const other of pending) {
      await dispatchTrip(ctx, other.trip_id).catch((err) => app.log.warn({ err }, 'Lỗi ghép lại chuyến'));
    }
    if (!o) throw conflict('offer_expired', 'Đơn đã quá hạn, tài xế đang bận hoặc xe không phù hợp');
    if (holdReason) await syncBattery(ctx, o.trip_id);
    if (bagFull) await ctx.reloop('PATCH', `/integration/v1/drivers/${encodeURIComponent(me.sub)}/shift`, { acceptingPins: false }).catch(() => null);
    return currentTrip(me.sub, o.trip_id);
  });

  app.post('/driver/offers/:id/decline', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const o = await one(db, `UPDATE veo.trip_offers SET status = 'declined' WHERE id = $1 AND driver_id = $2 AND status = 'pending' RETURNING trip_id`, [id, me.sub]);
    if (!o) throw notFound('Không tìm thấy đơn');
    await dispatchTrip(ctx, o.trip_id);
    return { declined: true };
  });

  app.get('/driver/trips/current', async (req) => {
    const me = await requireVeo(req, 'driver');
    const t = await one(db, `SELECT id FROM veo.trips WHERE driver_id = $1 AND status IN ('assigned','arrived','in_progress') ORDER BY updated_at DESC LIMIT 1`, [me.sub]);
    return { trip: t ? await currentTrip(me.sub, t.id) : null };
  });

  const STEP: Record<string, { from: string[]; to: string; title?: string; body?: string }> = {
    arrived: { from: ['assigned'], to: 'arrived', title: 'Tài xế đã đến', body: 'Tài xế đang chờ ở điểm đón' },
    start: { from: ['arrived'], to: 'in_progress' },
    complete: { from: ['in_progress'], to: 'completed', title: 'Đã đến nơi', body: 'Cảm ơn bạn đã đi cùng TTAP' }
  };

  app.post('/driver/trips/:id/:step', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { id, step } = z.object({ id: z.uuid(), step: z.enum(['arrived', 'start', 'complete']) }).parse(req.params);
    const s = STEP[step];
    const done = await withTx(db, async (tx) => {
      const t = await one(tx, 'SELECT * FROM veo.trips WHERE id = $1 AND driver_id = $2 FOR UPDATE', [id, me.sub]);
      if (!t) throw notFound('Không tìm thấy chuyến');
      if (!s.from.includes(t.status)) throw conflict('invalid_step', 'Thao tác không hợp lệ với trạng thái chuyến hiện tại');
      if (step === 'start' && t.payment_method === 'transfer' && !t.paid_at) {
        throw conflict('payment_required','Chờ khách thanh toán VietQR hoặc đổi sang tiền mặt trước khi bắt đầu.');
      }
      if (step === 'start' && t.reloop_submission_id) {
        const state = await readTripBattery(ctx, t);
        if (t.battery_sync || !state || (!state.released && !['waiting_driver', 'picked_up', 'rejected', 'deposited', 'completed', 'on_hold', 'not_credited'].includes(state.submission.status)))
          throw conflict('battery_unavailable', 'Chưa xác nhận được trạng thái pin với ReLoop. Hãy thử lại sau.');
        if (state.submission?.status === 'waiting_driver') {
          throw conflict('battery_pending', 'Hãy quét tem túi nhận pin, hoặc từ chối nhận pin, trước khi bắt đầu chuyến');
        }
      }
      await tx.query(`UPDATE veo.trips SET status = $2, updated_at = now() WHERE id = $1`, [id, s.to]);
      if (s.title) await ctx.notifyUser(tx, t.customer_id, s.title, s.body!, { tripId: id });
      if (step === 'complete' && t.payment_method === 'cash') await settleCash(tx, t);
      if (step === 'complete' && t.payment_method === 'transfer') {
        if (t.paid_at) await settleTransfer(tx,t);
        else if (!t.legacy_payment) throw conflict('payment_required','Chưa xác nhận thanh toán.');
      }
      return step === 'complete' ? t.promo_code : null;
    });
    if (done) {
      await ctx.reloop('POST', '/integration/v1/vouchers/usage', { codes: [{ code: done, usedAt: new Date().toISOString() }] }).catch(() => null);
    }
    return currentTrip(me.sub, id);
  });

  async function currentTrip(driverId: string, id: string) {
    const t = await one(db, 'SELECT * FROM veo.trips WHERE id = $1 AND driver_id = $2', [id, driverId]);
    return tripView(t);
  }

  async function tripView(t: any) {
    const cust = await one(db, 'SELECT name, phone FROM veo.users WHERE id = $1', [t.customer_id]);
    const state = t.reloop_submission_id && !t.battery_sync ? await readTripBattery(ctx, t) : null;
    const battery = state?.submission ?? null;
    const batteryUnavailable = !!t.reloop_submission_id && !state;
    return {
      id: t.id, code: t.code, status: t.status, vehicleType: t.vehicle_type, vehicleName: VEHICLE_NAME[t.vehicle_type as VehicleType],
      pickup: t.pickup, dropoff: t.dropoff, distanceKm: t.distance_km, fare: t.fare,
      discount: t.discount_vnd ?? 0, total: t.fare - (t.discount_vnd ?? 0), paymentMethod: t.payment_method, paid: !!t.paid_at,
      customer: { name: cust.name, phoneMasked: cust.phone.replace(/^(\d{3})\d{4}/, '$1****') },
      unreadMessages: (await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM veo.trip_messages WHERE trip_id = $1 AND sender_id <> $2 AND read_at IS NULL`, [t.id, t.driver_id ?? t.customer_id]))!.n,
      hasBattery: !!battery || batteryUnavailable, batteryUnavailable, battery
    };
  }
}
