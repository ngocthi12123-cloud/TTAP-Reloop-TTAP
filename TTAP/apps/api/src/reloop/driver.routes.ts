import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { driverAreas } from '../lib/driverAreas.js';
import { many, one, withTx, type Db } from '../db.js';
import { conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { audit, getConfig, loadSubmission, periodStartSql, requireDriver } from './common.js';
import { saveEncrypted } from '../lib/crypto.js';
import { bagSchema, carrying, closeSession, commandStatus, openSession, openSessionSchema, requestOpen, suggestBins } from './deposit.js';
import { driverEarnings } from './ledger.js';
import { complaintSchema, fileComplaint, listComplaints } from './complaints.js';
import { driverEligibility } from './eligibility.js';
import { holdById } from './hold.js';
import { getBagRequest, issuePoints, listBagRequests } from './bags.js';
import { processScan, scanSchema } from './scan.js';
import type { Notifier } from './notify.js';
import { gradeQuiz, QUIZ } from './quiz.js';

// FR-29, NFR-22: hướng dẫn khẩn cấp, app tải sẵn để xem khi mất mạng.
export const INCIDENT_GUIDES = {
  hot: { title: 'Túi pin nóng bất thường', steps: ['Dừng xe nơi thoáng, tắt máy.', 'Đặt túi xuống đất, cách người và xe ít nhất 3 m.', 'Không mở túi, không đổ nước vào túi.', 'Chờ túi nguội và báo quản lý trước khi chạy tiếp.'] },
  leak: { title: 'Pin rò rỉ chất lỏng', steps: ['Không chạm tay trần vào chất lỏng.', 'Để túi nơi thoáng, xa đồ ăn và hành lý khách.', 'Rửa tay bằng nước sạch nếu đã chạm phải.', 'Không thả túi vào thùng, chờ quản lý hướng dẫn.'] },
  fire: { title: 'Túi pin bốc khói hoặc cháy', steps: ['Tránh xa ngay, đưa mọi người ra xa.', 'Gọi 114.', 'Không dùng nước để dập pin lithium.', 'Chỉ báo cáo trong app khi đã an toàn.'] }
};

// FR-26 và màn R2 "Báo cáo sai khai báo"
const REJECT_REASONS = {
  wrong_count: 'Sai số viên so với khai báo',
  wrong_type: 'Sai loại pin',
  unsafe: 'Pin phồng, rò rỉ hoặc chưa dán băng keo',
  hazardous: 'Có ắc quy hoặc pin xe điện',
  no_battery: 'Khách không mang pin',
  // giữ mã cũ để tương thích
  swollen_or_leaking: 'Pin phồng hoặc rò rỉ',
  mismatch: 'Sai loại hoặc số viên so với khai báo',
  not_taped: 'Pin chưa dán băng keo'
} as const;
const SUSPICIOUS = new Set(['wrong_count', 'wrong_type', 'hazardous', 'mismatch']);

// Lý do phía tài xế: lượt gửi không bị từ chối mà về "Chờ ghép" cho chuyến sau
const RELEASE_REASONS = { no_bag: 'Tài xế đã hết túi thu gom', bag_full: 'Túi thu gom của tài xế đã đầy' } as const;

const TAG_REPORT_REASON: Record<string, string> = {
  blurred: 'Tem mờ, rách hoặc bẩn', camera: 'Camera không đọc được dù tem còn rõ', detached: 'Tem bong khỏi túi', manual_invalid: 'Mã nhập tay báo không hợp lệ'
};

export async function reloopDriverRoutes(app: FastifyInstance, { db, notify }: { db: Db; notify: Notifier }) {
  // ---------- FR-14: Đăng ký tham gia ----------
  app.post('/driver/enrollment', async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = z.object({ vehicleType: z.enum(['bike', 'car']), areas: driverAreas }).parse(req.body);
    const existing = await one(db, 'SELECT status FROM reloop.driver_program WHERE driver_id = $1', [me.driver_id]);
    if (existing && ['active', 'pending_review', 'paused'].includes(existing.status)) {
      throw conflict('already_enrolled', 'Anh/chị đã đăng ký chương trình');
    }
    await db.query(`INSERT INTO reloop.driver_program (driver_id, vehicle_type, areas, status) VALUES ($1,$2,$3,'enrolled')
      ON CONFLICT (driver_id) DO UPDATE SET vehicle_type = EXCLUDED.vehicle_type, areas = EXCLUDED.areas, status = 'enrolled',
        quiz_score = NULL, quiz_passed_at = NULL, updated_at = now()`, [me.driver_id, body.vehicleType, body.areas]);
    await audit(db, `driver:${me.driver_id}`, 'driver.enrolled', 'driver_program', me.driver_id, body);
    reply.code(201);
    return { status: 'enrolled', next: 'safety_quiz' };
  });

  // Giữ mã khu vực cũ của tài khoản hiện có. Tên tự nhập không tạo vùng phục vụ mới.
  app.get('/driver/areas', async (req) => {
    const me = await requireDriver(req, db);
    const [options, program] = await Promise.all([
      many(db, 'SELECT area_id AS id, name, active FROM reloop.service_area ORDER BY name'),
      one<{ areas: string[] }>(db, 'SELECT areas FROM reloop.driver_program WHERE driver_id = $1', [me.driver_id])
    ]);
    const names = new Map(options.map(a => [a.id, a.name]));
    const selected = (program?.areas ?? []).map(a => names.get(a) ?? a);
    return { areas: options.filter(a => a.active).map(({ id, name }) => ({ id, name })), selected };
  });

  app.patch('/driver/areas', async (req) => {
    const me = await requireDriver(req, db);
    const { areas } = z.object({ areas: driverAreas }).strict().parse(req.body);
    return withTx(db, async tx => {
      const saved = await one(tx, `UPDATE reloop.driver_program SET areas = $2::text[], updated_at = now()
        WHERE driver_id = $1 AND status <> 'left' RETURNING areas`, [me.driver_id, areas]);
      if (!saved) throw conflict('not_enrolled', 'Hãy đăng ký tham gia ReLoop trước.');
      await audit(tx, `driver:${me.driver_id}`, 'driver.areas_updated', 'driver_program', me.driver_id, { areas });
      return saved;
    });
  });

  app.get('/driver/safety-quiz', async (req) => {
    await requireDriver(req, db);
    return { questions: QUIZ.map((x, i) => ({ index: i, question: x.q, options: x.options })) };
  });

  // ---------- FR-15: Nộp bài kiểm tra → luôn chuyển quản trị ReLoop. Đủ điểm thì được duyệt, dưới mức thì bị từ chối và làm lại ----------
  app.post('/driver/safety-quiz', async (req) => {
    const me = await requireDriver(req, db);
    const { answers } = z.object({ answers: z.array(z.number().int().min(0).max(5)).length(QUIZ.length) }).parse(req.body);
    const p = await one(db, 'SELECT status FROM reloop.driver_program WHERE driver_id = $1', [me.driver_id]);
    if (!p) throw unprocessable('not_enrolled', 'Hãy đăng ký tham gia trước');
    if (p.status !== 'enrolled') throw conflict('quiz_not_needed', 'Hồ sơ không ở bước làm bài kiểm tra');
    const cfg = await getConfig(db);
    const { score, total } = gradeQuiz(answers);
    const passed = score >= cfg.quiz_pass_score;
    await db.query(`UPDATE reloop.driver_program SET quiz_score = $2, quiz_total = $3, quiz_answers = $4, quiz_submitted_at = now(),
        quiz_passed_at = CASE WHEN $5 THEN now() END, status = 'pending_review', review_note = NULL, reviewed_at = NULL, reviewed_by = NULL, updated_at = now()
      WHERE driver_id = $1`, [me.driver_id, score, total, answers, passed]);
    await audit(db, `driver:${me.driver_id}`, 'driver.quiz_submitted', 'driver_program', me.driver_id, { score, total, passed });
    return {
      score, total, passScore: cfg.quiz_pass_score, passed, status: 'pending_review',
      message: passed
        ? `Đúng ${score}/${total} câu, đạt yêu cầu. Hồ sơ đã gửi ReLoop duyệt.`
        : `Đúng ${score}/${total} câu, chưa đạt (cần ${cfg.quiz_pass_score}/${total}). Hồ sơ vẫn gửi ReLoop; nếu bị từ chối, anh/chị đọc lại hướng dẫn an toàn rồi làm lại bài.`
    };
  });

  // Bị từ chối → làm lại bài kiểm tra (giữ loại xe và khu vực đã đăng ký)
  app.post('/driver/safety-quiz/retake', async (req) => {
    const me = await requireDriver(req, db);
    const r = await db.query(`UPDATE reloop.driver_program SET status = 'enrolled', updated_at = now() WHERE driver_id = $1 AND status = 'rejected'`, [me.driver_id]);
    if (!r.rowCount) throw conflict('not_rejected', 'Chỉ làm lại khi hồ sơ bị từ chối');
    await audit(db, `driver:${me.driver_id}`, 'driver.quiz_retake', 'driver_program', me.driver_id, {});
    return { status: 'enrolled' };
  });

  // ---------- FR-20, 22: Trạng thái và điều kiện nhận pin ----------
  app.get('/driver/eligibility', async (req) => {
    const me = await requireDriver(req, db);
    return driverEligibility(db, me.driver_id);
  });

  app.patch('/driver/availability', async (req) => {
    const me = await requireDriver(req, db);
    const body = z.object({ acceptingPins: z.boolean().optional(), program: z.enum(['pause', 'resume', 'leave']).optional() }).parse(req.body);
    const p = await one(db, 'SELECT status FROM reloop.driver_program WHERE driver_id = $1', [me.driver_id]);
    if (!p || !['active', 'paused'].includes(p.status)) throw forbidden('Anh/chị chưa được kích hoạt quyền nhận pin');
    if (body.program === 'leave' || body.program === 'pause') {
      const carrying = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE assigned_driver_id = $1 AND status IN ('waiting_driver','picked_up')`, [me.driver_id]);
      if (carrying!.n > 0) throw conflict('carrying_batteries', 'Anh/chị còn lượt gửi đang nhận hoặc đang chở. Hãy thả pin vào thùng trước.');
    }
    const status = body.program === 'leave' ? 'left' : body.program === 'pause' ? 'paused' : body.program === 'resume' ? 'active' : p.status;
    const accepting = status !== 'active' ? false : body.acceptingPins ?? undefined;
    await db.query(`UPDATE reloop.driver_program SET status = $2, accepting_pins = coalesce($3, accepting_pins), updated_at = now() WHERE driver_id = $1`,
      [me.driver_id, status, accepting ?? null]);
    await audit(db, `driver:${me.driver_id}`, 'driver.availability', 'driver_program', me.driver_id, { status, acceptingPins: accepting });
    return driverEligibility(db, me.driver_id);
  });

  // ---------- FR-18, 19: Túi tem QR ----------
  app.get('/driver/tags', async (req) => {
    const me = await requireDriver(req, db);
    const tags = await many(db, `SELECT t.qr_code AS "qrCode", t.status, t.received_at AS "receivedAt", t.activated_at AS "activatedAt",
        t.disabled_reason AS "disabledReason", b.code AS "batchCode", s.code AS "submissionCode"
      FROM reloop.qr_tag t LEFT JOIN reloop.tag_batch b ON b.batch_id = t.batch_id
      LEFT JOIN reloop.battery_submission s ON s.submission_id = t.submission_id
      WHERE t.driver_id = $1 ORDER BY t.qr_code`, [me.driver_id]);
    return { tags, emptyCount: tags.filter((t) => t.status === 'empty').length };
  });

  app.post('/driver/tags/activate', async (req) => {
    const me = await requireDriver(req, db);
    const { qrCode } = z.object({ qrCode: z.string().min(3) }).parse(req.body);
    const tag = await one(db, 'SELECT * FROM reloop.qr_tag WHERE qr_code = $1', [qrCode]);
    if (!tag) throw notFound('Mã túi không tồn tại');
    if (tag.driver_id !== me.driver_id) throw forbidden('Túi này thuộc lô cấp cho tài xế khác');
    if (tag.status === 'disabled') throw conflict('tag_disabled', 'Túi đã bị vô hiệu');
    if (tag.status === 'issued') {
      await db.query(`UPDATE reloop.qr_tag SET status = 'empty', activated_at = now() WHERE qr_tag_id = $1`, [tag.qr_tag_id]);
      await audit(db, `driver:${me.driver_id}`, 'tag.activated', 'qr_tag', qrCode);
      // Quét túi đầu tiên của lô vừa cấp → yêu cầu cấp túi coi như đã nhận
      if (tag.batch_id) await db.query(`UPDATE reloop.bag_request SET status = 'collected', collected_at = now() WHERE batch_id = $1 AND status = 'ready'`, [tag.batch_id]);
    }
    return { qrCode, status: tag.status === 'issued' ? 'empty' : tag.status };
  });

  // ---------- Yêu cầu cấp túi tem: chọn số túi và điểm lấy → quản trị duyệt, cấp lô → đến lấy và kích hoạt ----------
  app.get('/driver/issue-points', async (req) => {
    await requireDriver(req, db);
    const q = z.object({ lat: z.coerce.number().optional(), lng: z.coerce.number().optional() }).parse(req.query);
    return { points: await issuePoints(db, q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : undefined) };
  });

  app.get('/driver/bag-requests', async (req) => {
    const me = await requireDriver(req, db);
    const all = await listBagRequests(db, 'r.driver_id = $1', [me.driver_id], 20);
    return { open: all.find((r) => ['pending', 'ready'].includes(r.status)) ?? null, history: all };
  });

  app.post('/driver/bag-requests', async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = z.object({ quantity: z.number().int().min(1).max(20), pointId: z.string(), note: z.string().max(200).optional() }).parse(req.body);
    const p = await one(db, 'SELECT status FROM reloop.driver_program WHERE driver_id = $1', [me.driver_id]);
    if (!p || !['active', 'paused'].includes(p.status)) throw forbidden('Chỉ tài xế đã được duyệt tham gia ReLoop mới yêu cầu cấp túi');
    if (!(await one(db, 'SELECT 1 FROM reloop.issue_point WHERE point_id = $1 AND active', [body.pointId]))) throw notFound('Điểm cấp túi không tồn tại');
    const open = await one(db, `SELECT code FROM reloop.bag_request WHERE driver_id = $1 AND status IN ('pending','ready')`, [me.driver_id]);
    if (open) throw conflict('open_request_exists', `Anh/chị đang có yêu cầu ${open.code} chưa xong`);
    const r = await one(db, `INSERT INTO reloop.bag_request (code, driver_id, quantity, point_id, note)
      VALUES ('YC-' || reloop.code_suffix(nextval('reloop.bag_request_seq')), $1, $2, $3, $4) RETURNING request_id`,
      [me.driver_id, body.quantity, body.pointId, body.note?.trim() || null]);
    await audit(db, `driver:${me.driver_id}`, 'bag_request.created', 'bag_request', r.request_id, { quantity: body.quantity, pointId: body.pointId });
    reply.code(201);
    return getBagRequest(db, r.request_id);
  });

  app.post('/driver/bag-requests/:id/cancel', async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.bag_request SET status = 'cancelled' WHERE request_id = $1 AND driver_id = $2 AND status = 'pending'`, [id, me.driver_id]);
    if (!r.rowCount) throw conflict('cannot_cancel', 'Chỉ hủy được khi yêu cầu còn chờ duyệt');
    await audit(db, `driver:${me.driver_id}`, 'bag_request.cancelled', 'bag_request', id);
    return getBagRequest(db, id);
  });

  app.post('/driver/tags/:qrCode/report', async (req) => {
    const me = await requireDriver(req, db);
    const { qrCode } = z.object({ qrCode: z.string() }).parse(req.params);
    const body = z.object({
      kind: z.enum(['lost', 'damaged', 'unreadable']),
      reason: z.enum(['blurred', 'camera', 'detached', 'manual_invalid']).optional(),
      photoBase64: z.string().max(3_000_000).optional()
    }).parse(req.body);
    const tag = await one(db, 'SELECT * FROM reloop.qr_tag WHERE qr_code = $1', [qrCode]);
    if (!tag || tag.driver_id !== me.driver_id) throw notFound('Không tìm thấy túi của anh/chị');
    if (!['issued', 'empty'].includes(tag.status)) throw conflict('tag_in_use', 'Túi đang chứa pin hoặc đã khóa. Nếu túi gặp vấn đề, hãy dùng Báo sự cố.');
    if (body.kind === 'unreadable') {
      // Figma D4b: tem tạm khóa, quản trị viên xem ảnh rồi mở khóa hoặc vô hiệu
      if (!body.photoBase64) throw unprocessable('photo_required', 'Hãy chụp ảnh tem trước khi gửi báo lỗi');
      const file = await saveEncrypted('tags', `${qrCode}-${Date.now()}`, Buffer.from(body.photoBase64, 'base64'));
      await db.query(`UPDATE reloop.qr_tag SET status = 'reported', status_before_report = status, reported_reason = $2, reported_photo = $3, reported_at = now() WHERE qr_tag_id = $1`,
        [tag.qr_tag_id, TAG_REPORT_REASON[body.reason ?? 'blurred'], file]);
      await audit(db, `driver:${me.driver_id}`, 'tag.unreadable_reported', 'qr_tag', qrCode, { reason: body.reason ?? 'blurred' });
      return { qrCode, status: 'reported', message: `Đã báo lỗi ${qrCode}. Tem tạm khóa, hãy dùng túi trống khác.` };
    }
    await db.query(`UPDATE reloop.qr_tag SET status = 'disabled', disabled_reason = $2 WHERE qr_tag_id = $1`, [tag.qr_tag_id, body.kind]);
    await audit(db, `driver:${me.driver_id}`, 'tag.reported', 'qr_tag', qrCode, { kind: body.kind });
    return { qrCode, status: 'disabled', message: 'Đã vô hiệu mã túi. Quản lý sẽ cấp túi khác.' };
  });

  // ---------- Lượt gửi được phân công cho tài xế (để app lưu sẵn khi mất mạng) ----------
  app.get('/driver/submissions', async (req) => {
    const me = await requireDriver(req, db);
    const ids = await many<{ submission_id: string }>(db, `SELECT submission_id FROM reloop.battery_submission
      WHERE assigned_driver_id = $1 AND status IN ('waiting_driver','picked_up') ORDER BY updated_at DESC`, [me.driver_id]);
    const cfg = await getConfig(db);
    const subs = await Promise.all(ids.map((r) => loadSubmission(db, 's.submission_id = $1', [r.submission_id])));
    return { submissions: subs, tagHoldHours: cfg.tag_hold_hours };
  });

  app.get('/driver/submissions/:id', async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const s = await one(db, 'SELECT assigned_driver_id FROM reloop.battery_submission WHERE submission_id = $1', [id]);
    if (!s || s.assigned_driver_id !== me.driver_id) throw notFound('Lượt gửi không được phân công cho anh/chị');
    return loadSubmission(db, 's.submission_id = $1', [id]);
  });

  // ---------- FR-24, 25: Quét túi nhận pin ----------
  app.post('/driver/scans', async (req) => {
    const me = await requireDriver(req, db);
    const input = scanSchema.parse(req.body);
    const r = await processScan(db, me.driver_id, input);
    if (r.result === 'accepted' && r.firstTime && r.customerExternalId) {
      // FR-27: chỉ báo khách sau khi lượt quét đã được xác nhận và lưu xong
      await notify(r.customerExternalId, 'Tài xế đã nhận pin', `Túi ${r.qrCode} đã gắn với lượt gửi của bạn. Điểm Eco được cộng sau khi thùng cân.`, { submissionId: r.submissionId });
    }
    const { customerExternalId, firstTime, ...out } = r;
    return out;
  });

  // ---------- FR-28, NFR-06: Đồng bộ các lượt quét lưu khi mất mạng ----------
  app.post('/driver/scans/sync', async (req) => {
    const me = await requireDriver(req, db);
    const { scans } = z.object({ scans: z.array(scanSchema).min(1).max(50) }).parse(req.body);
    const results = [];
    for (const s of scans) {
      const r = await processScan(db, me.driver_id, { ...s, offline: true });
      if (r.result === 'accepted' && r.firstTime && r.customerExternalId) {
        await notify(r.customerExternalId, 'Tài xế đã nhận pin', `Túi ${r.qrCode} đã gắn với lượt gửi của bạn.`, { submissionId: r.submissionId });
      }
      const { customerExternalId, firstTime, ...out } = r;
      results.push(out);
    }
    return { results };
  });

  // ---------- Figma R1: tài xế đối chiếu, xác nhận khai báo của khách đúng ----------
  app.post('/driver/submissions/:id/verify', async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { checks } = z.object({ checks: z.object({ type: z.literal(true), count: z.literal(true), taped: z.literal(true), safe: z.literal(true) }) }).parse(req.body);
    const s = await one(db, 'SELECT assigned_driver_id, status FROM reloop.battery_submission WHERE submission_id = $1', [id]);
    if (!s || s.assigned_driver_id !== me.driver_id) throw forbidden('Anh/chị không được phân công lượt gửi này');
    if (s.status !== 'waiting_driver') throw conflict('submission_not_waiting', 'Lượt gửi không còn ở bước chờ nhận');
    await db.query('UPDATE reloop.battery_submission SET declaration_checked_at = now() WHERE submission_id = $1', [id]);
    await audit(db, `driver:${me.driver_id}`, 'submission.declaration_confirmed', 'battery_submission', id, { submissionId: id, checks });
    return { ok: true, next: 'scan_bag' };
  });

  // ---------- FR-26 + Figma R2: báo cáo sai khai báo, không nhận pin ----------
  app.post('/driver/submissions/:id/reject', async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = z.object({
      reason: z.enum(Object.keys(REJECT_REASONS) as [keyof typeof REJECT_REASONS]),
      actual: z.array(z.object({ batteryTypeId: z.string(), quantity: z.number().int().min(0).max(999) })).max(10).optional(),
      note: z.string().max(500).optional(),
      photoBase64: z.string().max(3_000_000).optional()
    }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, c.external_customer_id FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id)
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [id]);
      if (!s) throw notFound('Không tìm thấy lượt gửi');
      if (s.assigned_driver_id !== me.driver_id) throw forbidden('Anh/chị không được phân công lượt gửi này');
      if (s.status !== 'waiting_driver') throw conflict('submission_not_waiting', 'Lượt gửi không còn ở bước chờ nhận');
      await tx.query(`UPDATE reloop.battery_submission SET status = 'rejected', reject_reason = $2, version = version + 1, updated_at = now() WHERE submission_id = $1`, [id, REJECT_REASONS[body.reason]]);
      const photo = body.photoBase64 ? await saveEncrypted('reports', id, Buffer.from(body.photoBase64, 'base64')) : null;
      await audit(tx, `driver:${me.driver_id}`, 'submission.rejected', 'battery_submission', id, { submissionId: id, reason: body.reason, actual: body.actual, note: body.note, photo: !!photo });
      // Khai báo sai nhiều lần → cảnh báo gian lận cho tài khoản khách (FR-55)
      if (SUSPICIOUS.has(body.reason)) {
        const n = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE customer_id = $1 AND status = 'rejected'
          AND reject_reason = ANY($2) AND updated_at >= now() - interval '30 days'`, [s.customer_id, [...SUSPICIOUS].map((k) => REJECT_REASONS[k as keyof typeof REJECT_REASONS])]);
        if (n!.n >= 2) {
          const ex = await one(tx, `SELECT alert_id FROM reloop.fraud_alert WHERE rule = 'false_declaration' AND subject_type = 'customer' AND subject_id = $1 AND status = 'open'`, [s.customer_id]);
          if (!ex) await tx.query(`INSERT INTO reloop.fraud_alert (code, rule, subject_type, subject_id, score, evidence, submission_ids)
            VALUES ('GL-' || reloop.code_suffix(nextval('reloop.fraud_code_seq')), 'false_declaration', 'customer', $1, $2, $3, $4)`,
            [s.customer_id, Math.min(100, 50 + n!.n * 10), JSON.stringify({ title: 'Khai báo sai nhiều lần', count: n!.n, days: 30 }), [id]]);
        }
      }
      return s.external_customer_id as string;
    });
    await notify(out, 'Tài xế không nhận pin', `Lý do: ${REJECT_REASONS[body.reason]}. Chuyến xe vẫn tiếp tục bình thường, bạn có thể khai báo lại cho chuyến sau.`, { submissionId: id });
    return loadSubmission(db, 's.submission_id = $1', [id]);
  });

  // ---------- Tài xế hết túi / túi đã đầy: không nhận pin chuyến này, lượt gửi về "Chờ ghép" ----------
  // Không phải lỗi khách nên không tính vào cảnh báo gian lận; tự tắt "Nhận pin trong ca này".
  app.post('/driver/submissions/:id/release', async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { reason } = z.object({ reason: z.enum(['no_bag', 'bag_full']) }).parse(req.body);
    const label = RELEASE_REASONS[reason];
    const held = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, t.external_trip_id FROM reloop.battery_submission s LEFT JOIN reloop.trip t ON t.trip_id = s.trip_id
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [id]);
      if (!s) throw notFound('Không tìm thấy lượt gửi');
      if (s.assigned_driver_id !== me.driver_id) throw forbidden('Anh/chị không được phân công lượt gửi này');
      if (s.status !== 'waiting_driver') throw conflict('submission_not_waiting', 'Lượt gửi không còn ở bước chờ nhận');
      const h = await holdById(tx, id, s.external_trip_id, label, `driver:${me.driver_id}`);
      await tx.query(`UPDATE reloop.driver_program SET accepting_pins = false, updated_at = now() WHERE driver_id = $1`, [me.driver_id]);
      await audit(tx, `driver:${me.driver_id}`, 'driver.shift_toggle', 'driver_program', me.driver_id, { acceptingPins: false, via: 'release_' + reason });
      return h;
    });
    await notify(held.customerExt, 'Tài xế không nhận pin chuyến này',
      `${label}. Lượt gửi ${held.code} đã quay về "Chờ ghép" và sẽ tự gắn vào lần đặt xe sau có tài xế ReLoop.`,
      { submissionId: id, kind: 'battery_held' });
    return { submission: await loadSubmission(db, 's.submission_id = $1', [id]), acceptingPins: false };
  });

  // ---------- FR-29: Sự cố pin ----------
  app.get('/driver/incident-guides', async () => ({ guides: INCIDENT_GUIDES }));

  app.post('/driver/incidents', async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = z.object({
      type: z.enum(['hot', 'leak', 'fire']),
      submissionId: z.uuid().optional(),
      lat: z.number().optional(), lng: z.number().optional(),
      photoBase64: z.string().max(3_000_000).optional(),     // ảnh lưu mã hóa (NFR-17)
      clientIncidentId: z.string().min(8).max(80).optional()  // gửi lại khi có mạng không tạo trùng (NFR-22)
    }).parse(req.body);
    if (body.clientIncidentId) {
      const ex = await one(db, 'SELECT incident_id, reported_at FROM reloop.battery_incident WHERE client_incident_id = $1 AND driver_id = $2', [body.clientIncidentId, me.driver_id]);
      if (ex) return { incidentId: ex.incident_id, reportedAt: ex.reported_at, guide: INCIDENT_GUIDES[body.type], duplicate: true };
    }
    if (body.submissionId) {
      const s = await one(db, 'SELECT assigned_driver_id FROM reloop.battery_submission WHERE submission_id = $1', [body.submissionId]);
      if (!s || s.assigned_driver_id !== me.driver_id) throw forbidden('Lượt gửi không thuộc anh/chị');
    }
    const row = await one(db, `INSERT INTO reloop.battery_incident (submission_id, driver_id, incident_type, lat, lng, client_incident_id)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING incident_id, reported_at`, [body.submissionId ?? null, me.driver_id, body.type, body.lat ?? null, body.lng ?? null, body.clientIncidentId ?? null]);
    if (body.photoBase64) {
      const file = await saveEncrypted('incidents', row.incident_id, Buffer.from(body.photoBase64, 'base64'));
      await db.query('UPDATE reloop.battery_incident SET photo_file = $2 WHERE incident_id = $1', [row.incident_id, file]);
    }
    await audit(db, `driver:${me.driver_id}`, 'incident.reported', 'battery_incident', row.incident_id, { type: body.type, submissionId: body.submissionId, hasPhoto: !!body.photoBase64 });
    reply.code(201);
    return { incidentId: row.incident_id, reportedAt: row.reported_at, guide: INCIDENT_GUIDES[body.type] };
  });

  // ---------- Figma R0: trang chủ miniapp tài xế ----------
  app.get('/driver/home', async (req) => {
    const me = await requireDriver(req, db);
    const [elig, carry, earn] = await Promise.all([driverEligibility(db, me.driver_id), carrying(db, me.driver_id), driverEarnings(db, me.driver_id, 'week')]);
    const waiting = await many(db, `SELECT submission_id AS id, code FROM reloop.battery_submission WHERE assigned_driver_id = $1 AND status = 'waiting_driver'`, [me.driver_id]);
    return { eligibility: elig, carrying: carry, weekReward: earn.total, heldReward: earn.held, waitingPickup: waiting };
  });

  // ---------- GĐ3: thả pin vào thùng ----------
  app.get('/driver/carrying', async (req) => carrying(db, (await requireDriver(req, db)).driver_id));                 // FR-30

  app.get('/driver/bins/suggest', async (req) => {                                                                        // FR-31
    const me = await requireDriver(req, db);
    const q = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180), destLat: z.coerce.number().min(-90).max(90).optional(), destLng: z.coerce.number().min(-180).max(180).optional() }).parse(req.query);
    return { bins: await suggestBins(db, me.driver_id, q, q.destLat != null && q.destLng != null ? { lat: q.destLat, lng: q.destLng } : undefined) };
  });

  app.post('/driver/deposit-sessions', async (req, reply) => {                                                            // FR-33
    const me = await requireDriver(req, db);
    const r = await openSession(db, me.driver_id, openSessionSchema.parse(req.body));
    reply.code(201);
    return r;
  });

  app.post('/driver/deposit-sessions/:id/bags', async (req) => {                                                          // FR-34
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return requestOpen(db, me.driver_id, id, bagSchema.parse(req.body));
  });

  app.post('/driver/deposit-sessions/:id/close', async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return closeSession(db, me.driver_id, id);
  });

  app.get('/driver/commands/:code', async (req) => {                                                                      // NFR-14, FR-36
    const me = await requireDriver(req, db);
    const { code } = z.object({ code: z.string() }).parse(req.params);
    return commandStatus(db, me.driver_id, code);
  });

  // ---------- FR-38: chứng từ bàn giao ----------
  app.get('/driver/documents', async (req) => {
    const me = await requireDriver(req, db);
    return { documents: await many(db, `SELECT d.code, d.created_at AS "createdAt", s.submission_id AS "submissionId", s.code AS "submissionCode", s.measured_grams AS "measuredGrams",
        s.reconcile_result AS reconcile FROM reloop.handover_doc d JOIN reloop.battery_submission s USING (submission_id)
      WHERE s.assigned_driver_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [me.driver_id]) };
  });

  app.get('/driver/documents/:code', async (req) => {
    const me = await requireDriver(req, db);
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const d = await one(db, `SELECT d.code, d.payload, d.created_at, d.submission_id FROM reloop.handover_doc d JOIN reloop.battery_submission s USING (submission_id)
      WHERE d.code = $1 AND s.assigned_driver_id = $2`, [code, me.driver_id]);
    if (!d) throw notFound('Không tìm thấy chứng từ');
    return { code: d.code, createdAt: d.created_at, submissionId: d.submission_id, ...d.payload };
  });

  // ---------- FR-43: thu nhập ReLoop theo ngày / tuần / tháng ----------
  app.get('/driver/earnings', async (req) => {
    const me = await requireDriver(req, db);
    const { period } = z.object({ period: z.enum(['day', 'week', 'month']).default('day') }).parse(req.query);
    const sum = await driverEarnings(db, me.driver_id, period);
    const recent = await many(db, `SELECT e.amount, e.kind, e.created_at AS at, s.code AS "submissionCode", s.measured_grams AS grams, s.reconcile_result AS reconcile,
        p.code AS "payoutCode", p.status AS "payoutStatus" FROM reloop.reward_entry e LEFT JOIN reloop.battery_submission s USING (submission_id)
        LEFT JOIN reloop.payout_batch p USING (payout_id) WHERE e.driver_id = $1 AND e.created_at >= ${periodStartSql(period)} ORDER BY e.created_at DESC LIMIT 50`, [me.driver_id]);
    const held = await many(db, `SELECT s.code AS "submissionCode", h.driver_reward AS amount, h.reason FROM reloop.reward_hold h JOIN reloop.battery_submission s USING (submission_id)
      WHERE s.assigned_driver_id = $1 AND h.status = 'held'`, [me.driver_id]);
    return { period, ...sum, recent, heldItems: held };
  });

  // ---------- FR-57: tài xế khiếu nại kết quả cân ----------
  app.post('/driver/complaints', async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = complaintSchema.parse(req.body);
    const s = await one(db, 'SELECT submission_id, code, status FROM reloop.battery_submission WHERE submission_id = $1 AND assigned_driver_id = $2', [body.submissionId, me.driver_id]);
    if (!s) throw notFound('Không tìm thấy lượt gửi của anh/chị');
    reply.code(201);
    return fileComplaint(db, 'driver', me.driver_id, s, body);
  });

  app.get('/driver/complaints', async (req) => ({ complaints: await listComplaints(db, (await requireDriver(req, db)).driver_id) }));
}
