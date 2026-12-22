import type { FastifyRequest } from 'fastify';
import { many, one, type Db, type Queryable } from '../db.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { verifyReloop } from '../lib/tokens.js';

// ---------- Cấu hình (NFR-25: đổi trong CSDL, không cần sửa mã) ----------
export type ReloopConfig = {
  terms_version: string;
  max_batteries_per_submission: number;   // FR-08
  max_vehicle_grams: number;              // FR-25
  tag_hold_hours: number;                 // FR-32
  quiz_pass_score: number;                // FR-15
  cert_valid_days: number;
  blocked_hazards: string[];              // FR-07
  bin_scan_radius_m: number;              // FR-33
  weigh_match_pct: number;                // FR-36: lệch ≤ ngưỡng này → Khớp
  weigh_review_pct: number;               // FR-36: lệch ≤ ngưỡng này → Chờ xem xét, lớn hơn → Không khớp
  bin_near_full_pct: number;              // FR-49
  max_submissions_per_month: number;      // FR-46
  max_points_per_month: number;           // FR-46
  bin_ack_timeout_s: number;              // NFR-14
  ledger_frozen: boolean;                 // NFR-05: dừng cộng điểm/chi thưởng tới khi đối soát xong
  fraud_rules: {
    weight_mismatch: { days: number; minCount: number; deviationPct: number };
    repeated_pair: { days: number; minCount: number };
    burst_submissions: { hours: number; minCount: number };
  };
};

export async function getConfig(q: Queryable): Promise<ReloopConfig> {
  const rows = await many<{ key: string; value: unknown }>(q, 'SELECT key, value FROM reloop.config');
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as ReloopConfig;
}

export async function configVersion(q: Queryable): Promise<number> {
  const r = await one<{ v: number }>(q, 'SELECT coalesce(max(version), 0)::int AS v FROM reloop.config_version');
  return r!.v;
}

export async function activeRule(q: Queryable) {
  const r = await one<{ rule_id: string; points_per_gram: number; reward_per_gram: number }>(
    q,
    `SELECT rule_id, points_per_gram, reward_per_gram FROM reloop.point_rule
     WHERE current_date BETWEEN effective_from AND effective_to ORDER BY effective_from DESC LIMIT 1`
  );
  return r ?? { rule_id: 'NONE', points_per_gram: 0, reward_per_gram: 0 };
}

// ---------- Nhãn trạng thái bằng chữ (NFR-21) ----------
export const STATUS_LABEL: Record<string, string> = {
  draft: 'Đã lưu, chưa gắn chuyến',
  held: 'Chờ ghép',
  waiting_driver: 'Chờ tài xế nhận',
  picked_up: 'Tài xế đã nhận pin',
  dropping: 'Đang bỏ vào thùng',
  cancelled: 'Đã hủy',
  rejected: 'Tài xế từ chối nhận',
  deposited: 'Đã bỏ vào thùng, chờ số cân',
  completed: 'Hoàn tất, đã cộng điểm',
  on_hold: 'Tạm giữ, chờ xem xét',
  not_credited: 'Không được cộng điểm'
};

export const RECONCILE_LABEL: Record<string, string> = {
  match: 'Khớp',
  review: 'Chờ xem xét',
  mismatch: 'Không khớp'
};

export const HAZARD_LABEL: Record<string, string> = {
  swollen: 'Pin phồng',
  leaking: 'Pin rò rỉ',
  lead_acid: 'Ắc quy',
  ev_battery: 'Pin xe điện'
};

// ---------- Nhật ký (FR-60, NFR-24). Không ghi mật khẩu, mã truy cập, tọa độ, nội dung ảnh (NFR-18) ----------
const SECRET_KEYS = /^(lat|lng|latitude|longitude|password|token|code|otp|secret|photo|photoBase64|authorization)$/i;
export function sanitize(detail: unknown): unknown {
  if (Array.isArray(detail)) return detail.map(sanitize);
  if (detail && typeof detail === 'object' && !(detail instanceof Date)) {
    return Object.fromEntries(Object.entries(detail as Record<string, unknown>)
      .filter(([k]) => !SECRET_KEYS.test(k))
      .map(([k, v]) => [k, sanitize(v)]));
  }
  return detail;
}

