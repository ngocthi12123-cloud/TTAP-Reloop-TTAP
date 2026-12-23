import { displayLabel, displaySponsor } from '../lib/displayBrand.js';
import type { FastifyInstance } from 'fastify';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, withTx, type Db } from '../db.js';
import { conflict, notFound, unauthorized, unprocessable } from '../lib/errors.js';
import { AppError } from '../lib/errors.js';
import { readEncrypted, sha256 } from '../lib/crypto.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { signReloopToken } from '../lib/tokens.js';
import { audit, getConfig, loadSubmission, RECONCILE_LABEL, requireAdmin, STATUS_LABEL } from './common.js';
import { COMPLAINT_REASON, COMPLAINT_STATUS } from './complaints.js';
import { binDto } from './deposit.js';
import { getBagRequest, issueBatch, issuePoints, listBagRequests } from './bags.js';
import { createOrder, getOrder, listOrders } from './collection.js';
import { gradeQuiz, QUIZ } from './quiz.js';
import { adjustPoints, cancelHold, releaseHold } from './ledger.js';
import type { Notifier } from './notify.js';
import { createPayoutBatch, payoutDto, reconcilePayout, sendPayout, type VeoCaller } from './payout.js';

const SESSION_HOURS = 8;
const EXCLUDE_MONITOR = `c.external_customer_id NOT LIKE 'monitor-%'`;

