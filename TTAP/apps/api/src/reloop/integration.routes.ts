import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { many, one, withTx, type Db } from '../db.js';
import { conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { verifyPartner } from '../lib/hmac.js';
import { distanceKm } from '../lib/geo.js';
import { audit, loadSubmission } from './common.js';
import { holdSubmission, type HeldSubmission } from './hold.js';
import { driverEligibility } from './eligibility.js';
import type { Notifier } from './notify.js';

/**
 * API tích hợp dành cho app gọi xe (TTAP). Mọi bản tin phải có chữ ký HMAC hợp lệ (NFR-13).
 * Prefix: /integration/v1
 */
export async function reloopIntegrationRoutes(app: FastifyInstance, { db, notify }: { db: Db; notify: Notifier }) {
  app.addHook('preHandler', async (req) => verifyPartner(req, 'veo'));

  // ---------- FR-04: khu vực có hỗ trợ để hiện nút "Gửi pin cũ" ----------
  app.get('/areas/check', async (req) => {
    const { lat, lng } = z.object({ lat: z.coerce.number(), lng: z.coerce.number() }).parse(req.query);
    const areas = await many(db, 'SELECT area_id, name, center_lat, center_lng, radius_km FROM reloop.service_area WHERE active');
    const hit = areas.find((a) => distanceKm({ lat, lng }, { lat: a.center_lat, lng: a.center_lng }) <= a.radius_km);
    return { supported: !!hit, areaId: hit?.area_id ?? null, areaName: hit?.name ?? null };
  });

  // ---------- FR-21: sự kiện "chuyến có gửi pin" ----------
  app.post('/trips/battery-booked', async (req) => {
    const body = z.object({ externalTripId: z.string(), externalCustomerId: z.string(), submissionId: z.uuid() }).parse(req.body);
    await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, c.external_customer_id FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id)
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [body.submissionId]);
      if (!s) throw notFound('Không tìm thấy lượt gửi');
      if (s.external_customer_id !== body.externalCustomerId) throw unprocessable('customer_mismatch', 'Lượt gửi không thuộc khách của chuyến này');
      if (!['draft', 'held'].includes(s.status)) throw conflict('submission_not_draft', 'Lượt gửi đã gắn với chuyến khác hoặc đã kết thúc');
      const trip = await one(tx, `INSERT INTO reloop.trip (external_trip_id, customer_id, trip_status) VALUES ($1,$2,'searching')
        ON CONFLICT (external_trip_id) DO UPDATE SET trip_status = 'searching' RETURNING trip_id, customer_id`, [body.externalTripId, s.customer_id]);
      if (trip.customer_id !== s.customer_id) throw unprocessable('customer_mismatch', 'Mã chuyến không khớp khách hàng');
      await tx.query(`UPDATE reloop.battery_submission SET trip_id = $2, status = 'waiting_driver', assigned_driver_id = NULL, updated_at = now() WHERE submission_id = $1`,
        [s.submission_id, trip.trip_id]);
      await audit(tx, 'partner:veo', 'submission.trip_linked', 'battery_submission', s.submission_id, { externalTripId: body.externalTripId, fromHeld: s.status === 'held' });
    });
    return { accepted: true, submission: await loadSubmission(db, 's.submission_id = $1', [body.submissionId]) };
  });

  // ---------- FR-22: lọc tài xế đủ điều kiện nhận pin ----------
  app.post('/trips/eligible-drivers', async (req) => {
    const body = z.object({ externalTripId: z.string(), candidates: z.array(z.string()).max(100) }).parse(req.body);
    const s = await one(db, `SELECT s.estimated_grams FROM reloop.battery_submission s JOIN reloop.trip t ON t.trip_id = s.trip_id
      WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver'`, [body.externalTripId]);
    if (!s) throw notFound('Chuyến không có lượt gửi pin đang chờ');
    const eligible: string[] = [];
    const drivers: { id: string; eligible: boolean; enrolled: boolean; acceptingPins: boolean; reason: string | null }[] = [];
    for (const ext of body.candidates) {
      const d = await one(db, 'SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [ext]);
      if (!d) { drivers.push({ id: ext, eligible: false, enrolled: false, acceptingPins: false, reason: 'Tài xế không tham gia chương trình ReLoop' }); continue; }
      const e = await driverEligibility(db, d.driver_id, s.estimated_grams);
      if (e.eligible) eligible.push(ext);
      drivers.push({ id: ext, eligible: e.eligible, enrolled: e.checks.enrolled, acceptingPins: e.checks.acceptingPins, reason: e.reason });
    }
    return { eligible, drivers };
  });

  app.post('/trips/driver-assigned', async (req) => {
    const body = z.object({ externalTripId: z.string(), externalDriverId: z.string() }).parse(req.body);
    await withTx(db, async (tx) => {
      const row = await one(tx, `SELECT s.submission_id, s.estimated_grams, t.trip_id FROM reloop.battery_submission s
        JOIN reloop.trip t ON t.trip_id = s.trip_id WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver' FOR UPDATE OF s`, [body.externalTripId]);
      if (!row) throw notFound('Chuyến không có lượt gửi pin đang chờ');
      const d = await one(tx, 'SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [body.externalDriverId]);
      if (!d) throw unprocessable('driver_not_eligible', 'Tài xế không tham gia chương trình ReLoop', { reason: 'Tài xế không tham gia chương trình ReLoop' });
      const e = await driverEligibility(tx, d.driver_id, row.estimated_grams);
      if (!e.eligible) throw unprocessable('driver_not_eligible', e.reason ?? 'Tài xế không còn đủ điều kiện nhận pin', { reason: e.reason });
      await tx.query(`UPDATE reloop.trip SET driver_id = $2, trip_status = 'assigned' WHERE trip_id = $1`, [row.trip_id, d.driver_id]);
      await tx.query(`UPDATE reloop.battery_submission SET assigned_driver_id = $2, updated_at = now() WHERE submission_id = $1`, [row.submission_id, d.driver_id]);
      await audit(tx, 'partner:veo', 'submission.driver_assigned', 'battery_submission', row.submission_id, { externalDriverId: body.externalDriverId });
    });
    return { ok: true };
  });

  // ---------- FR-13: không có tài xế đủ điều kiện → lưu khai báo cho chuyến sau ----------
  // Tài xế của chuyến không nhận pin (không ai trong bán kính, hết túi, tắt nhận pin...) → lượt gửi về "Chờ ghép",
  // tự gắn vào lần đặt xe sau của khách. Chuyến xe vẫn đi bình thường.
  app.post('/trips/no-eligible-driver', async (req) => {
    const body = z.object({ externalTripId: z.string(), reason: z.string().max(160).optional() }).parse(req.body);
    const reason = body.reason ?? 'Không có tài xế ReLoop đang nhận pin gần bạn';
    const held = await holdSubmission(db, body.externalTripId, reason, 'partner:veo');
    if (held) await notifyHeld(held, reason);
    else {
      // Trả lại kết quả khi mất phản hồi đầu tiên, không gửi thông báo lần hai.
      const previous = await one(db, `SELECT submission_id AS id, code FROM reloop.battery_submission
        WHERE held_trip_id = $1 AND held_at IS NOT NULL ORDER BY held_at DESC LIMIT 1`, [body.externalTripId]);
      if (previous) return { ok: true, saved: true, submission: previous };
      const cancelled = await one(db, `SELECT s.submission_id FROM reloop.battery_submission s
        JOIN reloop.trip t ON t.trip_id = s.trip_id WHERE t.external_trip_id = $1 AND s.status = 'cancelled'`, [body.externalTripId]);
      if (cancelled) return { ok: true, saved: false, releasedId: cancelled.submission_id };
    }
    return { ok: true, saved: !!held, submission: held ? { id: held.submissionId, code: held.code, totalCount: held.totalCount } : null };
  });

  // Khách hủy chuyến → lượt gửi về "Đã lưu", không tự gắn chuyến sau
  app.post('/trips/cancelled', async (req) => {
    const { externalTripId } = z.object({ externalTripId: z.string() }).parse(req.body);
    const customerExt = await releaseSubmission(externalTripId, 'submission.trip_cancelled');
    return { ok: true, saved: !!customerExt };
  });

  // Lượt gửi "Chờ ghép" của khách: TTAP hỏi khi khách đặt chuyến mới để tự gắn
  app.get('/customers/:externalCustomerId/held-submission', async (req) => {
    const { externalCustomerId } = z.object({ externalCustomerId: z.string() }).parse(req.params);
    const s = await loadSubmission(db, `s.submission_id = (SELECT s2.submission_id FROM reloop.battery_submission s2 JOIN reloop.customer c ON c.customer_id = s2.customer_id
      WHERE c.external_customer_id = $1 AND s2.status = 'held' ORDER BY s2.held_at DESC NULLS LAST LIMIT 1)`, [externalCustomerId]);
    return { submission: s };
  });

  // ---------- "Nhận pin trong ca này": công tắc trên app TTAP Driver ----------
  app.get('/drivers/:externalDriverId/shift', async (req) => {
    const { externalDriverId } = z.object({ externalDriverId: z.string() }).parse(req.params);
    return shiftView(externalDriverId);
  });

  app.patch('/drivers/:externalDriverId/shift', async (req) => {
    const { externalDriverId } = z.object({ externalDriverId: z.string() }).parse(req.params);
    const { acceptingPins } = z.object({ acceptingPins: z.boolean() }).parse(req.body);
    const d = await one(db, `SELECT d.driver_id, p.status FROM reloop.driver d LEFT JOIN reloop.driver_program p USING (driver_id) WHERE d.external_driver_id = $1`, [externalDriverId]);
    if (!d || !['active', 'paused'].includes(d.status)) throw forbidden('Anh/chị chưa được kích hoạt quyền nhận pin. Mở ReLoop để đăng ký tham gia.');
    // Bật lại khi đang tạm dừng thì tiếp tục chương trình
    await db.query(`UPDATE reloop.driver_program SET accepting_pins = $2, status = CASE WHEN $2 AND status = 'paused' THEN 'active' ELSE status END, updated_at = now()
      WHERE driver_id = $1`, [d.driver_id, acceptingPins]);
    await audit(db, `driver:${d.driver_id}`, 'driver.shift_toggle', 'driver_program', d.driver_id, { acceptingPins, via: 'veo_driver_app' });
    return shiftView(externalDriverId);
  });

  async function shiftView(externalDriverId: string) {
    const d = await one(db, 'SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [externalDriverId]);
    if (!d) return { enrolled: false, programStatus: null, acceptingPins: false, eligible: false, reason: 'Chưa tham gia chương trình ReLoop', emptyTags: 0, loadGrams: 0, maxGrams: 0, waitingPickup: 0 };
    const e = await driverEligibility(db, d.driver_id);
    const w = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE assigned_driver_id = $1 AND status = 'waiting_driver'`, [d.driver_id]);
    return {
      enrolled: ['active', 'paused'].includes(e.programStatus ?? ''), programStatus: e.programStatus, acceptingPins: e.checks.acceptingPins,
      eligible: e.eligible, reason: e.reason, emptyTags: e.emptyTags, loadGrams: e.loadGrams, maxGrams: e.maxGrams, waitingPickup: w!.n
    };
  }

  // ---------- FR-23: thông tin hiện trên đơn của tài xế ("Có pin") ----------
  app.get('/trips/:externalTripId/battery', async (req) => {
    const { externalTripId } = z.object({ externalTripId: z.string() }).parse(req.params);
    const s = await loadSubmission(db, `t.external_trip_id = $1`, [externalTripId]);
    if (s?.status === 'cancelled') return { hasBattery: false, releasedId: s.id };
    if (s) return { hasBattery: true, submission: s };
    // Tài xế chuyến này trả lượt gửi về "Chờ ghép" (vd. hết túi): báo để app khách hiện rõ
    const h = await one(db, `SELECT submission_id, code, held_reason, held_at FROM reloop.battery_submission WHERE held_trip_id = $1 AND status IN ('held','draft')
      ORDER BY held_at DESC LIMIT 1`, [externalTripId]);
    return { hasBattery: false, held: h ? { submissionId: h.submission_id, code: h.code, reason: h.held_reason, at: h.held_at } : null };
  });

  async function releaseSubmission(externalTripId: string, action: string): Promise<string | null> {
    return withTx(db, async (tx) => {
      const row = await one(tx, `SELECT s.submission_id, c.external_customer_id, t.trip_id FROM reloop.battery_submission s
        JOIN reloop.trip t ON t.trip_id = s.trip_id JOIN reloop.customer c ON c.customer_id = s.customer_id
        WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver' FOR UPDATE OF s`, [externalTripId]);
      if (!row) return null;
      await tx.query(`UPDATE reloop.battery_submission SET status = 'draft', trip_id = NULL, assigned_driver_id = NULL, updated_at = now() WHERE submission_id = $1`, [row.submission_id]);
      await tx.query(`UPDATE reloop.trip SET trip_status = $2 WHERE trip_id = $1`, [row.trip_id, action === 'submission.no_driver' ? 'no_eligible_driver' : 'cancelled']);
      await audit(tx, 'partner:veo', action, 'battery_submission', row.submission_id, { externalTripId });
      return row.external_customer_id as string;
    });
  }

  async function notifyHeld(h: HeldSubmission, reason: string) {
    await notify(h.customerExt, 'Tài xế không nhận pin chuyến này',
      `${reason}. Lượt gửi ${h.code} đã quay về "Chờ ghép" và sẽ tự gắn vào lần đặt xe sau có tài xế ReLoop.`,
      { submissionId: h.submissionId, kind: 'battery_held' });
  }

  // ---------- FR-54: TTAP báo mã giảm chuyến đổi từ điểm ReLoop đã được dùng ----------
  app.post('/vouchers/usage', async (req) => {
    const { codes } = z.object({ codes: z.array(z.object({ code: z.string().min(3).max(40), usedAt: z.iso.datetime() })).min(1).max(500) }).parse(req.body);
    let updated = 0;
    for (const c of codes) {
      const r = await db.query(`UPDATE reloop.voucher_redemption SET used_at = $2 WHERE code = $1 AND used_at IS NULL`, [c.code, c.usedAt]);
      updated += r.rowCount ?? 0;
    }
    if (updated) await audit(db, 'partner:veo', 'voucher.usage_reported', 'voucher_redemption', 'batch', { count: updated });
    return { updated };
  });
}