export async function audit(q: Queryable, actor: string, action: string, table: string, id: string, detail: Record<string, unknown> = {}, adminId?: string) {
  await q.query(
    'INSERT INTO reloop.audit_log (admin_id, actor, action, target_table, target_id, detail) VALUES ($1,$2,$3,$4,$5,$6)',
    [adminId ?? null, actor, action, table, id, JSON.stringify(sanitize(detail))]
  );
}

// ---------- Xác thực theo vai trò + chặn tài khoản bị khóa (NFR-16, NFR-19) ----------
type CustomerRow = { customer_id: string; status: string; terms_accepted_at: Date | null; terms_version: string | null; external_customer_id: string };

export async function requireCustomer(req: FastifyRequest, db: Queryable, opts: { allowDisabled?: boolean } = {}) {
  const c = await verifyReloop(req);
  if (c.role !== 'customer') throw forbidden();
  const row = await one<CustomerRow>(db,
    'SELECT customer_id, status, terms_accepted_at, terms_version, external_customer_id FROM reloop.customer WHERE customer_id = $1', [c.sub]);
  if (!row) throw unauthorized();
  if (row.status === 'locked') throw forbidden('Quyền dùng ReLoop của tài khoản đang bị tạm khóa');
  if (row.status === 'disabled' && !opts.allowDisabled) throw forbidden('Bạn đã tắt tính năng ReLoop. Bật lại trong Quyền riêng tư để tiếp tục.');
  return row;
}

export async function requireConsent(row: { terms_accepted_at: Date | null }) {
  if (!row.terms_accepted_at) throw forbidden('Bạn cần đồng ý điều khoản ReLoop trước khi gửi pin');
}

export async function requireDriver(req: FastifyRequest, db: Queryable) {
  const c = await verifyReloop(req);
  if (c.role !== 'driver') throw forbidden();
  let row = await one<{ driver_id: string; status: string; external_driver_id: string; locked_until: Date | null }>(
    db, 'SELECT driver_id, status, external_driver_id, locked_until FROM reloop.driver WHERE driver_id = $1', [c.sub]);
  if (!row) throw unauthorized();
  if (row.status === 'locked' && row.locked_until && new Date(row.locked_until) <= new Date()) {
    // Hết thời hạn khóa: tự mở lại
    await db.query(`UPDATE reloop.driver SET status = 'active', locked_until = NULL WHERE driver_id = $1`, [row.driver_id]);
    row = { ...row, status: 'active', locked_until: null };
  }
  if (row.status !== 'active') throw forbidden('Quyền dùng ReLoop của tài khoản đang bị tạm khóa');
  return row;
}

/** Phiên web quản trị. Tài khoản đơn vị thu gom (role collector) chỉ vào được các API ghi rõ { collector: true }. */
export async function requireAdmin(req: FastifyRequest, db: Queryable, opts: { collector?: boolean | 'only' } = {}) {
  const c = await verifyReloop(req);
  if (c.role !== 'admin' || !c.sid) throw forbidden();
  // NFR-19: phiên đã đăng xuất hoặc hết hạn bị từ chối ngay ở yêu cầu kế tiếp
  const row = await one<{ admin_id: string; role: string; status: string; email: string; admin_name: string; session_id: string; collector_id: string | null }>(db, `
    SELECT a.admin_id, a.role, a.status, a.email, a.admin_name, s.session_id, a.collector_id
    FROM reloop.admin_session s JOIN reloop.admin a USING (admin_id)
    WHERE s.session_id = $1 AND s.admin_id = $2 AND s.revoked_at IS NULL AND s.expires_at > now()`, [c.sid, c.sub]);
  if (!row || row.status !== 'active') throw unauthorized('Phiên đăng nhập đã hết hoặc đã đăng xuất. Hãy đăng nhập lại.');
  if (row.role === 'collector' && !opts.collector) throw forbidden('Tài khoản đơn vị thu gom chỉ dùng trang Lệnh thu gom');
  if (opts.collector === 'only' && row.role !== 'collector') throw forbidden('Trang này dành cho đơn vị thu gom');
  return row;
}