/** Web quản trị ReLoop (FR-16, 17, 45, 47 – 60; NFR-04, 05, 19, 24). Prefix /reloop/v1/admin */
export async function reloopAdminRoutes(app: FastifyInstance, { db, notify, veo }: { db: Db; notify: Notifier; veo: VeoCaller }) {
  // =====================================================================
  // FR-51: đăng nhập 2 lớp, đăng xuất, khôi phục mật khẩu
  // =====================================================================
  app.post('/admin/login', async (req) => {
    const { email, password } = z.object({ email: z.email(), password: z.string().min(1) }).parse(req.body);
    const a = await one(db, `SELECT * FROM reloop.admin WHERE email = $1`, [email.toLowerCase()]);
    if (a?.locked_until && new Date(a.locked_until) > new Date()) throw unauthorized('Tài khoản tạm khóa 15 phút do nhập sai nhiều lần');
    if (!a || a.status !== 'active' || !(await verifyPassword(password, a.password_hash))) {
      if (a) {
        await db.query(`UPDATE reloop.admin SET failed_logins = failed_logins + 1,
          locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' END WHERE admin_id = $1`, [a.admin_id]);
        await audit(db, `admin:${a.admin_id}`, 'admin.login_failed', 'admin', a.admin_id, {}, a.admin_id);
      }
      throw unauthorized('Email hoặc mật khẩu không đúng');
    }
    await db.query('UPDATE reloop.admin SET failed_logins = 0, locked_until = NULL WHERE admin_id = $1', [a.admin_id]);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const ch = await one(db, `INSERT INTO reloop.admin_challenge (admin_id, purpose, code_hash, expires_at) VALUES ($1,'login_otp',$2, now() + interval '5 minutes') RETURNING challenge_id`,
      [a.admin_id, sha256(code)]);
    // Gửi email OTP. Bản dev chưa có máy chủ email nên in ra log và trả về devCode.
    app.log.info({ to: a.email }, 'Gửi mã OTP quản trị');
    if (!config.isProduction) console.info(`[OTP quản trị] ${a.email}: ${code}`);
    const masked = a.email.replace(/^(.)(.*)(.@.*)$/, (_: string, x: string, mid: string, y: string) => x + '•'.repeat(Math.max(2, mid.length)) + y);
    return { challengeId: ch.challenge_id, sentTo: masked, expiresInSec: 300, ...(config.isProduction ? {} : { devCode: code }) };
  });

  app.post('/admin/login/verify', async (req) => {
    const { challengeId, code } = z.object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const ch = await one(tx, `SELECT c.*, a.admin_name, a.role, a.email FROM reloop.admin_challenge c JOIN reloop.admin a USING (admin_id)
        WHERE c.challenge_id = $1 AND c.purpose = 'login_otp' FOR UPDATE OF c`, [challengeId]);
      if (!ch || ch.used_at || new Date(ch.expires_at) < new Date()) throw unauthorized('Mã đã hết hạn. Hãy đăng nhập lại.');
      if (ch.attempts >= 5) throw unauthorized('Nhập sai quá 5 lần. Hãy đăng nhập lại.');
      if (sha256(code) !== ch.code_hash) {
        await tx.query('UPDATE reloop.admin_challenge SET attempts = attempts + 1 WHERE challenge_id = $1', [challengeId]);
        return { ok: false as const };
      }
      await tx.query('UPDATE reloop.admin_challenge SET used_at = now() WHERE challenge_id = $1', [challengeId]);
      const s = await one(tx, `INSERT INTO reloop.admin_session (admin_id, expires_at, user_agent) VALUES ($1, now() + make_interval(hours => $2), $3) RETURNING session_id`,
        [ch.admin_id, SESSION_HOURS, String(req.headers['user-agent'] ?? '').slice(0, 200)]);
      await audit(tx, `admin:${ch.admin_id}`, 'admin.login', 'admin', ch.admin_id, { twoFactor: true }, ch.admin_id);
      return { ok: true as const, token: await signReloopToken({ sub: ch.admin_id, role: 'admin', sid: s.session_id }), name: ch.admin_name, role: ch.role, email: ch.email };
    });
    if (!out.ok) throw unauthorized('Mã xác thực không đúng');
    const { ok: _ok, ...rest } = out;
    return { ...rest, expiresInHours: SESSION_HOURS };
  });

  app.post('/admin/logout', async (req) => {
    const a = await requireAdmin(req, db, { collector: true });
    await db.query('UPDATE reloop.admin_session SET revoked_at = now() WHERE session_id = $1', [a.session_id]);
    await audit(db, `admin:${a.admin_id}`, 'admin.logout', 'admin', a.admin_id, {}, a.admin_id);
    return { loggedOut: true };
  });

  app.get('/admin/me', async (req) => {
    const a = await requireAdmin(req, db, { collector: true });
    return { adminId: a.admin_id, name: a.admin_name, email: a.email, role: a.role, collectorId: a.collector_id };
  });

  app.post('/admin/password/forgot', async (req) => {
    const { email } = z.object({ email: z.email() }).parse(req.body);
    const a = await one(db, `SELECT admin_id, email FROM reloop.admin WHERE email = $1 AND status = 'active'`, [email.toLowerCase()]);
    let devToken: string | undefined;
    if (a) {
      const token = randomBytes(24).toString('hex');
      await db.query(`INSERT INTO reloop.admin_challenge (admin_id, purpose, code_hash, expires_at) VALUES ($1,'password_reset',$2, now() + interval '30 minutes')`, [a.admin_id, sha256(token)]);
      await audit(db, `admin:${a.admin_id}`, 'admin.password_reset_requested', 'admin', a.admin_id, {}, a.admin_id);
      if (!config.isProduction) { console.info(`[Đặt lại mật khẩu] ${a.email}: ${token}`); devToken = token; }
    }
    // Luôn trả cùng một câu để không lộ email nào tồn tại
    return { sent: true, message: 'Nếu email đúng, ReLoop đã gửi liên kết đặt lại mật khẩu (hiệu lực 30 phút).', ...(devToken ? { devToken } : {}) };
  });

  app.post('/admin/password/reset', async (req) => {
    const { token, newPassword } = z.object({ token: z.string().min(20), newPassword: z.string().min(10).max(200) }).parse(req.body);
    await withTx(db, async (tx) => {
      const ch = await one(tx, `SELECT * FROM reloop.admin_challenge WHERE code_hash = $1 AND purpose = 'password_reset' FOR UPDATE`, [sha256(token)]);
      if (!ch || ch.used_at || new Date(ch.expires_at) < new Date()) throw unauthorized('Liên kết đã hết hạn hoặc đã dùng');
      await tx.query('UPDATE reloop.admin SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE admin_id = $1', [ch.admin_id, await hashPassword(newPassword)]);
      await tx.query('UPDATE reloop.admin_challenge SET used_at = now() WHERE challenge_id = $1', [ch.challenge_id]);
      await tx.query('UPDATE reloop.admin_session SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL', [ch.admin_id]);
      await audit(tx, `admin:${ch.admin_id}`, 'admin.password_reset', 'admin', ch.admin_id, {}, ch.admin_id);
    });
    return { reset: true, message: 'Đã đổi mật khẩu. Mọi phiên cũ đã bị đăng xuất.' };
  });

  // =====================================================================
  // FR-54: tổng quan
  // =====================================================================
  app.get('/admin/dashboard', async (req) => {
    await requireAdmin(req, db);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const since = `now() - make_interval(days => ${days})`;
    const k = await one(db, `
      SELECT
        (SELECT coalesce(sum(s.measured_grams),0)::int FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.closed_at >= ${since} AND ${EXCLUDE_MONITOR}) AS grams,
        (SELECT count(*)::int FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.created_at >= ${since} AND s.status <> 'cancelled' AND ${EXCLUDE_MONITOR}) AS submissions,
        (SELECT count(*)::int FROM reloop.customer c WHERE c.terms_accepted_at IS NOT NULL AND ${EXCLUDE_MONITOR}) AS enabled_customers,
        (SELECT count(DISTINCT s.customer_id)::int FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.closed_at >= ${since} AND ${EXCLUDE_MONITOR}) AS active_customers,
        (SELECT count(*)::int FROM reloop.battery_submission WHERE closed_at >= ${since}) AS reconciled,
        (SELECT count(*)::int FROM reloop.battery_submission WHERE closed_at >= ${since} AND reconcile_result = 'match') AS matched,
        (SELECT coalesce(sum(amount),0)::int FROM reloop.reward_entry WHERE created_at >= ${since}) AS rewards,
        (SELECT coalesce(sum(v.value_vnd),0)::int FROM reloop.voucher_redemption r JOIN reloop.voucher v USING (voucher_id) WHERE r.created_at >= ${since}) AS voucher_value,
        (SELECT count(*)::int FROM reloop.voucher_redemption WHERE created_at >= ${since}) AS redeemed,
        (SELECT count(*)::int FROM reloop.voucher_redemption WHERE created_at >= ${since} AND used_at IS NOT NULL) AS used,
        (SELECT count(*)::int FROM reloop.driver_program WHERE status = 'pending_review') AS pending_drivers,
        (SELECT count(*)::int FROM reloop.bag_request WHERE status = 'pending') AS pending_bag_requests,
        (SELECT count(*)::int FROM reloop.battery_incident WHERE status = 'new') AS open_incidents,
        (SELECT count(*)::int FROM reloop.fraud_alert WHERE status = 'open') AS open_alerts,
        (SELECT count(*)::int FROM reloop.complaint WHERE status IN ('new','processing')) AS open_complaints,
        (SELECT count(*)::int FROM reloop.driver_program WHERE status = 'active' AND accepting_pins) AS drivers_on`);
    const series = await many(db, `SELECT to_char(d, 'DD/MM') AS day, coalesce((SELECT sum(measured_grams) FROM reloop.battery_submission
        WHERE (closed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = d), 0)::int AS grams
      FROM generate_series((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 6, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, interval '1 day') d`);
    const bins = await many(db, `SELECT * FROM reloop.bin WHERE status = 'active' AND bin_id <> 'BIN-MON' ORDER BY fill_grams::float / capacity_grams DESC LIMIT 5`);
    const incidents = await many(db, `SELECT i.incident_id AS id, i.incident_type AS type, i.reported_at AS at, s.code AS "submissionCode", d.external_driver_id AS "driver"
      FROM reloop.battery_incident i LEFT JOIN reloop.battery_submission s USING (submission_id) JOIN reloop.driver d ON d.driver_id = i.driver_id
      WHERE i.status = 'new' ORDER BY i.reported_at DESC LIMIT 5`);
    const kg = k.grams / 1000;
    return {
      days, kpi: {
        collectedKg: Math.round(kg * 100) / 100, submissions: k.submissions,
        participationRate: k.enabled_customers ? Math.round(k.active_customers / k.enabled_customers * 100) : 0,
        costPerKg: kg > 0 ? Math.round((k.rewards + k.voucher_value) / kg) : 0,
        matchRate: k.reconciled ? Math.round(k.matched / k.reconciled * 100) : 0,
        vouchersUsed: k.used, vouchersRedeemed: k.redeemed,
        pendingDrivers: k.pending_drivers, pendingBagRequests: k.pending_bag_requests, driversTodo: k.pending_drivers + k.pending_bag_requests,
        openIncidents: k.open_incidents, openAlerts: k.open_alerts, openComplaints: k.open_complaints, driversOn: k.drivers_on
      },
      series, bins: bins.map(binDto), incidents
    };
  });

  // =====================================================================
  // FR-16: duyệt hồ sơ tài xế
  // =====================================================================
  app.get('/admin/drivers', async (req) => {
    await requireAdmin(req, db);
    const { status } = z.object({ status: z.string().optional() }).parse(req.query);
    return {
      drivers: await many(db, `SELECT d.driver_id AS "driverId", d.external_driver_id AS "externalDriverId", d.status AS "accountStatus", d.locked_until AS "lockedUntil",
          p.vehicle_type AS "vehicleType", p.areas, p.status, p.quiz_score AS "quizScore", p.quiz_total AS "quizTotal", p.quiz_submitted_at AS "quizSubmittedAt",
          p.review_note AS "reviewNote", p.reviewed_at AS "reviewedAt", p.cert_expires_at AS "certExpiresAt", p.accepting_pins AS "acceptingPins", p.updated_at AS "updatedAt",
          (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.driver_id = d.driver_id AND t.status = 'empty') AS "emptyTags"
        FROM reloop.driver d JOIN reloop.driver_program p USING (driver_id)
        WHERE ($1::text IS NULL OR p.status = $1) ORDER BY p.updated_at DESC`, [status ?? null]),
      quizPassScore: (await getConfig(db)).quiz_pass_score
    };
  });

  // Bài làm của tài xế: từng câu chọn gì, đúng hay sai, đáp án đúng (chỉ quản trị xem)
  app.get('/admin/drivers/:driverId/quiz', async (req) => {
    await requireAdmin(req, db);
    const { driverId } = z.object({ driverId: z.uuid() }).parse(req.params);
    const p = await one(db, 'SELECT quiz_answers, quiz_submitted_at FROM reloop.driver_program WHERE driver_id = $1', [driverId]);
    if (!p) throw notFound('Không có hồ sơ');
    if (!p.quiz_answers) return { submittedAt: null, score: null, total: QUIZ.length, passScore: (await getConfig(db)).quiz_pass_score, items: [] };
    const g = gradeQuiz(p.quiz_answers);
    return { submittedAt: p.quiz_submitted_at, score: g.score, total: g.total, passScore: (await getConfig(db)).quiz_pass_score, items: g.items };
  });

  app.post('/admin/drivers/:driverId/review', async (req) => {
    const admin = await requireAdmin(req, db);
    const { driverId } = z.object({ driverId: z.uuid() }).parse(req.params);
    const { decision, note } = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().max(300).optional() }).parse(req.body);
    const p = await one(db, `SELECT p.status, p.quiz_score, p.quiz_total, d.external_driver_id FROM reloop.driver_program p JOIN reloop.driver d USING (driver_id)
      WHERE driver_id = $1`, [driverId]);
    if (!p) throw notFound('Không có hồ sơ');
    if (p.status !== 'pending_review') throw conflict('not_pending', 'Hồ sơ không ở trạng thái chờ duyệt');
    const cfg = await getConfig(db);
    const score = `${p.quiz_score ?? 0}/${p.quiz_total ?? QUIZ.length}`;
    // Luật chương trình: đúng từ quiz_pass_score câu trở lên mới được duyệt; dưới mức thì từ chối kèm lý do để tài xế làm lại
    if (decision === 'approve' && (p.quiz_score ?? 0) < cfg.quiz_pass_score) {
      throw conflict('quiz_below_pass', `Tài xế mới đúng ${score} câu, cần ít nhất ${cfg.quiz_pass_score}/${p.quiz_total ?? QUIZ.length} mới duyệt được. Hãy từ chối để tài xế làm lại.`);
    }
    if (decision === 'reject' && (note?.trim().length ?? 0) < 3) throw unprocessable('note_required', 'Hãy ghi lý do từ chối để tài xế biết cần làm gì');
    const reviewed = await db.query(`UPDATE reloop.driver_program SET status = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now(), review_note = $5,
        cert_expires_at = CASE WHEN $2 = 'active' THEN now() + make_interval(days => $4) END WHERE driver_id = $1 AND status = 'pending_review'`,
      [driverId, decision === 'approve' ? 'active' : 'rejected', admin.admin_id, cfg.cert_valid_days, decision === 'reject' ? note!.trim() : null]);
    if (!reviewed.rowCount) throw conflict('not_pending', 'Hồ sơ không ở trạng thái chờ duyệt');
    await audit(db, `admin:${admin.admin_id}`, `driver.${decision === 'approve' ? 'approved' : 'rejected'}`, 'driver_program', driverId, { note, score }, admin.admin_id);
    await notify(p.external_driver_id, decision === 'approve' ? 'Đã duyệt tham gia ReLoop' : 'Hồ sơ ReLoop chưa được duyệt',
      decision === 'approve'
        ? `Bài kiểm tra an toàn đúng ${score} câu. Anh/chị gửi yêu cầu cấp túi tem trong ReLoop rồi bật nhận pin trong ca.`
        : `Bài kiểm tra đúng ${score} câu. ${note!.trim()} Mở ReLoop → Làm lại bài kiểm tra.`);
    return { driverId, status: decision === 'approve' ? 'active' : 'rejected' };
  });

  // =====================================================================
  // FR-17, 53: túi tem QR
  // =====================================================================
  app.post('/admin/tag-batches', async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const body = z.object({ driverId: z.uuid(), count: z.number().int().min(1).max(50), issuePoint: z.string().min(2) }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const d = await one(tx, 'SELECT driver_id FROM reloop.driver WHERE driver_id = $1', [body.driverId]);
      if (!d) throw notFound('Không tìm thấy tài xế');
      const b = await issueBatch(tx, body.driverId, body.count, body.issuePoint, admin.admin_id);
      return { batchCode: b.batchCode, issuedAt: b.issuedAt, qrCodes: b.qrCodes };
    });
    reply.code(201);
    return out;
  });

  // ---------- Yêu cầu cấp túi của tài xế ----------
  app.get('/admin/bag-requests', async (req) => {
    await requireAdmin(req, db);
    const { status } = z.object({ status: z.enum(['pending', 'ready', 'collected', 'rejected', 'all']).default('pending') }).parse(req.query);
    const counts = await many(db, `SELECT status, count(*)::int AS n FROM reloop.bag_request GROUP BY status`);
    return {
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      requests: await listBagRequests(db, status === 'all' ? 'true' : 'r.status = $1', status === 'all' ? [] : [status], 100),
      points: await issuePoints(db)
    };
  });

  app.post('/admin/bag-requests/:id/approve', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = z.object({ quantity: z.number().int().min(1).max(50).optional(), readyDays: z.number().int().min(1).max(14).default(3) }).parse(req.body ?? {});
    const out = await withTx(db, async (tx) => {
      const r = await one(tx, `SELECT r.*, p.name AS point_name, p.address, d.external_driver_id FROM reloop.bag_request r JOIN reloop.issue_point p USING (point_id)
        JOIN reloop.driver d ON d.driver_id = r.driver_id WHERE r.request_id = $1 FOR UPDATE OF r`, [id]);
      if (!r) throw notFound('Không tìm thấy yêu cầu');
      if (r.status !== 'pending') throw conflict('not_pending', 'Yêu cầu không còn chờ duyệt');
      const qty = body.quantity ?? r.quantity;
      const b = await issueBatch(tx, r.driver_id, qty, r.point_name, admin.admin_id);
      await tx.query(`UPDATE reloop.bag_request SET status = 'ready', approved_qty = $2, batch_id = $3, reviewed_at = now(), reviewed_by = $4,
        ready_until = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + $5::int WHERE request_id = $1`, [id, qty, b.batchId, admin.admin_id, body.readyDays]);
      await audit(tx, `admin:${admin.admin_id}`, 'bag_request.approved', 'bag_request', id, { quantity: qty, batchCode: b.batchCode }, admin.admin_id);
      return { r, qty, b };
    });
    await notify(out.r.external_driver_id, 'Túi tem đã sẵn sàng',
      `${out.qty} túi (lô ${out.b.batchCode}) chờ anh/chị tại ${out.r.point_name}, ${out.r.address}. Mở ReLoop để xem đường đi và kích hoạt túi.`,
      { kind: 'bag_ready', requestId: id });
    return { request: await getBagRequest(db, id), batchCode: out.b.batchCode };
  });

  app.post('/admin/bag-requests/:id/reject', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Ghi lý do từ chối').max(200) }).parse(req.body);
    const r = await one(db, `UPDATE reloop.bag_request r SET status = 'rejected', reject_reason = $2, reviewed_at = now(), reviewed_by = $3
      FROM reloop.driver d WHERE r.request_id = $1 AND r.status = 'pending' AND d.driver_id = r.driver_id RETURNING d.external_driver_id, r.code`, [id, reason, admin.admin_id]);
    if (!r) throw conflict('not_pending', 'Yêu cầu không còn chờ duyệt');
    await audit(db, `admin:${admin.admin_id}`, 'bag_request.rejected', 'bag_request', id, { reason }, admin.admin_id);
    await notify(r.external_driver_id, 'Yêu cầu cấp túi chưa được duyệt', `${r.code}: ${reason}`, { kind: 'bag_rejected', requestId: id });
    return getBagRequest(db, id);
  });

  // Nhân viên điểm cấp xác nhận đã giao túi (khi tài xế chưa kịp quét kích hoạt)
  app.post('/admin/bag-requests/:id/handed', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.bag_request SET status = 'collected', collected_at = now() WHERE request_id = $1 AND status = 'ready'`, [id]);
    if (!r.rowCount) throw conflict('not_ready', 'Yêu cầu chưa ở bước chờ đến lấy');
    await audit(db, `admin:${admin.admin_id}`, 'bag_request.handed', 'bag_request', id, {}, admin.admin_id);
    return getBagRequest(db, id);
  });

  app.get('/admin/tag-batches', async (req) => {
    await requireAdmin(req, db);
    return { batches: await many(db, `SELECT b.code, b.issue_point AS "issuePoint", b.issued_at AS "issuedAt", d.external_driver_id AS "externalDriverId", d.driver_id AS "driverId",
        count(t.*)::int AS total, count(t.*) FILTER (WHERE t.status = 'empty')::int AS empty, count(t.*) FILTER (WHERE t.status = 'issued')::int AS issued
      FROM reloop.tag_batch b JOIN reloop.driver d USING (driver_id) LEFT JOIN reloop.qr_tag t ON t.batch_id = b.batch_id GROUP BY b.batch_id, d.driver_id ORDER BY b.issued_at DESC LIMIT 100`) };
  });

  app.get('/admin/tag-batches/:code/print', async (req) => {
    await requireAdmin(req, db);
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const rows = await many(db, `SELECT t.qr_code FROM reloop.qr_tag t JOIN reloop.tag_batch b USING (batch_id) WHERE b.code = $1 ORDER BY t.qr_code`, [code]);
    if (!rows.length) throw notFound('Không có lô này');
    return { batchCode: code, qrCodes: rows.map((r) => r.qr_code) };
  });

  const TAG_STATUS: Record<string, string> = { issued: 'Chưa kích hoạt', empty: 'Túi trống', assigned: 'Đang chứa pin', used: 'Đã dùng · vô hiệu', disabled: 'Đã vô hiệu', reported: 'Tài xế báo lỗi · chờ xem' };
  app.get('/admin/tags', async (req) => {
    await requireAdmin(req, db);
    const { q, status } = z.object({ q: z.string().default(''), status: z.string().optional() }).parse(req.query);
    const rows = await many(db, `SELECT t.*, b.code AS batch_code, d.external_driver_id, s.code AS submission_code FROM reloop.qr_tag t
      LEFT JOIN reloop.tag_batch b ON b.batch_id = t.batch_id JOIN reloop.driver d ON d.driver_id = t.driver_id LEFT JOIN reloop.battery_submission s ON s.submission_id = t.submission_id
      WHERE (t.qr_code ILIKE $1 OR b.code ILIKE $1) AND ($2::text IS NULL OR t.status = $2) ORDER BY t.reported_at DESC NULLS LAST, t.qr_code LIMIT 200`, [`%${q}%`, status ?? null]);
    return { tags: rows.map((t) => ({ qrCode: t.qr_code, batchCode: t.batch_code, externalDriverId: t.external_driver_id, status: t.status, statusLabel: TAG_STATUS[t.status],
      submissionCode: t.submission_code, disabledReason: t.disabled_reason, reportedReason: t.reported_reason, reportedAt: t.reported_at, hasPhoto: !!t.reported_photo,
      activatedAt: t.activated_at, receivedAt: t.received_at })) };
  });

  app.get('/admin/tags/:qr/photo', async (req, reply) => {
    await requireAdmin(req, db);
    const { qr } = z.object({ qr: z.string() }).parse(req.params);
    const t = await one(db, 'SELECT reported_photo FROM reloop.qr_tag WHERE qr_code = $1', [qr]);
    if (!t?.reported_photo) throw notFound('Không có ảnh');
    reply.type('image/jpeg');
    return readEncrypted(t.reported_photo);
  });

  app.post('/admin/tags/:qr/disable', async (req) => {
    const admin = await requireAdmin(req, db);
    const { qr } = z.object({ qr: z.string() }).parse(req.params);
    const { reason } = z.object({ reason: z.string().min(2).max(200) }).parse(req.body);
    const t = await one(db, 'SELECT status FROM reloop.qr_tag WHERE qr_code = $1', [qr]);
    if (!t) throw notFound('Không có mã tem này');
    if (t.status === 'assigned') throw conflict('tag_in_use', 'Tem đang chứa pin của một lượt gửi, không vô hiệu được');
    await db.query(`UPDATE reloop.qr_tag SET status = 'disabled', disabled_reason = $2 WHERE qr_code = $1`, [qr, reason]);
    await audit(db, `admin:${admin.admin_id}`, 'tag.disabled', 'qr_tag', qr, { reason }, admin.admin_id);
    return { qrCode: qr, status: 'disabled' };
  });

  // Figma A12: tài xế báo lỗi tem → mở khóa hoặc vô hiệu
  app.post('/admin/tags/:qr/review', async (req) => {
    const admin = await requireAdmin(req, db);
    const { qr } = z.object({ qr: z.string() }).parse(req.params);
    const { decision } = z.object({ decision: z.enum(['unlock', 'disable']) }).parse(req.body);
    const t = await one(db, 'SELECT * FROM reloop.qr_tag WHERE qr_code = $1', [qr]);
    if (!t || t.status !== 'reported') throw conflict('not_reported', 'Tem không ở trạng thái báo lỗi');
    if (decision === 'unlock') await db.query(`UPDATE reloop.qr_tag SET status = coalesce(status_before_report, 'empty') WHERE qr_tag_id = $1`, [t.qr_tag_id]);
    else await db.query(`UPDATE reloop.qr_tag SET status = 'disabled', disabled_reason = 'unreadable' WHERE qr_tag_id = $1`, [t.qr_tag_id]);
    await audit(db, `admin:${admin.admin_id}`, `tag.report_${decision}`, 'qr_tag', qr, {}, admin.admin_id);
    return { qrCode: qr, status: decision === 'unlock' ? (t.status_before_report ?? 'empty') : 'disabled' };
  });

  // =====================================================================
  // Lượt gửi, sự cố, tạm giữ
  // =====================================================================
  app.get('/admin/submissions', async (req) => {
    await requireAdmin(req, db);
    const { status, q } = z.object({ status: z.string().optional(), q: z.string().default('') }).parse(req.query);
    const rows = await many(db, `SELECT s.*, t.qr_code, d.external_driver_id, b.name AS bin_name FROM reloop.battery_submission s
      LEFT JOIN reloop.qr_tag t ON t.submission_id = s.submission_id LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id LEFT JOIN reloop.bin b ON b.bin_id = s.bin_id
      WHERE ($1::text IS NULL OR s.status = $1) AND (s.code ILIKE $2 OR coalesce(t.qr_code,'') ILIKE $2) ORDER BY s.updated_at DESC LIMIT 200`, [status ?? null, `%${q}%`]);
    const counts = await many(db, `SELECT status, count(*)::int AS n FROM reloop.battery_submission GROUP BY status`);
    return { counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), submissions: rows.map((s) => ({
      id: s.submission_id, code: s.code, status: s.status, statusLabel: STATUS_LABEL[s.status], qrCode: s.qr_code, externalDriverId: s.external_driver_id,
      estimatedGrams: s.estimated_grams, measuredGrams: s.measured_grams, reconcile: s.reconcile_result, reconcileLabel: s.reconcile_result ? RECONCILE_LABEL[s.reconcile_result] : null,
      deviationPct: s.deviation_pct, binName: s.bin_name, flagged: s.flagged, createdAt: s.created_at, updatedAt: s.updated_at })) };
  });

  // NFR-24: truy vết một lượt gửi, mỗi sự kiện có thời điểm, người/thiết bị và kết quả
  app.get('/admin/submissions/:code/trace', async (req) => {
    await requireAdmin(req, db);
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const s = await loadSubmission(db, 's.code = $1', [code]);
    if (!s) throw notFound('Không tìm thấy lượt gửi');
    const events = await many(db, `SELECT created_at AS at, actor, action, detail FROM reloop.audit_log
      WHERE (target_table = 'battery_submission' AND target_id = $1) OR (detail->>'submissionId' = $1) ORDER BY created_at, log_id`, [s.id]);
    const scans = await many(db, `SELECT scanned_at AS at, received_at AS "receivedAt", qr_code AS "qrCode", offline, manual, result, reason
      FROM reloop.scan_event WHERE submission_id = $1 ORDER BY scanned_at`, [s.id]);
    const commands = await many(db, `SELECT code, bin_id AS "binId", slot, status, sent_at AS "sentAt", acked_at AS "ackedAt", weighed_at AS "weighedAt" FROM reloop.bin_command WHERE submission_id = $1 ORDER BY sent_at`, [s.id]);
    const weights = await many(db, `SELECT w.message_id AS "messageId", w.grams, w.measured_at AS "measuredAt", w.result, w.reason FROM reloop.weigh_message w
      JOIN reloop.bin_command c ON c.code = w.command_code WHERE c.submission_id = $1 ORDER BY w.received_at`, [s.id]);
    const doc = await one(db, 'SELECT code, payload, created_at AS "createdAt" FROM reloop.handover_doc WHERE submission_id = $1', [s.id]);
    const points = await many(db, `SELECT delta, kind, ref_key AS "refKey", created_at AS at FROM reloop.point_entry WHERE submission_id = $1 ORDER BY created_at`, [s.id]);
    const rewards = await many(db, `SELECT e.amount, e.kind, e.created_at AS at, p.code AS "payoutCode", p.status AS "payoutStatus" FROM reloop.reward_entry e
      LEFT JOIN reloop.payout_batch p USING (payout_id) WHERE e.submission_id = $1`, [s.id]);
    const hold = await one(db, `SELECT customer_points AS points, driver_reward AS reward, reason, status, resolution_note AS note FROM reloop.reward_hold WHERE submission_id = $1`, [s.id]);
    const complaints = await many(db, `SELECT code, status, reason FROM reloop.complaint WHERE submission_id = $1`, [s.id]);
    const alerts = await many(db, `SELECT code, rule, score, status FROM reloop.fraud_alert WHERE $1 = ANY(submission_ids)`, [s.id]);
    return { submission: s, events, scans, commands, weights, document: doc, points, rewards, hold, complaints, alerts };
  });

  // Duyệt khoản tạm giữ do lệch cân (FR-41)
  app.post('/admin/holds/:submissionId/resolve', async (req) => {
    const admin = await requireAdmin(req, db);
    const { submissionId } = z.object({ submissionId: z.uuid() }).parse(req.params);
    const { decision, note } = z.object({ decision: z.enum(['release', 'cancel']), note: z.string().min(2).max(300) }).parse(req.body);
    const r = await withTx(db, async (tx) => decision === 'release' ? releaseHold(tx, submissionId, admin.admin_id, note) : (await cancelHold(tx, submissionId, admin.admin_id, note), null));
    if (r) {
      const ids = await one(db, `SELECT c.external_customer_id, d.external_driver_id, s.code FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id)
        LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id WHERE s.submission_id = $1`, [submissionId]);
      await notify(ids.external_customer_id, `+${r.points} điểm Eco`, `Lượt ${ids.code} đã được duyệt, điểm vào ví.`, { submissionId });
      if (ids.external_driver_id) await notify(ids.external_driver_id, `+${r.reward.toLocaleString('vi-VN')}đ thưởng ReLoop`, `Lượt ${ids.code} đã được duyệt.`, { submissionId });
    }
    return { submissionId, decision };
  });

  app.get('/admin/incidents', async (req) => {
    await requireAdmin(req, db);
    return { incidents: await many(db, `SELECT i.incident_id AS id, i.incident_type AS type, i.status, i.reported_at AS "reportedAt", i.lat, i.lng, (i.photo_file IS NOT NULL) AS "hasPhoto",
        s.code AS "submissionCode", t.qr_code AS "qrCode", d.external_driver_id AS "externalDriverId"
      FROM reloop.battery_incident i LEFT JOIN reloop.battery_submission s USING (submission_id) LEFT JOIN reloop.qr_tag t ON t.submission_id = i.submission_id
      JOIN reloop.driver d ON d.driver_id = i.driver_id ORDER BY i.reported_at DESC LIMIT 100`) };
  });

  app.get('/admin/incidents/:id/photo', async (req, reply) => {
    await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const i = await one(db, 'SELECT photo_file FROM reloop.battery_incident WHERE incident_id = $1', [id]);
    if (!i?.photo_file) throw notFound('Không có ảnh');
    reply.type('image/jpeg');
    return readEncrypted(i.photo_file);
  });

  app.post('/admin/incidents/:id/resolve', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    await db.query(`UPDATE reloop.battery_incident SET status = 'resolved' WHERE incident_id = $1`, [id]);
    await audit(db, `admin:${admin.admin_id}`, 'incident.resolved', 'battery_incident', id, {}, admin.admin_id);
    return { id, status: 'resolved' };
  });

  // =====================================================================
  // FR-48 – 50: thùng thu gom
  // =====================================================================
  const binBody = z.object({
    binId: z.string().regex(/^BIN-[A-Z0-9]{2,10}$/), name: z.string().min(3).max(120), qrCode: z.string().min(3).max(60),
    lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
    openFrom: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(), openTo: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    capacityKg: z.number().positive().max(500),
    compartments: z.array(z.object({ slot: z.number().int().min(1).max(8), group: z.string().min(1).max(10) })).min(1).max(8)
  });

  app.get('/admin/bins', async (req) => {
    await requireAdmin(req, db);
    const cfg = await getConfig(db);
    const rows = await many(db, `SELECT b.*, (SELECT json_agg(json_build_object('slot', c.slot, 'group', c.bin_group) ORDER BY c.slot) FROM reloop.bin_compartment c WHERE c.bin_id = b.bin_id) AS compartments,
      (SELECT row_to_json(x) FROM (SELECT removed_grams AS "removedGrams", collector, cleaned_at AS "cleanedAt" FROM reloop.bin_cleaning WHERE bin_id = b.bin_id ORDER BY cleaned_at DESC LIMIT 1) x) AS last_cleaning
      FROM reloop.bin b WHERE b.bin_id <> 'BIN-MON' ORDER BY b.status, b.bin_id`);   // thùng giám sát NFR-04 không hiện cho quản trị
    const bins = rows.map((b) => ({ ...binDto(b), compartments: b.compartments ?? [], lastCleaning: b.last_cleaning }));
    const open = await listOrders(db, `o.status IN ('sent','accepted')`, []);
    const orderOf = (id: string) => open.find((o) => o.bin.id === id) ?? null;
    const alerts = bins.filter((b) => b.status === 'active' && b.fillPct >= cfg.bin_near_full_pct).map((b) => {
      const o = orderOf(b.binId);
      const tail = o ? ` Lệnh ${o.code} → ${o.collector.name}: ${o.statusLabel.toLowerCase()}.` : ' Chưa có lệnh thu gom: bấm "Báo thu gom".';
      return { binId: b.binId, name: b.name, fillPct: b.fillPct, hidden: b.hidden, hasOrder: !!o,
        message: (b.fillPct >= 100 ? `${b.name} đầy ${b.fillPct}%, đang tạm ẩn khỏi gợi ý cho tài xế.` : `${b.name} đã đầy ${b.fillPct}%.`) + tail };
    });
    return { bins: bins.map((b) => ({ ...b, openOrder: orderOf(b.binId) })), alerts, nearFullPct: cfg.bin_near_full_pct };
  });

  app.post('/admin/bins', async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const b = binBody.parse(req.body);
    const secret = randomBytes(24).toString('hex');
    await withTx(db, async (tx) => {
      const ex = await one(tx, 'SELECT 1 FROM reloop.bin WHERE bin_id = $1 OR qr_code = $2', [b.binId, b.qrCode]);
      if (ex) throw conflict('duplicate_bin', 'Mã thùng hoặc mã QR đã tồn tại');
      await tx.query(`INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, open_from, open_to, capacity_grams, device_secret) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [b.binId, b.qrCode, b.name, b.lat, b.lng, b.openFrom ?? null, b.openTo ?? null, Math.round(b.capacityKg * 1000), secret]);
      for (const c of b.compartments) await tx.query('INSERT INTO reloop.bin_compartment VALUES ($1,$2,$3)', [b.binId, c.slot, c.group]);
      await audit(tx, `admin:${admin.admin_id}`, 'bin.created', 'bin', b.binId, { name: b.name }, admin.admin_id);
    });
    reply.code(201);
    // Khóa thiết bị chỉ hiện một lần để cài vào thùng
    return { binId: b.binId, deviceSecret: secret };
  });

  app.patch('/admin/bins/:id', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = binBody.omit({ binId: true }).partial().parse(req.body);
    await withTx(db, async (tx) => {
      const cur = await one(tx, 'SELECT * FROM reloop.bin WHERE bin_id = $1 FOR UPDATE', [id]);
      if (!cur) throw notFound('Không có thùng');
      await tx.query(`UPDATE reloop.bin SET name = coalesce($2,name), qr_code = coalesce($3,qr_code), lat = coalesce($4,lat), lng = coalesce($5,lng),
        open_from = CASE WHEN $6 THEN $7::time ELSE open_from END, open_to = CASE WHEN $6 THEN $8::time ELSE open_to END,
        capacity_grams = coalesce($9, capacity_grams), hidden = (fill_grams >= coalesce($9, capacity_grams)), updated_at = now() WHERE bin_id = $1`,
        [id, b.name ?? null, b.qrCode ?? null, b.lat ?? null, b.lng ?? null, b.openFrom !== undefined, b.openFrom ?? null, b.openTo ?? null, b.capacityKg ? Math.round(b.capacityKg * 1000) : null]);
      if (b.compartments) {
        await tx.query('DELETE FROM reloop.bin_compartment WHERE bin_id = $1', [id]);
        for (const c of b.compartments) await tx.query('INSERT INTO reloop.bin_compartment VALUES ($1,$2,$3)', [id, c.slot, c.group]);
      }
      await audit(tx, `admin:${admin.admin_id}`, 'bin.updated', 'bin', id, { fields: Object.keys(b) }, admin.admin_id);
    });
    return { binId: id, updated: true };
  });

  app.post('/admin/bins/:id/remove', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const r = await one(db, `UPDATE reloop.bin SET status = 'removed', hidden = true, updated_at = now() WHERE bin_id = $1 RETURNING bin_id`, [id]);
    if (!r) throw notFound('Không có thùng');
    await audit(db, `admin:${admin.admin_id}`, 'bin.removed', 'bin', id, {}, admin.admin_id);
    return { binId: id, status: 'removed' };
  });

  // =====================================================================
  // Lệnh thu gom: quản trị báo / theo dõi; đơn vị thu gom nhận lệnh, đến lấy, xác nhận bằng mã thùng
  // =====================================================================
  app.get('/admin/collectors', async (req) => {
    await requireAdmin(req, db);
    return { collectors: await many(db, `SELECT collector_id AS id, name, phone, email, areas, active FROM reloop.collector ORDER BY collector_id`) };
  });

  app.get('/admin/collection-orders', async (req) => {
    await requireAdmin(req, db);
    const { status } = z.object({ status: z.enum(['open', 'collected', 'cancelled', 'all']).default('open') }).parse(req.query);
    const where = status === 'open' ? `o.status IN ('sent','accepted')` : status === 'all' ? 'true' : 'o.status = $1';
    return { orders: await listOrders(db, where, ['open', 'all'].includes(status) ? [] : [status]) };
  });

  app.post('/admin/bins/:id/collection-orders', async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ collectorId: z.string().optional(), note: z.string().max(200).optional() }).parse(req.body ?? {});
    if (!(await one(db, `SELECT 1 FROM reloop.bin WHERE bin_id = $1 AND status = 'active'`, [id]))) throw notFound('Không có thùng');
    const r = await createOrder(db, id, { trigger: 'admin', collectorId: b.collectorId, note: b.note?.trim() || undefined, adminId: admin.admin_id });
    if (!r.orderId) throw unprocessable('no_collector', 'Chưa có đơn vị thu gom nào đang hoạt động');
    if (!r.created) throw conflict('order_open', 'Thùng này đã có lệnh thu gom đang mở');
    reply.code(201);
    return getOrder(db, r.orderId);
  });

  app.post('/admin/collection-orders/:id/cancel', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.collection_order SET status = 'cancelled' WHERE order_id = $1 AND status IN ('sent','accepted')`, [id]);
    if (!r.rowCount) throw conflict('not_open', 'Lệnh không còn mở');
    await audit(db, `admin:${admin.admin_id}`, 'collection.cancelled', 'collection_order', id, {}, admin.admin_id);
    return getOrder(db, id);
  });

  // ----- Trang của đơn vị thu gom -----
  app.get('/admin/collector/orders', async (req) => {
    const me = await requireAdmin(req, db, { collector: 'only' });
    const c = await one(db, 'SELECT collector_id AS id, name, phone FROM reloop.collector WHERE collector_id = $1', [me.collector_id]);
    return {
      collector: c,
      open: await listOrders(db, `o.collector_id = $1 AND o.status IN ('sent','accepted')`, [me.collector_id]),
      done: await listOrders(db, `o.collector_id = $1 AND o.status = 'collected'`, [me.collector_id], 20)
    };
  });

  app.post('/admin/collector/orders/:id/accept', async (req) => {
    const me = await requireAdmin(req, db, { collector: 'only' });
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.collection_order SET status = 'accepted', accepted_at = now() WHERE order_id = $1 AND collector_id = $2 AND status = 'sent'`, [id, me.collector_id]);
    if (!r.rowCount) throw conflict('not_sent', 'Lệnh không còn ở bước chờ nhận');
    await audit(db, `collector:${me.collector_id}`, 'collection.accepted', 'collection_order', id, {}, me.admin_id);
    return getOrder(db, id);
  });

  app.post('/admin/collector/orders/:id/collect', async (req) => {
    const me = await requireAdmin(req, db, { collector: 'only' });
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const b = z.object({ binQr: z.string().trim().min(3), removedKg: z.number().min(0.001, 'Nhập khối lượng thu gom từ 0,001 kg').max(1000) }).parse(req.body);
    await withTx(db, async (tx) => {
      const o = await one(tx, `SELECT o.*, b.qr_code, b.fill_grams, c.name AS collector_name FROM reloop.collection_order o JOIN reloop.bin b USING (bin_id)
        JOIN reloop.collector c USING (collector_id) WHERE o.order_id = $1 AND o.collector_id = $2 FOR UPDATE OF o, b`, [id, me.collector_id]);
      if (!o) throw notFound('Không có lệnh này');
      if (!['sent', 'accepted'].includes(o.status)) throw conflict('not_open', 'Lệnh đã đóng');
      // Quét / gõ đúng mã QR dán trên thùng mới xác nhận được (chống xác nhận khống)
      if (b.binQr.toUpperCase() !== String(o.qr_code).toUpperCase()) throw unprocessable('wrong_bin', `Mã thùng không khớp lệnh ${o.code}`);
      const cl = await one(tx, `INSERT INTO reloop.bin_cleaning (bin_id, removed_grams, fill_before, collector, admin_id) VALUES ($1,$2,$3,$4,$5) RETURNING cleaning_id, cleaned_at`,
        [o.bin_id, Math.round(b.removedKg * 1000), o.fill_grams, o.collector_name, me.admin_id]);
      await tx.query(`UPDATE reloop.bin SET fill_grams = 0, hidden = false, last_cleaned_at = $2, updated_at = now() WHERE bin_id = $1`, [o.bin_id, cl.cleaned_at]);
      await tx.query(`UPDATE reloop.collection_order SET status = 'collected', collected_at = now(), collected_grams = $2, cleaning_id = $3, accepted_at = coalesce(accepted_at, now())
        WHERE order_id = $1`, [id, Math.round(b.removedKg * 1000), cl.cleaning_id]);
      await audit(tx, `collector:${me.collector_id}`, 'bin.cleaned', 'bin', o.bin_id, { removedGrams: Math.round(b.removedKg * 1000), fillBefore: o.fill_grams, order: o.code }, me.admin_id);
    });
    return getOrder(db, id);
  });

  // FR-50: xác nhận đã dọn, đặt lại mức đầy 0%
  app.post('/admin/bins/:id/cleanings', async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ removedKg: z.number().min(0.001, 'Nhập khối lượng thu gom từ 0,001 kg').max(1000), collector: z.string().max(120).optional() }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const bin = await one(tx, 'SELECT * FROM reloop.bin WHERE bin_id = $1 FOR UPDATE', [id]);
      if (!bin) throw notFound('Không có thùng');
      const c = await one(tx, `INSERT INTO reloop.bin_cleaning (bin_id, removed_grams, fill_before, collector, admin_id) VALUES ($1,$2,$3,$4,$5) RETURNING cleaning_id, cleaned_at`,
        [id, Math.round(b.removedKg * 1000), bin.fill_grams, b.collector ?? null, admin.admin_id]);
      await tx.query(`UPDATE reloop.bin SET fill_grams = 0, hidden = false, last_cleaned_at = $2, updated_at = now() WHERE bin_id = $1`, [id, c.cleaned_at]);
      await audit(tx, `admin:${admin.admin_id}`, 'bin.cleaned', 'bin', id, { removedGrams: Math.round(b.removedKg * 1000), fillBefore: bin.fill_grams }, admin.admin_id);
      await tx.query(`UPDATE reloop.collection_order SET status = 'collected', collected_at = now(), collected_grams = $2, cleaning_id = $3
        WHERE bin_id = $1 AND status IN ('sent','accepted')`, [id, Math.round(b.removedKg * 1000), c.cleaning_id]);
      return { cleaningId: c.cleaning_id, cleanedAt: c.cleaned_at, fillBefore: bin.fill_grams, fillPct: 0 };
    });
    reply.code(201);
    return out;
  });

  // =====================================================================
  // FR-52, NFR-25: cấu hình danh mục và quy tắc, lưu phiên bản
  // =====================================================================
  const configSchema = z.object({
    max_batteries_per_submission: z.number().int().min(1).max(200), max_vehicle_grams: z.number().int().min(100).max(50000),
    tag_hold_hours: z.number().int().min(1).max(168), quiz_pass_score: z.number().int().min(1).max(10), cert_valid_days: z.number().int().min(30).max(1095),
    bin_scan_radius_m: z.number().int().min(10).max(1000), weigh_match_pct: z.number().min(1).max(100), weigh_review_pct: z.number().min(1).max(200),
    bin_near_full_pct: z.number().int().min(50).max(100), max_submissions_per_month: z.number().int().min(1).max(100), max_points_per_month: z.number().int().min(100).max(1_000_000),
    bin_ack_timeout_s: z.number().int().min(2).max(60), terms_version: z.string().min(2).max(40)
  }).partial().strict();

  app.get('/admin/config', async (req) => {
    await requireAdmin(req, db);
    const ver = await one(db, `SELECT v.version, v.created_at, a.email FROM reloop.config_version v LEFT JOIN reloop.admin a USING (admin_id) ORDER BY version DESC LIMIT 1`);
    return {
      config: await getConfig(db),
      batteryTypes: await many(db, `SELECT battery_type_id AS id, type_name AS name, unit_weight AS "unitWeight", bin_group AS "binGroup", accepted FROM reloop.battery_type ORDER BY accepted DESC, unit_weight DESC`),
      pointRule: await one(db, `SELECT rule_id AS id, points_per_gram AS "pointsPerGram", reward_per_gram AS "rewardPerGram", effective_from AS "effectiveFrom" FROM reloop.point_rule
        WHERE current_date BETWEEN effective_from AND effective_to ORDER BY effective_from DESC LIMIT 1`),
      version: ver ? { version: ver.version, savedAt: ver.created_at, by: ver.email } : null
    };
  });

  app.put('/admin/config', async (req) => {
    const admin = await requireAdmin(req, db);
    const body = configSchema.parse(req.body);
    const merged = { ...(await getConfig(db)), ...body };
    if (merged.weigh_review_pct <= merged.weigh_match_pct) throw unprocessable('invalid_threshold', 'Ngưỡng "chờ xem xét" phải lớn hơn ngưỡng "khớp"');
    const v = await withTx(db, async (tx) => {
      for (const [k, val] of Object.entries(body)) await tx.query(`INSERT INTO reloop.config (key, value, updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [k, JSON.stringify(val)]);
      const n = await one<{ v: number }>(tx, 'SELECT coalesce(max(version),0)::int + 1 AS v FROM reloop.config_version');
      await tx.query('INSERT INTO reloop.config_version (version, snapshot, admin_id) VALUES ($1,$2,$3)', [n!.v, JSON.stringify(await getConfig(tx)), admin.admin_id]);
      await audit(tx, `admin:${admin.admin_id}`, 'config.saved', 'config', `v${n!.v}`, { changed: Object.keys(body) }, admin.admin_id);
      return n!.v;
    });
    return { version: v, message: `Đã lưu phiên bản cấu hình v${v} · áp dụng cho lượt gửi mới` };
  });

  const typeBody = z.object({ name: z.string().min(2).max(60), unitWeight: z.number().int().min(1).max(5000), binGroup: z.string().min(1).max(10), accepted: z.boolean() });
  app.put('/admin/battery-types/:id', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.string().regex(/^[A-Z0-9_]{2,20}$/) }).parse(req.params);
    const t = typeBody.parse(req.body);
    await db.query(`INSERT INTO reloop.battery_type (battery_type_id, type_name, unit_weight, bin_group, accepted) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (battery_type_id) DO UPDATE SET type_name = EXCLUDED.type_name, unit_weight = EXCLUDED.unit_weight, bin_group = EXCLUDED.bin_group, accepted = EXCLUDED.accepted`,
      [id, t.name, t.unitWeight, t.binGroup, t.accepted]);
    await audit(db, `admin:${admin.admin_id}`, 'battery_type.saved', 'battery_type', id, t, admin.admin_id);
    return { id, ...t };
  });

  app.put('/admin/point-rule', async (req) => {
    const admin = await requireAdmin(req, db);
    const r = z.object({ pointsPerGram: z.number().min(0).max(100), rewardPerGram: z.number().min(0).max(1000) }).parse(req.body);
    const id = `R${Date.now().toString(36).toUpperCase()}`;
    await withTx(db, async (tx) => {
      await tx.query(`UPDATE reloop.point_rule SET effective_to = current_date - 1 WHERE current_date BETWEEN effective_from AND effective_to AND effective_from < current_date`);
      await tx.query(`DELETE FROM reloop.point_rule WHERE effective_from = current_date`);
      await tx.query(`INSERT INTO reloop.point_rule VALUES ($1,'Quy tắc cập nhật',$2,$3,current_date,'2099-12-31')`, [id, r.pointsPerGram, r.rewardPerGram]);
      await audit(tx, `admin:${admin.admin_id}`, 'point_rule.saved', 'point_rule', id, r, admin.admin_id);
    });
    return { id, ...r };
  });

  // =====================================================================
  // FR-45: voucher tài trợ
  // =====================================================================
  app.get('/admin/vouchers', async (req) => {
    await requireAdmin(req, db);
    const rows = await many(db, `SELECT v.*, CASE WHEN v.valid_to < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN 'expired'
        WHEN v.quantity_left = 0 THEN 'sold_out' ELSE v.status END AS effective_status, count(r.*)::int AS redeemed, count(r.*) FILTER (WHERE r.used_at IS NOT NULL)::int AS used,
        count(r.*) FILTER (WHERE r.created_at >= date_trunc('month', now()))::int AS month_redeemed
      FROM reloop.voucher v LEFT JOIN reloop.voucher_redemption r USING (voucher_id) GROUP BY v.voucher_id ORDER BY v.status, v.valid_to`);
    const pts = await one(db, `SELECT coalesce(-sum(delta),0)::int AS p FROM reloop.point_entry WHERE kind = 'redeem'`);
    return {
      stats: { open: rows.filter((v) => v.effective_status === 'open').length, monthRedeemed: rows.reduce((a, v) => a + v.month_redeemed, 0),
        redeemed: rows.reduce((a, v) => a + v.redeemed, 0), used: rows.reduce((a, v) => a + v.used, 0), pointsRedeemed: pts.p },
      vouchers: rows.map((v) => ({ id: v.voucher_id, name: displayLabel(v.name), sponsor: displaySponsor(v.voucher_id, v.sponsor), kind: v.kind, pointsCost: v.points_cost, valueVnd: v.value_vnd,
        quantityTotal: v.quantity_total, quantityLeft: v.quantity_left, redeemed: v.redeemed, used: v.used, validTo: v.valid_to, conditions: displayLabel(v.conditions),
        status: v.effective_status, vehicleScope: v.vehicle_scope, discountPct: v.discount_pct }))
    };
  });

  app.post('/admin/vouchers', async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const v = z.object({
      name: z.string().min(3).max(120), sponsor: z.string().min(2).max(80), kind: z.enum(['ride_discount', 'partner']),
      pointsCost: z.number().int().min(1).max(1_000_000), valueVnd: z.number().int().min(0).max(10_000_000),
      vehicleScope: z.enum(['all', 'bike', 'car']).default('all'),
      discountPct: z.number().int().min(1).max(100).nullable().default(null),
      quantity: z.number().int().min(1).max(1_000_000).nullable(), validTo: z.iso.date(), conditions: z.string().max(300).optional()
    }).parse(req.body);
    if (v.kind === 'ride_discount' && v.valueVnd <= 0)
      throw unprocessable('invalid_discount', 'Giá trị giảm hoặc mức trần phải lớn hơn 0 đồng.');
    if (v.kind === 'partner' && (v.discountPct !== null || v.vehicleScope !== 'all'))
      throw unprocessable('invalid_discount', 'Loại xe và tỷ lệ giảm chỉ dành cho voucher chuyến xe.');
    const valid = await one(db, `SELECT $1::date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ok`, [v.validTo]);
    if (!valid?.ok) throw unprocessable('invalid_date', 'Hạn dùng phải từ hôm nay trở đi');
    const id = `V-${randomUUID().slice(0, 6).toUpperCase()}`;
    await db.query(`INSERT INTO reloop.voucher (voucher_id, name, sponsor, kind, points_cost, value_vnd, quantity_total, quantity_left, valid_to, conditions, vehicle_scope, discount_pct)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11)`, [id, v.name, v.sponsor, v.kind, v.pointsCost, v.valueVnd, v.quantity, v.validTo, v.conditions ?? null, v.vehicleScope, v.discountPct]);
    await audit(db, `admin:${admin.admin_id}`, 'voucher.imported', 'voucher', id, { name: v.name, quantity: v.quantity }, admin.admin_id);
    reply.code(201);
    return { id, ...v };
  });

  app.post('/admin/vouchers/:id/close', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.string() }).parse(req.params);
    await db.query(`UPDATE reloop.voucher SET status = 'closed' WHERE voucher_id = $1`, [id]);
    await audit(db, `admin:${admin.admin_id}`, 'voucher.closed', 'voucher', id, {}, admin.admin_id);
    return { id, status: 'closed' };
  });

  // =====================================================================
  // FR-55, 56: cảnh báo gian lận
  // =====================================================================
  const RULE_LABEL: Record<string, string> = { weight_mismatch: 'Lệch cân lặp lại', repeated_pair: 'Khách và tài xế lặp lại', burst_submissions: 'Nhiều lượt gửi trong thời gian ngắn', false_declaration: 'Khai báo sai nhiều lần' };
  app.get('/admin/fraud-alerts', async (req) => {
    await requireAdmin(req, db);
    const { status } = z.object({ status: z.enum(['open', 'confirmed', 'dismissed']).optional() }).parse(req.query);
    const rows = await many(db, `SELECT f.*, coalesce(d.external_driver_id, c.external_customer_id) AS external_id,
        (SELECT coalesce(sum(h.customer_points),0)::int FROM reloop.reward_hold h WHERE h.submission_id = ANY(f.submission_ids) AND h.status = 'held') AS held_points,
        (SELECT coalesce(sum(h.driver_reward),0)::int FROM reloop.reward_hold h WHERE h.submission_id = ANY(f.submission_ids) AND h.status = 'held') AS held_reward,
        (SELECT array_agg(code) FROM reloop.battery_submission WHERE submission_id = ANY(f.submission_ids)) AS submission_codes
      FROM reloop.fraud_alert f LEFT JOIN reloop.driver d ON f.subject_type = 'driver' AND d.driver_id = f.subject_id
      LEFT JOIN reloop.customer c ON f.subject_type = 'customer' AND c.customer_id = f.subject_id
      WHERE ($1::text IS NULL OR f.status = $1) ORDER BY f.status = 'open' DESC, f.score DESC, f.created_at DESC LIMIT 100`, [status ?? null]);
    return { alerts: rows.map((a) => ({ id: a.alert_id, code: a.code, rule: a.rule, ruleLabel: RULE_LABEL[a.rule] ?? a.rule, subjectType: a.subject_type, subjectId: a.subject_id,
      externalId: a.external_id, score: a.score, evidence: a.evidence, submissionCodes: a.submission_codes ?? [], heldPoints: a.held_points, heldReward: a.held_reward,
      status: a.status, note: a.note, lockDays: a.lock_days, createdAt: a.created_at, resolvedAt: a.resolved_at })) };
  });

  app.post('/admin/fraud-alerts/:id/resolve', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const b = z.object({ decision: z.enum(['confirm', 'dismiss']), lockDays: z.number().int().min(0).max(365).default(0), note: z.string().min(2).max(500) }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const a = await one(tx, 'SELECT * FROM reloop.fraud_alert WHERE alert_id = $1 FOR UPDATE', [id]);
      if (!a) throw notFound('Không có cảnh báo');
      if (a.status !== 'open') throw conflict('alert_resolved', 'Cảnh báo đã được xử lý');
      let affected = 0;
      for (const sid of a.submission_ids as string[]) {
        const h = await one(tx, `SELECT h.status, s.reconcile_result FROM reloop.reward_hold h JOIN reloop.battery_submission s USING (submission_id) WHERE h.submission_id = $1`, [sid]);
        if (!h || h.status !== 'held') continue;
        if (b.decision === 'confirm') { await cancelHold(tx, sid, admin.admin_id, `Xác nhận gian lận ${a.code}`); affected++; }
        else if (h.reconcile_result === 'match') { await releaseHold(tx, sid, admin.admin_id, `Bác bỏ cảnh báo ${a.code}`); affected++; }
      }
      if (b.decision === 'confirm' && b.lockDays > 0) {
        // FR-56: chỉ khóa quyền EcoBattery, không đụng tới tài khoản TTAP
        if (a.subject_type === 'driver') await tx.query(`UPDATE reloop.driver SET status = 'locked', locked_until = now() + make_interval(days => $2) WHERE driver_id = $1`, [a.subject_id, b.lockDays]);
        else await tx.query(`UPDATE reloop.customer SET status = 'locked' WHERE customer_id = $1`, [a.subject_id]);
      }
      if (b.decision === 'dismiss') await tx.query(`UPDATE reloop.battery_submission SET flagged = false WHERE submission_id = ANY($1)`, [a.submission_ids]);
      await tx.query(`UPDATE reloop.fraud_alert SET status = $2, note = $3, lock_days = $4, resolved_by = $5, resolved_at = now() WHERE alert_id = $1`,
        [id, b.decision === 'confirm' ? 'confirmed' : 'dismissed', b.note, b.decision === 'confirm' ? b.lockDays : null, admin.admin_id]);
      await audit(tx, `admin:${admin.admin_id}`, `fraud.${b.decision}ed`, 'fraud_alert', id, { code: a.code, lockDays: b.lockDays, affected }, admin.admin_id);
      return { id, code: a.code, status: b.decision === 'confirm' ? 'confirmed' : 'dismissed', affectedSubmissions: affected };
    });
    return out;
  });

  // =====================================================================
  // FR-58: xử lý khiếu nại
  // =====================================================================
  app.get('/admin/complaints', async (req) => {
    await requireAdmin(req, db);
    const { status } = z.object({ status: z.string().optional() }).parse(req.query);
    const rows = await many(db, `SELECT k.*, s.code AS submission_code, s.estimated_grams, s.measured_grams, s.deviation_pct, s.reconcile_result, s.status AS submission_status,
        h.status AS hold_status, h.customer_points AS hold_points, coalesce(c.external_customer_id, d.external_driver_id) AS filer_ext
      FROM reloop.complaint k JOIN reloop.battery_submission s USING (submission_id) LEFT JOIN reloop.reward_hold h ON h.submission_id = s.submission_id
      LEFT JOIN reloop.customer c ON k.filed_by_role = 'customer' AND c.customer_id = k.filed_by_id LEFT JOIN reloop.driver d ON k.filed_by_role = 'driver' AND d.driver_id = k.filed_by_id
      WHERE ($1::text IS NULL OR k.status = $1) ORDER BY k.status IN ('new','processing') DESC, k.created_at DESC LIMIT 100`, [status ?? null]);
    return { complaints: rows.map((k) => ({ id: k.complaint_id, code: k.code, submissionId: k.submission_id, submissionCode: k.submission_code, filedByRole: k.filed_by_role, filerExternalId: k.filer_ext,
      reason: k.reason, reasonLabel: COMPLAINT_REASON[k.reason], description: k.description, status: k.status, statusLabel: COMPLAINT_STATUS[k.status],
      estimatedGrams: k.estimated_grams, measuredGrams: k.measured_grams, deviationPct: k.deviation_pct, reconcile: k.reconcile_result, submissionStatus: k.submission_status,
      hold: k.hold_status ? { status: k.hold_status, points: k.hold_points } : null, pointsAdjust: k.points_adjust, resolutionNote: k.resolution_note, createdAt: k.created_at, resolvedAt: k.resolved_at })) };
  });

  app.post('/admin/complaints/:id/resolve', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const b = z.object({ decision: z.enum(['accept', 'reject']), pointsAdjust: z.number().int().min(-100000).max(100000).default(0), note: z.string().min(2).max(500) }).parse(req.body);
    const r = await withTx(db, async (tx) => {
      const k = await one(tx, `SELECT k.*, s.customer_id, s.code AS submission_code, c.external_customer_id, d.external_driver_id FROM reloop.complaint k
        JOIN reloop.battery_submission s USING (submission_id) JOIN reloop.customer c ON c.customer_id = s.customer_id LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE k.complaint_id = $1 FOR UPDATE OF k`, [id]);
      if (!k) throw notFound('Không có khiếu nại');
      if (!['new', 'processing'].includes(k.status)) throw conflict('complaint_resolved', 'Khiếu nại đã được xử lý');
      let credited = 0;
      if (b.decision === 'accept') {
        const h = await one(tx, `SELECT status FROM reloop.reward_hold WHERE submission_id = $1`, [k.submission_id]);
        if (h?.status === 'held') credited += (await releaseHold(tx, k.submission_id, admin.admin_id, `Chấp nhận khiếu nại ${k.code}`)).points;
        if (b.pointsAdjust) credited += await adjustPoints(tx, k.customer_id, b.pointsAdjust, `complaint:${k.complaint_id}`, k.submission_id, `Điều chỉnh theo ${k.code}`);
      }
      await tx.query(`UPDATE reloop.complaint SET status = $2, points_adjust = $3, resolution_note = $4, resolved_by = $5, resolved_at = now() WHERE complaint_id = $1`,
        [id, b.decision === 'accept' ? 'accepted' : 'rejected', b.decision === 'accept' ? credited : null, b.note, admin.admin_id]);
      await audit(tx, `admin:${admin.admin_id}`, `complaint.${b.decision}ed`, 'battery_submission', k.submission_id, { submissionId: k.submission_id, complaint: k.code, credited }, admin.admin_id);
      return { k, credited };
    });
    const to = r.k.filed_by_role === 'customer' ? r.k.external_customer_id : r.k.external_driver_id;
    await notify(to, b.decision === 'accept' ? `Khiếu nại ${r.k.code} được chấp nhận` : `Khiếu nại ${r.k.code} bị bác bỏ`,
      b.decision === 'accept' ? (r.credited ? `Đã cộng ${r.credited} điểm cho lượt ${r.k.submission_code}.` : b.note) : b.note, { submissionId: r.k.submission_id });
    return { id, code: r.k.code, status: b.decision === 'accept' ? 'accepted' : 'rejected', credited: r.credited };
  });

  // =====================================================================
  // FR-47, NFR-15: chi thưởng
  // =====================================================================
  app.get('/admin/payouts', async (req) => {
    await requireAdmin(req, db);
    const rows = await many(db, 'SELECT * FROM reloop.payout_batch ORDER BY created_at DESC LIMIT 50');
    const next = await one(db, `SELECT coalesce(sum(amount),0)::int AS total, count(DISTINCT driver_id)::int AS drivers FROM reloop.reward_entry WHERE payout_id IS NULL`);
    const held = await one(db, `SELECT coalesce(sum(driver_reward),0)::int AS total, count(*)::int AS n FROM reloop.reward_hold WHERE status = 'held'`);
    return { pending: { totalAmount: next.total, driverCount: next.drivers }, held: { totalAmount: held.total, count: held.n }, payouts: rows.map(payoutDto) };
  });
  app.post('/admin/payouts', async (req, reply) => { const a = await requireAdmin(req, db); reply.code(201); return createPayoutBatch(db, a.admin_id); });
  app.post('/admin/payouts/:id/send', async (req) => { const a = await requireAdmin(req, db); return sendPayout(db, veo, a.admin_id, z.object({ id: z.uuid() }).parse(req.params).id); });
  app.post('/admin/payouts/:id/reconcile', async (req) => { const a = await requireAdmin(req, db); return reconcilePayout(db, veo, a.admin_id, z.object({ id: z.uuid() }).parse(req.params).id); });

  // =====================================================================
  // FR-60: nhật ký thao tác (chỉ đọc)
  // =====================================================================
  const auditQuery = z.object({ actor: z.string().optional(), action: z.string().optional(), q: z.string().optional(),
    from: z.iso.datetime().optional(), to: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(1000).default(100), offset: z.coerce.number().int().min(0).default(0) });
  async function auditRows(p: z.infer<typeof auditQuery>) {
    return many(db, `SELECT created_at AS at, actor, action, target_table AS "targetTable", target_id AS "targetId", detail FROM reloop.audit_log
      WHERE ($1::text IS NULL OR actor LIKE $1 || '%') AND ($2::text IS NULL OR action LIKE $2 || '%')
        AND ($3::text IS NULL OR target_id ILIKE '%' || $3 || '%' OR detail::text ILIKE '%' || $3 || '%')
        AND ($4::timestamptz IS NULL OR created_at >= $4) AND ($5::timestamptz IS NULL OR created_at <= $5)
      ORDER BY created_at DESC LIMIT $6 OFFSET $7`, [p.actor ?? null, p.action ?? null, p.q ?? null, p.from ?? null, p.to ?? null, p.limit, p.offset]);
  }
  app.get('/admin/audit', async (req) => { await requireAdmin(req, db); return { entries: await auditRows(auditQuery.parse(req.query)) }; });
  app.get('/admin/audit.csv', async (req, reply) => {
    const a = await requireAdmin(req, db);
    const rows = await auditRows({ ...auditQuery.parse(req.query), limit: 1000 });
    await audit(db, `admin:${a.admin_id}`, 'audit.exported', 'audit_log', 'csv', { rows: rows.length }, a.admin_id);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    reply.type('text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="nhat-ky-reloop.csv"');
    return '\uFEFF' + ['thoi_gian,doi_tuong,thao_tac,bang,ma,chi_tiet', ...rows.map((r) => [new Date(r.at).toISOString(), r.actor, r.action, r.targetTable, r.targetId, JSON.stringify(r.detail)].map(esc).join(','))].join('\n');
  });

  // =====================================================================
  // NFR-04: tỷ lệ sẵn sàng theo dịch vụ
  // =====================================================================
  app.get('/admin/health', async (req) => {
    await requireAdmin(req, db);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }).parse(req.query);
    const rows = await many(db, `SELECT service, count(*)::int AS checks, count(*) FILTER (WHERE ok)::int AS ok, min(checked_at) AS first, max(checked_at) AS last,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY ms)::int AS p95 FROM reloop.health_check WHERE checked_at >= now() - make_interval(days => $1) GROUP BY service ORDER BY service`, [days]);
    return { days, target: 99.5, services: rows.map((r) => {
      // Số lần kiểm tra theo lịch = số phút từ lần đầu tới nay; phút thiếu kiểm tra tính là không đạt
      const expected = Math.max(r.checks, Math.round((Date.now() - new Date(r.first).getTime()) / 60_000) + 1);
      return { service: r.service, checks: r.checks, expected, ok: r.ok, availability: Math.round(r.ok / expected * 10000) / 100, p95Ms: r.p95, lastCheck: r.last };
    }) };
  });

  // =====================================================================
  // FR-61: yêu cầu xóa dữ liệu
  // =====================================================================
  app.get('/admin/data-requests', async (req) => {
    await requireAdmin(req, db);
    return { requests: await many(db, `SELECT r.request_id AS id, r.status, r.created_at AS "createdAt", r.processed_at AS "processedAt", c.external_customer_id AS "externalCustomerId"
      FROM reloop.data_deletion_request r JOIN reloop.customer c USING (customer_id) ORDER BY r.created_at DESC`) };
  });

  app.post('/admin/data-requests/:id/process', async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    await withTx(db, async (tx) => {
      const r = await one(tx, `SELECT * FROM reloop.data_deletion_request WHERE request_id = $1 FOR UPDATE`, [id]);
      if (!r || r.status !== 'pending') throw conflict('not_pending', 'Yêu cầu đã xử lý');
      // Ẩn danh: bỏ liên kết với tài khoản TTAP, xóa vị trí quét của các lượt gửi. Giữ số liệu bàn giao đã ẩn danh để đối soát.
      await tx.query(`UPDATE reloop.customer SET external_customer_id = 'deleted:' || customer_id, customer_name = NULL WHERE customer_id = $1`, [r.customer_id]);
      await tx.query(`UPDATE reloop.scan_event SET lat = NULL, lng = NULL WHERE submission_id IN (SELECT submission_id FROM reloop.battery_submission WHERE customer_id = $1)`, [r.customer_id]);
      await tx.query(`UPDATE reloop.data_deletion_request SET status = 'done', processed_at = now() WHERE request_id = $1`, [id]);
      await audit(tx, `admin:${admin.admin_id}`, 'customer.data_deleted', 'customer', r.customer_id, {}, admin.admin_id);
    });
    return { id, status: 'done' };
  });

  // =====================================================================
  // NFR-05: sau khi khôi phục, đối soát rồi mới mở lại cộng điểm / chi thưởng
  // =====================================================================
  app.post('/admin/maintenance/reconcile', async (req) => {
    const admin = await requireAdmin(req, db);
    const issues = await many(db, `
      SELECT 'closed_without_ledger' AS issue, s.code FROM reloop.battery_submission s
        WHERE s.status IN ('completed') AND NOT EXISTS (SELECT 1 FROM reloop.point_entry p WHERE p.ref_key = 'earn:' || s.submission_id)
      UNION ALL SELECT 'closed_without_document', s.code FROM reloop.battery_submission s
        WHERE s.closed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reloop.handover_doc d WHERE d.submission_id = s.submission_id)
      UNION ALL SELECT 'tag_still_active', s.code FROM reloop.battery_submission s JOIN reloop.qr_tag t ON t.submission_id = s.submission_id
        WHERE s.closed_at IS NOT NULL AND t.status <> 'used'
      UNION ALL SELECT 'payout_unknown', p.code FROM reloop.payout_batch p WHERE p.status IN ('sent','unknown')`);
    if (issues.length) return { ok: false, issues, message: 'Còn sai lệch, chưa mở lại cộng điểm và chi thưởng' };
    const frozen = await many(db, `SELECT submission_id FROM reloop.reward_hold WHERE status = 'held' AND reason LIKE 'Hệ thống đang đối soát%'`);
    await db.query(`UPDATE reloop.config SET value = 'false' WHERE key = 'ledger_frozen'`);
    for (const f of frozen) await withTx(db, (tx) => releaseHold(tx, f.submission_id, admin.admin_id, 'Đối soát sau khôi phục xong'));
    await audit(db, `admin:${admin.admin_id}`, 'maintenance.reconciled', 'config', 'ledger_frozen', { released: frozen.length }, admin.admin_id);
    return { ok: true, released: frozen.length, message: 'Đối soát xong, đã mở lại cộng điểm và chi thưởng' };
  });

  // FR-56 (một phần), NFR-19: khóa quyền ReLoop của khách
  app.post('/admin/customers/:customerId/lock', async (req) => {
    const admin = await requireAdmin(req, db);
    const { customerId } = z.object({ customerId: z.uuid() }).parse(req.params);
    const { locked } = z.object({ locked: z.boolean() }).parse(req.body);
    await db.query('UPDATE reloop.customer SET status = $2 WHERE customer_id = $1', [customerId, locked ? 'locked' : 'active']);
    await audit(db, `admin:${admin.admin_id}`, locked ? 'customer.locked' : 'customer.unlocked', 'customer', customerId, {}, admin.admin_id);
    return { customerId, status: locked ? 'locked' : 'active' };
  });
}
