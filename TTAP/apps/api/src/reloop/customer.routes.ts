import { displayLabel, displaySponsor } from '../lib/displayBrand.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { many, one, withTx, type Db } from '../db.js';
import { randomUUID } from 'node:crypto';
import { AppError, conflict, notFound, unprocessable } from '../lib/errors.js';
import { takeFault } from '../lib/faults.js';
import { signReloopToken, verifyLinkToken } from '../lib/tokens.js';
import { audit, configVersion, getConfig, loadSubmission, periodStartSql, requireConsent, requireCustomer, STATUS_LABEL } from './common.js';
import { pointsBalance } from './ledger.js';
import type { VeoCaller } from './payout.js';
import { complaintSchema, fileComplaint, listComplaints } from './complaints.js';
import { evaluateDeclaration, hazardsSchema, itemsSchema } from './declaration.js';
import { binDto, selfDropCancel, selfDropOpen, selfDropSchema, selfDropStatus } from './deposit.js';
import { distanceKm } from '../lib/geo.js';
import type { Notifier } from './notify.js';

const safetySchema = z.object({ tapedTerminals: z.boolean(), noSwellingOrLeak: z.boolean() });

const ACTION_LABEL: Record<string, string> = {
  'submission.created': 'Tạo khai báo',
  'submission.updated': 'Sửa khai báo',
  'submission.cancelled': 'Hủy lượt gửi',
  'submission.trip_linked': 'Gắn với chuyến, chờ tài xế nhận',
  'submission.driver_assigned': 'Đã có tài xế đủ điều kiện',
  'submission.no_driver': 'Chưa có tài xế nhận pin, đã lưu cho chuyến sau',
  'submission.held': 'Tài xế chuyến này không nhận pin, chuyển về Chờ ghép',
  'submission.keep_for_next_trip': 'Bạn chọn ghép ở chuyến xe kế tiếp',
  'submission.self_drop': 'Bạn chọn tự mang đến thùng',
  'submission.trip_cancelled': 'Chuyến bị hủy, khai báo được lưu lại',
  'submission.picked_up': 'Tài xế đã nhận pin',
  'submission.rejected': 'Tài xế từ chối nhận pin',
  'submission.declaration_confirmed': 'Tài xế đã đối chiếu, khai báo đúng',
  'deposit.open_requested': 'Tài xế đang thả túi vào thùng',
  'bin.compartment_opened': 'Thùng đã mở ngăn',
  'submission.weighed': 'Thùng đã cân túi pin',
  'points.earned': 'Đã cộng điểm Eco',
  'reward.held': 'Điểm đang tạm giữ chờ xem xét',
  'reward.released': 'Đã duyệt, điểm được cộng',
  'reward.cancelled': 'Không được cộng điểm sau xác minh',
  'complaint.filed': 'Bạn đã gửi khiếu nại',
  'complaint.accepted': 'Khiếu nại được chấp nhận',
  'complaint.rejected': 'Khiếu nại bị bác bỏ'
};

// FR-59: câu hỏi thường gặp
export const FAQ = [
  { q: 'Những loại pin nào được nhận?', a: 'Pin AA, AAA, pin cúc áo và pin sạc lithium nhỏ (điện thoại cũ, tai nghe). Không nhận ắc quy, pin xe điện, pin phồng hoặc rò rỉ.' },
  { q: 'Điểm Eco được cộng khi nào?', a: 'Sau khi tài xế thả túi vào thùng thu gom và thùng cân xong. Nếu số cân khớp khai báo, điểm vào ví ngay; lệch nhiều thì điểm được giữ lại để ReLoop xem xét.' },
  { q: 'Vì sao điểm của tôi đang bị tạm giữ?', a: 'Số cân lệch nhiều so với khai báo hoặc lượt gửi cần xác minh thêm. Bạn có thể gửi khiếu nại kèm ảnh trong chi tiết lượt gửi.' },
  { q: 'Tôi có phải trả thêm tiền cho tài xế không?', a: 'Không. Gửi pin miễn phí, tài xế được ReLoop thưởng theo khối lượng pin đã cân.' },
  { q: 'Tôi muốn xóa dữ liệu thì làm thế nào?', a: 'Vào Quyền riêng tư, tắt tính năng ReLoop rồi gửi yêu cầu xóa dữ liệu. Yêu cầu chỉ áp dụng cho dữ liệu do ReLoop quản lý.' }
];