// ---------- Định dạng lượt gửi trả cho client ----------
export async function loadSubmission(q: Queryable, where: string, params: unknown[]) {
  const s = await one(q, `
    SELECT s.*, t.external_trip_id, tag.qr_code, b.name AS bin_name, d.code AS doc_code,
      h.status AS hold_status, h.customer_points AS hold_points, h.reason AS hold_reason,
      (SELECT scanned_at FROM reloop.scan_event e WHERE e.submission_id = s.submission_id AND e.result = 'accepted' LIMIT 1) AS picked_up_at,
      (SELECT coalesce(sum(p.delta),0)::int FROM reloop.point_entry p WHERE p.submission_id = s.submission_id AND p.kind IN ('earn','adjust')) AS points_credited,
      (SELECT c.code FROM reloop.bin_command c WHERE c.submission_id = s.submission_id AND c.status IN ('sent','opened') ORDER BY c.sent_at DESC LIMIT 1) AS pending_command
    FROM reloop.battery_submission s
    LEFT JOIN reloop.trip t ON t.trip_id = s.trip_id
    LEFT JOIN reloop.qr_tag tag ON tag.submission_id = s.submission_id
    LEFT JOIN reloop.bin b ON b.bin_id = s.bin_id
    LEFT JOIN reloop.handover_doc d ON d.submission_id = s.submission_id
    LEFT JOIN reloop.reward_hold h ON h.submission_id = s.submission_id
    WHERE ${where}`, params);
  if (!s) return null;
  const items = await many(q, `
    SELECT d.battery_type_id, b.type_name, d.quantity, b.unit_weight, b.bin_group
    FROM reloop.submission_detail d JOIN reloop.battery_type b USING (battery_type_id)
    WHERE d.submission_id = $1 ORDER BY b.unit_weight DESC`, [s.submission_id]);
  return toSubmissionDto(s, items);
}

export function toSubmissionDto(s: any, items: any[]) {
  return {
    id: s.submission_id,
    code: s.code,
    status: s.status,
    statusLabel: STATUS_LABEL[s.status] ?? s.status,
    items: items.map((i) => ({ batteryTypeId: i.battery_type_id, typeName: i.type_name, quantity: i.quantity })),
    totalCount: items.reduce((a, i) => a + i.quantity, 0),
    estimatedGrams: s.estimated_grams,
    estimatedPoints: s.estimated_points,
    safetyConfirmed: s.safety_confirmed,
    version: s.version,
    externalTripId: s.external_trip_id ?? null,
    qrCode: s.qr_code ?? null,
    pickedUpAt: s.picked_up_at ?? null,
    rejectReason: s.reject_reason ?? null,
    canEdit: s.status === 'draft' || s.status === 'held' || s.status === 'waiting_driver',
    // Chờ ghép: tài xế chuyến trước không nhận pin, lượt gửi tự gắn vào lần đặt xe sau
    held: s.status === 'held' ? { at: s.held_at, reason: s.held_reason, tripId: s.held_trip_id, times: s.held_count } : null,
    // GĐ3–4
    measuredGrams: s.measured_grams ?? null,
    reconcileResult: s.reconcile_result ?? null,
    reconcileLabel: s.reconcile_result ? RECONCILE_LABEL[s.reconcile_result] : null,
    deviationPct: s.deviation_pct ?? null,
    binId: s.bin_id ?? null,
    binName: s.bin_name ?? null,
    depositedAt: s.deposited_at ?? null,
    closedAt: s.closed_at ?? null,
    docCode: s.doc_code ?? null,
    pointsCredited: s.points_credited ?? 0,
    hold: s.hold_status ? { status: s.hold_status, points: s.hold_points, reason: s.hold_reason } : null,
    selfDrop: !!s.self_drop,
    pendingCommand: s.pending_command ?? null,
    createdAt: s.created_at,
    updatedAt: s.updated_at
  };
}

/** Kỳ tính theo giờ Việt Nam: đầu ngày / tuần (thứ Hai) / tháng. */
export function periodStartSql(period: 'day' | 'week' | 'month') {
  return `date_trunc('${period}', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
}