export async function reloopCustomerRoutes(app: FastifyInstance, { db, notify, veo }: { db: Db; notify: Notifier; veo: VeoCaller }) {
  // ---------- FR-01: Liên kết tài khoản TTAP, không tạo tài khoản mới ----------
  app.post('/auth/link', async (req) => {
    const { linkToken } = z.object({ linkToken: z.string().min(10) }).parse(req.body);
    const link = await verifyLinkToken(linkToken, 'reloop');
    if (link.role === 'customer') {
      const row = await one<{ customer_id: string; terms_accepted_at: Date | null; status: string }>(db, `
        INSERT INTO reloop.customer (external_customer_id) VALUES ($1)
        ON CONFLICT (external_customer_id) DO UPDATE SET external_customer_id = EXCLUDED.external_customer_id
        RETURNING customer_id, terms_accepted_at, status`, [link.sub]);
      const token = await signReloopToken({ sub: row!.customer_id, role: 'customer', ext: link.sub });
      return { token, role: 'customer', termsAccepted: !!row!.terms_accepted_at, status: row!.status };
    }
    const row = await one<{ driver_id: string; status: string }>(db, `
      INSERT INTO reloop.driver (external_driver_id) VALUES ($1)
      ON CONFLICT (external_driver_id) DO UPDATE SET external_driver_id = EXCLUDED.external_driver_id
      RETURNING driver_id, status`, [link.sub]);
    const token = await signReloopToken({ sub: row!.driver_id, role: 'driver', ext: link.sub });
    return { token, role: 'driver', status: row!.status };
  });

  // ---------- FR-02: Điều khoản và chính sách dữ liệu ----------
  app.get('/terms', async () => {
    const cfg = await getConfig(db);
    return {
      version: cfg.terms_version,
      dataCollected: ['Mã tài khoản TTAP', 'Mã chuyến có gửi pin', 'Vị trí để tìm thùng, quét túi và xác nhận điểm thả pin'],
      dataNotCollected: ['Họ tên', 'Số điện thoại', 'Lịch sử chuyến không có gửi pin'],
      summary: 'ReLoop dùng dữ liệu trên để truy vết túi pin từ khách tới thùng thu gom và tính điểm. Bạn có thể tắt tính năng và yêu cầu xóa dữ liệu bất cứ lúc nào.'
    };
  });

  app.post('/me/consent', async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const { accepted } = z.object({ accepted: z.boolean() }).parse(req.body);
    if (!accepted) return { termsAccepted: !!me.terms_accepted_at };   // E1: giữ tính năng ở trạng thái tắt
    const cfg = await getConfig(db);
    await db.query(`UPDATE reloop.customer SET terms_accepted_at = now(), terms_version = $2, status = 'active', disabled_at = NULL WHERE customer_id = $1`, [me.customer_id, cfg.terms_version]);
    await audit(db, `customer:${me.customer_id}`, 'customer.consent', 'customer', me.customer_id, { version: cfg.terms_version });
    return { termsAccepted: true, version: cfg.terms_version };
  });

  // Sau khi bàn giao túi, lượt cũ vẫn được theo dõi nhưng không còn là khai báo đang sửa.
  const editableStatuses = ['draft', 'held', 'waiting_driver'];

  app.get('/me', async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const cfg = await getConfig(db);
    const open = await one(db, `SELECT submission_id FROM reloop.battery_submission
      WHERE customer_id = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1`, [me.customer_id, editableStatuses]);
    const stats = await one<{ count: number; grams: number; month: number }>(db, `SELECT count(*)::int AS count, coalesce(sum(measured_grams),0)::int AS grams,
      count(*) FILTER (WHERE created_at >= ${periodStartSql('month')})::int AS month
      FROM reloop.battery_submission WHERE customer_id = $1 AND status NOT IN ('cancelled','draft','held')`, [me.customer_id]);
    const bal = await pointsBalance(db, me.customer_id);
    return {
      customerId: me.customer_id,
      status: me.status,
      termsAccepted: !!me.terms_accepted_at,
      termsVersion: me.terms_version,
      pointsBalance: bal.balance,                 // FR-43: điểm khả dụng
      pointsHeld: bal.held,                       // FR-41: điểm đang tạm giữ
      submissionsCount: stats!.count,
      recycledGrams: stats!.grams,
      monthUsage: { submissions: stats!.month, maxSubmissions: cfg.max_submissions_per_month, points: bal.monthEarned, maxPoints: cfg.max_points_per_month },
      openSubmissionId: open?.submission_id ?? null
    };
  });

  // ---------- FR-43: lịch sử điểm ----------
  app.get('/points/history', async (req) => {
    const me = await requireCustomer(req, db);
    const rows = await many(db, `SELECT p.delta, p.kind, p.note, p.created_at AS at, s.code AS "submissionCode"
      FROM reloop.point_entry p LEFT JOIN reloop.battery_submission s USING (submission_id) WHERE p.customer_id = $1 ORDER BY p.created_at DESC LIMIT 100`, [me.customer_id]);
    const held = await many(db, `SELECT s.code AS "submissionCode", h.customer_points AS points, h.reason, h.created_at AS at FROM reloop.reward_hold h
      JOIN reloop.battery_submission s USING (submission_id) WHERE s.customer_id = $1 AND h.status = 'held' ORDER BY h.created_at DESC`, [me.customer_id]);
    return { entries: rows.map(r => r.kind === 'redeem' ? { ...r, note: displayLabel(r.note) } : r), heldItems: held, ...(await pointsBalance(db, me.customer_id)) };
  });

  // ---------- FR-44: kho voucher và đổi điểm ----------
  app.get('/vouchers', async (req) => {
    const me = await requireCustomer(req, db);
    const bal = await pointsBalance(db, me.customer_id);
    const rows = await many(db, `SELECT * FROM reloop.voucher WHERE status = 'open' AND valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date ORDER BY kind DESC, points_cost`);
    return {
      balance: bal.balance,
      vouchers: rows.map((v) => ({
        id: v.voucher_id, name: displayLabel(v.name), sponsor: displaySponsor(v.voucher_id, v.sponsor), kind: v.kind, pointsCost: v.points_cost, validTo: v.valid_to,
        quantityLeft: v.quantity_left,
        conditions: v.kind === 'ride_discount' ? [
          v.vehicle_scope === 'bike' ? 'TTAP Bike' : v.vehicle_scope === 'car' ? 'TTAP Car' : 'Mọi loại xe',
          v.discount_pct ? `Giảm ${v.discount_pct}%, tối đa ${v.value_vnd.toLocaleString('vi-VN')}đ` : `Giảm ${v.value_vnd.toLocaleString('vi-VN')}đ`,
          displayLabel(v.conditions)
        ].filter(Boolean).join(' · ') : displayLabel(v.conditions),
        canRedeem: bal.balance >= v.points_cost && (v.quantity_left === null || v.quantity_left > 0),
        reason: v.quantity_left === 0 ? 'Đã hết' : bal.balance < v.points_cost ? 'Thiếu điểm' : null
      }))
    };
  });

  /**
   * NFR-12: khóa hàng khách và hàng voucher trong cùng giao dịch. Hai khách đổi voucher cuối cùng
   * lúc cùng lúc: chỉ một người được cấp mã và bị trừ điểm. Cấp mã thất bại → hoàn tác, số dư và kho giữ nguyên.
   */
  app.post('/vouchers/:id/redeem', async (req, reply) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const out = await withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM reloop.customer WHERE customer_id = $1 FOR UPDATE', [me.customer_id]);
      const v = await one(tx, `SELECT *, valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS in_date, to_char(valid_to, 'YYYY-MM-DD') AS valid_to_s FROM reloop.voucher WHERE voucher_id = $1 FOR UPDATE`, [id]);
      if (!v || v.status !== 'open' || !v.in_date) throw notFound('Voucher không còn mở');
      if (v.quantity_left !== null && v.quantity_left <= 0) throw conflict('sold_out', 'Voucher vừa hết. Bạn không bị trừ điểm, số dư giữ nguyên.');
      const bal = await pointsBalance(tx, me.customer_id);
      if (bal.balance < v.points_cost) throw unprocessable('insufficient_points', `Bạn cần ${v.points_cost} điểm, hiện có ${bal.balance} điểm`);
      const rid = randomUUID();
      let code: string;
      if (v.kind === 'ride_discount') {
        // TTAP cấp mã giảm chuyến và tự áp cho khách. Lỗi ở đây làm hoàn tác toàn bộ giao dịch.
        if (!Number.isInteger(v.value_vnd) || v.value_vnd <= 0)
          throw unprocessable('invalid_discount', 'Voucher chưa có mức giảm hợp lệ. Điểm của bạn được giữ nguyên.');
        if (takeFault('promoIssueFail')) throw new AppError(502, 'promo_issue_failed', 'TTAP chưa cấp được mã. Điểm và kho voucher giữ nguyên, hãy thử lại sau.');
        const r = await veo('POST', '/partner/v1/promo-codes', { requestId: rid, externalUserId: me.external_customer_id, title: displayLabel(v.name), voucherId: v.voucher_id, validTo: v.valid_to_s,
          valueVnd: v.value_vnd, discountPct: v.discount_pct, vehicleScope: v.vehicle_scope });
        if (r.status < 200 || r.status >= 300 || !r.body?.code) throw new AppError(502, 'promo_issue_failed', 'TTAP chưa cấp được mã. Điểm và kho voucher giữ nguyên, hãy thử lại sau.');
        code = r.body.code;
      } else {
        code = `RL-${rid.slice(0, 4).toUpperCase()}-${rid.slice(9, 13).toUpperCase()}`;
      }
      await tx.query(`INSERT INTO reloop.voucher_redemption (redemption_id, voucher_id, customer_id, code, points) VALUES ($1,$2,$3,$4,$5)`, [rid, v.voucher_id, me.customer_id, code, v.points_cost]);
      await tx.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key, note) VALUES ($1,$2,'redeem',$3,$4)`, [me.customer_id, -v.points_cost, `redeem:${rid}`, v.name]);
      if (v.quantity_left !== null) await tx.query('UPDATE reloop.voucher SET quantity_left = quantity_left - 1 WHERE voucher_id = $1', [v.voucher_id]);
      await audit(tx, `customer:${me.customer_id}`, 'voucher.redeemed', 'voucher', v.voucher_id, { redemptionId: rid, points: v.points_cost });
      return { redemptionId: rid, code, voucher: displayLabel(v.name), kind: v.kind, points: v.points_cost, balance: bal.balance - v.points_cost,
        message: v.kind === 'ride_discount' ? 'Mã đã có trong TTAP. Khi đặt xe, ứng dụng tự chọn mã phù hợp giảm nhiều nhất. Bạn có thể đổi hoặc bỏ mã.' : 'Đưa mã này cho đơn vị tài trợ khi sử dụng.' };
    });
    reply.code(201);
    return out;
  });

  app.get('/my-vouchers', async (req) => {
    const me = await requireCustomer(req, db);
    const vouchers = await many(db, `SELECT r.code, r.points, r.created_at AS "redeemedAt", r.used_at AS "usedAt", v.name, v.kind, v.valid_to AS "validTo"
      FROM reloop.voucher_redemption r JOIN reloop.voucher v USING (voucher_id) WHERE r.customer_id = $1 ORDER BY r.created_at DESC`, [me.customer_id]);
    return { vouchers: vouchers.map(v => ({ ...v, name: displayLabel(v.name) })) };
  });

  // ---------- FR-57: khiếu nại gắn với một lượt gửi ----------
  app.post('/complaints', async (req, reply) => {
    const me = await requireCustomer(req, db);
    const body = complaintSchema.parse(req.body);
    const s = await one(db, 'SELECT submission_id, code, status FROM reloop.battery_submission WHERE submission_id = $1 AND customer_id = $2', [body.submissionId, me.customer_id]);
    if (!s) throw notFound('Không tìm thấy lượt gửi của bạn');
    const c = await fileComplaint(db, 'customer', me.customer_id, s, body);
    reply.code(201);
    return c;
  });

  app.get('/complaints', async (req) => {
    const me = await requireCustomer(req, db);
    return { complaints: await listComplaints(db, me.customer_id) };
  });

  // ---------- FR-38: chứng từ bàn giao của lượt gửi ----------
  app.get('/submissions/:id/document', async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const d = await one(db, `SELECT d.code, d.payload, d.created_at FROM reloop.handover_doc d JOIN reloop.battery_submission s USING (submission_id)
      WHERE d.submission_id = $1 AND s.customer_id = $2`, [id, me.customer_id]);
    if (!d) throw notFound('Lượt gửi chưa có chứng từ');
    return { code: d.code, createdAt: d.created_at, ...d.payload };
  });

  // ---------- FR-59 ----------
  app.get('/faq', async () => ({ faq: FAQ }));

  // ---------- FR-61, NFR-18: tắt tính năng và yêu cầu xóa dữ liệu ----------
  app.get('/me/privacy', async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const open = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE customer_id = $1 AND status IN ('waiting_driver','picked_up','deposited','on_hold')`, [me.customer_id]);
    const reqd = await one(db, `SELECT status, created_at FROM reloop.data_deletion_request WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1`, [me.customer_id]);
    return { status: me.status, openSubmissions: open!.n, deletionRequest: reqd ? { status: reqd.status, createdAt: reqd.created_at } : null };
  });

  app.post('/me/disable', async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const open = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE customer_id = $1 AND status IN ('waiting_driver','picked_up','deposited','on_hold')`, [me.customer_id]);
    if (open!.n) throw conflict('open_submissions', `Bạn còn ${open!.n} lượt gửi đang xử lý. Hãy chờ hoàn tất trước khi tắt tính năng.`);
    await db.query(`UPDATE reloop.battery_submission SET status = 'cancelled', updated_at = now() WHERE customer_id = $1 AND status IN ('draft','held')`, [me.customer_id]);
    await db.query(`UPDATE reloop.customer SET status = 'disabled', disabled_at = now(), terms_accepted_at = NULL WHERE customer_id = $1`, [me.customer_id]);
    await audit(db, `customer:${me.customer_id}`, 'customer.disabled', 'customer', me.customer_id);
    return { status: 'disabled', message: 'Đã tắt ReLoop. Ứng dụng sẽ không xin vị trí cho ReLoop nữa.' };
  });

  app.post('/me/data-deletion', async (req, reply) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    if (me.status !== 'disabled') throw conflict('disable_first', 'Hãy tắt tính năng ReLoop trước khi yêu cầu xóa dữ liệu');
    const r = await one(db, `INSERT INTO reloop.data_deletion_request (customer_id) VALUES ($1) RETURNING request_id, created_at`, [me.customer_id]);
    await audit(db, `customer:${me.customer_id}`, 'customer.deletion_requested', 'customer', me.customer_id, { requestId: r.request_id });
    reply.code(201);
    return { requestId: r.request_id, status: 'pending', message: 'Đã gửi yêu cầu. ReLoop xử lý trong 30 ngày, chỉ với dữ liệu do ReLoop quản lý.' };
  });

  // ---------- FR-03, 06: Danh mục loại pin ----------
  app.get('/battery-types', async () => {
    const cfg = await getConfig(db);
    const types = await many(db, 'SELECT battery_type_id AS id, type_name AS name, unit_weight AS "unitWeight" FROM reloop.battery_type WHERE accepted ORDER BY unit_weight DESC');
    return {
      types,
      maxPerSubmission: cfg.max_batteries_per_submission,
      hazards: [
        { id: 'swollen', label: 'Pin phồng' }, { id: 'leaking', label: 'Pin rò rỉ' },
        { id: 'lead_acid', label: 'Ắc quy' }, { id: 'ev_battery', label: 'Pin xe điện' }
      ],
      preparation: ['Dán băng keo cả hai cực của pin', 'Không gửi pin phồng hoặc rò rỉ', 'Gom pin vào một túi nhỏ để đưa tài xế']
    };
  });

  // ---------- FR-07, 08, 10: Ước tính và kiểm tra trước khi tạo ----------
  app.post('/estimate', async (req) => {
    await requireCustomer(req, db);
    const body = z.object({ items: itemsSchema, hazards: hazardsSchema }).parse(req.body);
    const ev = await evaluateDeclaration(db, body.items, body.hazards);
    return { totalCount: ev.totalCount, estimatedGrams: ev.estimatedGrams, estimatedPoints: ev.estimatedPoints, maxPerSubmission: ev.maxPerSubmission, blocked: ev.blocked };
  });

  // ---------- FR-09, 11: Tạo lượt gửi ----------
  app.post('/submissions', async (req, reply) => {
    const me = await requireCustomer(req, db);
    await requireConsent(me);
    const body = z.object({ items: itemsSchema, hazards: hazardsSchema, safety: safetySchema }).parse(req.body);
    if (!body.safety.tapedTerminals || !body.safety.noSwellingOrLeak) {
      throw unprocessable('safety_not_confirmed', 'Bạn cần xác nhận đã dán băng keo hai cực và pin không phồng, không rò rỉ');
    }
    const id = await withTx(db, async (tx) => {
      const ev = await evaluateDeclaration(tx, body.items, body.hazards);
      if (ev.blocked) throw unprocessable(ev.blocked.code, ev.blocked.message);
      // Cả hai lần nhấn có thể cùng thấy danh sách rỗng. Khóa tài khoản trước khi kiểm tra.
      await tx.query('SELECT customer_id FROM reloop.customer WHERE customer_id = $1 FOR UPDATE', [me.customer_id]);
      const open = await one(tx, `SELECT submission_id, code FROM reloop.battery_submission
        WHERE customer_id = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [me.customer_id, editableStatuses]);
      if (open) throw conflict('open_submission_exists', `Bạn đã có khai báo ${open.code} chưa bàn giao. Hãy tiếp tục khai báo này.`, { submissionId: open.submission_id });
      // FR-46: giới hạn số lượt gửi mỗi tháng
      const cfg = await getConfig(tx);
      const month = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM reloop.battery_submission
        WHERE customer_id = $1 AND status NOT IN ('cancelled') AND created_at >= ${periodStartSql('month')}`, [me.customer_id]);
      if (month!.n >= cfg.max_submissions_per_month) throw unprocessable('monthly_limit', `Mỗi tháng gửi tối đa ${cfg.max_submissions_per_month} lượt. Hẹn bạn tháng sau nhé.`);
      const ver = await configVersion(tx);
      const s = await one(tx, `
        INSERT INTO reloop.battery_submission (code, customer_id, status, safety_confirmed, safety_confirmed_at, estimated_grams, estimated_points, config_version)
        VALUES ('S-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'MMDD') || '-' || reloop.code_suffix(nextval('reloop.submission_code_seq')),
                $1, 'draft', true, now(), $2, $3, $4)
        RETURNING submission_id, code`, [me.customer_id, ev.estimatedGrams, ev.estimatedPoints, ver]);
      for (const it of ev.items) {
        await tx.query('INSERT INTO reloop.submission_detail VALUES ($1,$2,$3)', [s.submission_id, it.batteryTypeId, it.quantity]);
      }
      await audit(tx, `customer:${me.customer_id}`, 'submission.created', 'battery_submission', s.submission_id, { totalCount: ev.totalCount, grams: ev.estimatedGrams });
      return s.submission_id as string;
    });
    reply.code(201);
    return loadSubmission(db, 's.submission_id = $1', [id]);
  });

  app.get('/submissions', async (req) => {
    const me = await requireCustomer(req, db);
    const ids = await many<{ submission_id: string }>(db, 'SELECT submission_id FROM reloop.battery_submission WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50', [me.customer_id]);
    return { submissions: await Promise.all(ids.map((r) => loadSubmission(db, 's.submission_id = $1', [r.submission_id]))) };
  });

  // Chỉ chủ sở hữu được xem (NFR-16)
  app.get('/submissions/:id', async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const s = await loadSubmission(db, 's.submission_id = $1 AND s.customer_id = $2', [id, me.customer_id]);
    if (!s) throw notFound('Không tìm thấy lượt gửi');
    const events = await many(db, `SELECT action, created_at FROM reloop.audit_log
      WHERE target_table = 'battery_submission' AND target_id = $1 ORDER BY created_at`, [id]);
    return { ...s, events: events.map((e) => ({ action: e.action, label: ACTION_LABEL[e.action] ?? e.action, at: e.created_at })) };
  });

  // ---------- FR-12: Sửa trước khi tài xế quét túi ----------
  app.patch('/submissions/:id', async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = z.object({ items: itemsSchema, hazards: hazardsSchema, safety: safetySchema, version: z.number().int() }).parse(req.body);
    if (!body.safety.tapedTerminals || !body.safety.noSwellingOrLeak) {
      throw unprocessable('safety_not_confirmed', 'Bạn cần xác nhận lại hai mục an toàn');
    }
    const driverExt = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, d.external_driver_id FROM reloop.battery_submission s
        LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE s.submission_id = $1 AND s.customer_id = $2 FOR UPDATE OF s`, [id, me.customer_id]);
      if (!s) throw notFound('Không tìm thấy lượt gửi');
      if (!['draft', 'held', 'waiting_driver'].includes(s.status)) throw conflict('submission_locked', 'Tài xế đã quét túi, không sửa được khai báo nữa');
      if (s.version !== body.version) throw conflict('version_conflict', 'Khai báo vừa thay đổi ở nơi khác, hãy tải lại', { version: s.version });
      const ev = await evaluateDeclaration(tx, body.items, body.hazards);
      if (ev.blocked) throw unprocessable(ev.blocked.code, ev.blocked.message);
      await tx.query('DELETE FROM reloop.submission_detail WHERE submission_id = $1', [id]);
      for (const it of ev.items) await tx.query('INSERT INTO reloop.submission_detail VALUES ($1,$2,$3)', [id, it.batteryTypeId, it.quantity]);
      await tx.query(`UPDATE reloop.battery_submission SET estimated_grams = $2, estimated_points = $3, version = version + 1, updated_at = now(), safety_confirmed_at = now()
        WHERE submission_id = $1`, [id, ev.estimatedGrams, ev.estimatedPoints]);
      await audit(tx, `customer:${me.customer_id}`, 'submission.updated', 'battery_submission', id, { totalCount: ev.totalCount, grams: ev.estimatedGrams });
      return s.status === 'waiting_driver' ? (s.external_driver_id as string | null) : null;
    });
    if (driverExt) await notify(driverExt, 'Khách vừa sửa khai báo pin', 'Mở đơn để xem số viên mới trước khi nhận túi.', { submissionId: id });
    return loadSubmission(db, 's.submission_id = $1', [id]);
  });

  // ---------- Chờ ghép: khách chọn cách xử lý lượt gửi tài xế không nhận ----------
  // next_trip: giữ "Chờ ghép", tự gắn vào lần đặt xe sau. self_drop: tự mang đến thùng → về "Đã lưu", không tự gắn chuyến;
  // tới thùng thì quét mã thùng (POST /submissions/:id/self-drop) để thùng mở ngăn, cân và cộng điểm như gửi qua tài xế.
  app.post('/submissions/:id/hold-choice', async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { choice } = z.object({ choice: z.enum(['next_trip', 'self_drop']) }).parse(req.body);
    await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT status FROM reloop.battery_submission WHERE submission_id = $1 AND customer_id = $2 FOR UPDATE`, [id, me.customer_id]);
      if (!s) throw notFound('Không tìm thấy lượt gửi');
      if (!['draft', 'held'].includes(s.status)) throw conflict('submission_locked', `Lượt gửi đang ở trạng thái "${STATUS_LABEL[s.status]}"`);
      const next = choice === 'next_trip' ? 'held' : 'draft';
      await tx.query(`UPDATE reloop.battery_submission SET status = $2, held_at = CASE WHEN $2 = 'held' THEN coalesce(held_at, now()) ELSE held_at END,
        version = version + 1, updated_at = now() WHERE submission_id = $1`, [id, next]);
      await audit(tx, `customer:${me.customer_id}`, choice === 'next_trip' ? 'submission.keep_for_next_trip' : 'submission.self_drop', 'battery_submission', id);
    });
    return loadSubmission(db, 's.submission_id = $1', [id]);
  });

  // Thùng ReLoop gần khách nhất (cho lựa chọn "Tự mang đến thùng gần nhất")
  app.get('/bins/nearby', async (req) => {
    await requireCustomer(req, db);
    const at = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).parse(req.query);
    const rows = await many(db, `SELECT b.*, (b.open_from IS NULL OR (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::time BETWEEN b.open_from AND b.open_to) AS open_now
      FROM reloop.bin b WHERE b.status = 'active' AND NOT b.hidden`);
    return {
      bins: rows.map((b) => ({ ...binDto(b), openNow: b.open_now, distanceM: Math.round(distanceKm(at, b) * 1000) }))
        .sort((a, b) => a.distanceM - b.distanceM).slice(0, 3)
    };
  });

  // ---------- Khách tự mang pin đến thùng: quét mã thùng → mở ngăn → cân → cộng điểm ----------
  app.post('/submissions/:id/self-drop', async (req, reply) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const r = await selfDropOpen(db, me.customer_id, id, selfDropSchema.parse(req.body));
    reply.code(201);
    return r;
  });
  app.get('/self-drop/:code', async (req) => {
    const me = await requireCustomer(req, db);
    const { code } = z.object({ code: z.string().min(3).max(20) }).parse(req.params);
    return selfDropStatus(db, me.customer_id, code);
  });
  app.post('/self-drop/:code/cancel', async (req) => {
    const me = await requireCustomer(req, db);
    const { code } = z.object({ code: z.string().min(3).max(20) }).parse(req.params);
    return selfDropCancel(db, me.customer_id, code);
  });

  // ---------- FR-12: Hủy trước khi tài xế quét túi ----------
  app.post('/submissions/:id/cancel', async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const driverExt = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, d.external_driver_id FROM reloop.battery_submission s
        LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE s.submission_id = $1 AND s.customer_id = $2 FOR UPDATE OF s`, [id, me.customer_id]);
      if (!s) throw notFound('Không tìm thấy lượt gửi');
      if (!['draft', 'held', 'waiting_driver'].includes(s.status)) throw conflict('submission_locked', `Không hủy được: lượt gửi đang ở trạng thái "${STATUS_LABEL[s.status]}"`);
      await tx.query(`UPDATE reloop.battery_submission SET status = 'cancelled', version = version + 1, updated_at = now() WHERE submission_id = $1`, [id]);
      await audit(tx, `customer:${me.customer_id}`, 'submission.cancelled', 'battery_submission', id);
      return s.status === 'waiting_driver' ? (s.external_driver_id as string | null) : null;
    });
    if (driverExt) await notify(driverExt, 'Khách đã hủy gửi pin', 'Chuyến vẫn tiếp tục, anh không cần nhận túi pin.', { submissionId: id });
    return loadSubmission(db, 's.submission_id = $1', [id]);
  });
}
