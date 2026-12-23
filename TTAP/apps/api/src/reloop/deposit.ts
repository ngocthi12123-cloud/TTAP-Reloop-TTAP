import { NETWORK_BINS } from './bin-network.js';
import { config } from '../config.js';
import { z } from 'zod';
import { many, one, withTx, type Db, type Queryable } from '../db.js';
import { conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { distanceKm } from '../lib/geo.js';
import { audit, getConfig, RECONCILE_LABEL } from './common.js';
import { evaluateFraud } from './fraud.js';
import { autoOrderIfNearFull } from './collection.js';
import { creditOrHold } from './ledger.js';

/**
 * GĐ3 – Thả pin vào thùng (FR-30 – 38) và GĐ5 – mức đầy thùng (FR-49).
 * Thùng thông minh giao tiếp qua /bins/v1 (bin.routes.ts): lấy lệnh, xác nhận mở ngăn, gửi số cân.
 */

const OPEN_NOW = `(b.open_from IS NULL OR (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::time BETWEEN b.open_from AND b.open_to)`;

export function binDto(b: any) {
  const fillPct = Math.min(100, Math.round((b.fill_grams / b.capacity_grams) * 100));
  return {
    binId: b.bin_id, name: b.name, qrCode: b.qr_code, lat: b.lat, lng: b.lng,
    openHours: b.open_from ? `${String(b.open_from).slice(0, 5)}–${String(b.open_to).slice(0, 5)}` : '24/7',
    capacityGrams: b.capacity_grams, fillGrams: b.fill_grams, fillPct, hidden: b.hidden, status: b.status,
    lastCleanedAt: b.last_cleaned_at, lastSeenAt: b.last_seen_at ?? null
  };
}

// ---------- FR-30: túi đang chở ----------
export async function carrying(q: Queryable, driverId: string) {
  const cfg = await getConfig(q);
  const rows = await many(q, `
    SELECT s.submission_id, s.code, s.status, s.estimated_grams, t.qr_code,
      (SELECT scanned_at FROM reloop.scan_event e WHERE e.submission_id = s.submission_id AND e.result = 'accepted' LIMIT 1) AS picked_up_at,
      (SELECT c.code FROM reloop.bin_command c WHERE c.submission_id = s.submission_id AND c.status IN ('sent','opened') LIMIT 1) AS pending_command
    FROM reloop.battery_submission s JOIN reloop.qr_tag t ON t.submission_id = s.submission_id
    WHERE s.assigned_driver_id = $1 AND s.status IN ('picked_up','deposited') ORDER BY picked_up_at`, [driverId]);
  const bags = rows.map((r) => {
    const due = r.picked_up_at ? new Date(new Date(r.picked_up_at).getTime() + cfg.tag_hold_hours * 3600_000) : null;
    return {
      submissionId: r.submission_id, code: r.code, qrCode: r.qr_code, status: r.status, estimatedGrams: r.estimated_grams,
      pickedUpAt: r.picked_up_at, dueAt: due, overdue: !!due && due < new Date(),
      hoursLeft: due ? Math.max(0, Math.round((due.getTime() - Date.now()) / 360_000) / 10) : null,
      pendingCommand: r.pending_command
    };
  });
  return { bags, totalGrams: bags.reduce((a, b) => a + b.estimatedGrams, 0), maxGrams: cfg.max_vehicle_grams, holdHours: cfg.tag_hold_hours };
}

// FR-31: xếp theo GPS tài xế. Điểm trả khách chỉ dùng cho trường extraKm của bản cũ.
export async function suggestBins(q: Queryable, driverId: string, at: { lat: number; lng: number }, dest?: { lat: number; lng: number }) {
  // Loại túi đang có lệnh mở ngăn khỏi tải cần tìm. Dung lượng đã giữ tính riêng cho từng thùng.
  const bins = await many(q, `
    WITH bags AS (
      SELECT s.submission_id, s.estimated_grams,
        (SELECT bt.bin_group FROM reloop.submission_detail d
         JOIN reloop.battery_type bt USING (battery_type_id)
         WHERE d.submission_id=s.submission_id GROUP BY bt.bin_group
         ORDER BY (bt.bin_group='G2') DESC, sum(d.quantity*bt.unit_weight) DESC LIMIT 1) AS needed
      FROM reloop.battery_submission s
      WHERE s.assigned_driver_id=$1 AND s.status='picked_up'
        AND NOT EXISTS (SELECT 1 FROM reloop.bin_command c WHERE c.submission_id=s.submission_id AND c.status IN ('sent','opened','weighed'))
    ), reserved AS (
      SELECT c.bin_id, sum(s.estimated_grams) AS grams FROM reloop.bin_command c
      JOIN reloop.battery_submission s USING (submission_id)
      WHERE c.status IN ('sent','opened') GROUP BY c.bin_id
    )
    SELECT b.*, b.capacity_grams-b.fill_grams-coalesce(r.grams,0) AS free_grams
    FROM reloop.bin b LEFT JOIN reserved r USING(bin_id)
    WHERE b.status='active' AND NOT b.hidden AND b.bin_id <> 'BIN-MON' AND ${OPEN_NOW}
      AND b.capacity_grams-b.fill_grams-coalesce(r.grams,0) >= greatest(1,(SELECT coalesce(sum(estimated_grams),0) FROM bags))
      AND EXISTS (SELECT 1 FROM reloop.bin_compartment bc WHERE bc.bin_id=b.bin_id)
      AND NOT EXISTS (SELECT 1 FROM bags WHERE needed IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM reloop.bin_compartment bc WHERE bc.bin_id=b.bin_id AND bc.bin_group=bags.needed))
  `, [driverId]);
  const direct = dest ? distanceKm(at, dest) : 0;
  return bins.map(b => ({b, km: distanceKm(at, b)}))
    .sort((x,y) => x.km - y.km || x.b.bin_id.localeCompare(y.b.bin_id))
    .slice(0, 5)
    .map(({b, km}) => ({
      ...binDto(b), distanceM: Math.round(km * 1000), distanceKm: Math.round(km * 10) / 10,
      availableGrams: Number(b.free_grams),
      extraKm: Math.round((dest ? Math.max(0, km + distanceKm(b,dest) - direct) : km) * 10) / 10,
      navigation: { veo: `veo://navigate?lat=${b.lat}&lng=${b.lng}&name=${encodeURIComponent(b.name)}`,
        web: `https://www.google.com/maps/dir/?api=1&origin=${at.lat},${at.lng}&destination=${b.lat},${b.lng}&travelmode=driving` }
    }));
}

// ---------- FR-33: quét QR thùng, kiểm tra GPS, mở phiên thả ----------
const DEMO_BINS = NETWORK_BINS;
const demoEnabled = () => !config.isProduction && config.demoBinLocation;

export async function demoBinLocations(db: Queryable) {
  if (!demoEnabled()) return [];
  return many(db, `SELECT bin_id AS "binId", name, lat, lng FROM reloop.bin b
    WHERE bin_id = ANY($1::text[]) AND status = 'active' AND NOT hidden AND ${OPEN_NOW}
    ORDER BY array_position($1::text[], bin_id)`, [DEMO_BINS]);
}

// Chọn vị trí mẫu không thay thế mã QR. Kiểm tra lại thùng, khoảng cách và sức chứa như luồng GPS.
function checkDemoBin(selected: string | undefined, scanned: string) {
  if (!selected) return;
  if (!demoEnabled() || !DEMO_BINS.includes(selected)) throw forbidden('Chưa thể dùng vị trí thùng đã chọn');
  if (selected !== scanned) throw unprocessable('wrong_demo_bin', `Bạn đã quét ${scanned}. Hãy quét mã ${selected} hoặc đổi thùng đã chọn.`);
}

export const openSessionSchema = z.object({ demoBinId: z.string().min(1).max(30).optional(), binQr: z.string().trim().min(3).max(60), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

export async function openSession(db: Db, driverId: string, input: z.infer<typeof openSessionSchema>) {
  const cfg = await getConfig(db);
  const b = await one(db, `SELECT b.*, ${OPEN_NOW} AS open_now FROM reloop.bin b WHERE upper(b.qr_code) = upper($1) ORDER BY (b.qr_code = $1) DESC LIMIT 1`, [input.binQr]);
  if (!b || b.status !== 'active') throw notFound('Mã thùng không hợp lệ hoặc thùng đã gỡ');
  checkDemoBin(input.demoBinId, b.bin_id);
  if (!b.open_now) throw unprocessable('bin_closed', `Thùng ${b.name} đang ngoài giờ mở cửa`);
  if (b.hidden) throw unprocessable('bin_full', `Thùng ${b.name} đã đầy, hãy chọn thùng khác`);
  const distanceM = Math.round(distanceKm(input, b) * 1000);
  if (distanceM > cfg.bin_scan_radius_m) {
    await audit(db, `driver:${driverId}`, 'deposit.too_far', 'bin', b.bin_id, { distanceM });
    throw unprocessable('too_far', `Anh/chị đang cách thùng ${distanceM} m. Hãy đến gần thùng (dưới ${cfg.bin_scan_radius_m} m) rồi quét lại.`, { distanceM, maxM: cfg.bin_scan_radius_m });
  }
  return withTx(db, async (tx) => {
    // Quét lại sau khi thoát ứng dụng cũng phải đóng phiên cũ như thao tác kết thúc phiên.
    await tx.query('SELECT driver_id FROM reloop.driver WHERE driver_id = $1 FOR UPDATE', [driverId]);
    await tx.query(`UPDATE reloop.deposit_session SET status = 'closed', closed_at = now() WHERE driver_id = $1 AND status = 'open'`, [driverId]);
    await tx.query(`UPDATE reloop.bin_command c SET status = 'abandoned' FROM reloop.deposit_session s
      WHERE s.session_id = c.session_id AND s.driver_id = $1 AND s.status <> 'open'
      AND c.status = 'sent' AND c.delivered_at IS NULL`, [driverId]);
    const s = await one(tx, `INSERT INTO reloop.deposit_session (driver_id, bin_id, distance_m, lat, lng) VALUES ($1,$2,$3,$4,$5)
      RETURNING session_id, opened_at`, [driverId, b.bin_id, distanceM, input.lat, input.lng]);
    await audit(tx, `driver:${driverId}`, 'deposit.session_opened', 'bin', b.bin_id, { sessionId: s.session_id, distanceM, demo: !!input.demoBinId });
    const slots = await many(tx, 'SELECT slot, bin_group FROM reloop.bin_compartment WHERE bin_id = $1 ORDER BY slot', [b.bin_id]);
    return { sessionId: s.session_id, openedAt: s.opened_at, distanceM, bin: binDto(b), compartments: slots.map((x) => ({ slot: x.slot, group: x.bin_group })) };
  });
}

// ---------- FR-34: quét túi trong phiên thả → lệnh mở đúng ngăn ----------
export const bagSchema = z.object({ qrCode: z.string().min(3).max(40), clientRequestId: z.string().min(8).max(80) });

// Khóa theo mã yêu cầu trước khi đọc lại lệnh. Hai lần bấm hoặc hai lần gửi
// cùng yêu cầu phải nhận cùng kết quả, không dùng kết quả của lượt hay thùng khác.
async function priorCommand(tx: Queryable, requestId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ['reloop.bin:' + requestId]);
  return one(tx, `SELECT c.code, c.submission_id, c.session_id, c.bin_id, s.driver_id, s.customer_id,
      t.qr_code AS tag_qr
    FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id)
    LEFT JOIN reloop.qr_tag t ON t.qr_tag_id = c.qr_tag_id
    WHERE c.client_request_id = $1`, [requestId]);
}

function differentRequest() {
  return conflict('request_mismatch', 'Mã yêu cầu đã dùng cho một lượt khác. Hãy kiểm tra lượt đang chờ trước khi quét lại.');
}

// Khóa dòng thùng trước khi xét chỗ trống. Các lệnh chưa cân cũng đang chiếm chỗ.
async function reserveSpace(tx: Queryable, binId: string, grams: number, scannedQr?: string) {
  const bin = await one(tx, `SELECT b.*, ${OPEN_NOW} AS open_now FROM reloop.bin b WHERE bin_id = $1 FOR UPDATE`, [binId]);
  if (!bin || bin.status !== 'active' || (scannedQr && bin.qr_code !== scannedQr)) {
    throw notFound('Thùng đã gỡ hoặc mã đã thay đổi. Hãy quét lại mã thùng.');
  }
  if (!bin.open_now) throw unprocessable('bin_closed', `Thùng ${bin.name} đang ngoài giờ mở cửa`);
  const waiting = await one(tx, `SELECT coalesce(sum(s.estimated_grams), 0) AS grams
    FROM reloop.bin_command c JOIN reloop.battery_submission s USING (submission_id)
    WHERE c.bin_id = $1 AND c.status IN ('sent','opened')`, [binId]);
  if (bin.hidden || bin.fill_grams + waiting.grams + grams > bin.capacity_grams) {
    throw unprocessable('bin_full', 'Thùng không đủ chỗ sau khi tính các lượt đang chờ cân. Hãy chọn thùng khác.');
  }
}

export async function requestOpen(db: Db, driverId: string, sessionId: string, input: z.infer<typeof bagSchema>) {
  const code = await withTx(db, async (tx) => {
    const existing = await priorCommand(tx, input.clientRequestId);
    if (existing) {
      if (existing.driver_id !== driverId || existing.session_id !== sessionId || existing.tag_qr !== input.qrCode) throw differentRequest();
      return existing.code as string;
    }
    const s = await one(tx, `SELECT * FROM reloop.deposit_session WHERE session_id = $1 FOR UPDATE`, [sessionId]);
    if (!s || s.driver_id !== driverId) throw notFound('Không tìm thấy phiên thả');
    if (s.status !== 'open') throw conflict('session_closed', 'Phiên thả đã đóng, hãy quét lại mã thùng');
    // Cùng thứ tự khóa với xử lý kết quả cân, tránh khóa chéo khi quét lại.
    await tx.query('SELECT bin_id FROM reloop.bin WHERE bin_id = $1 FOR UPDATE', [s.bin_id]);
    const tag = await one(tx, 'SELECT * FROM reloop.qr_tag WHERE qr_code = $1 FOR UPDATE', [input.qrCode]);
    if (!tag || tag.driver_id !== driverId) throw unprocessable('bag_not_yours', `${input.qrCode} không phải túi anh/chị đang chở`);
    if (tag.status !== 'assigned' || !tag.submission_id) throw unprocessable('bag_not_carrying', `${input.qrCode} không có trong danh sách túi đang chở hoặc đã thả rồi`);
    const sub = await one(tx, 'SELECT * FROM reloop.battery_submission WHERE submission_id = $1 FOR UPDATE', [tag.submission_id]);
    if (sub.assigned_driver_id !== driverId || !['picked_up', 'deposited'].includes(sub.status)) throw unprocessable('bag_not_carrying', 'Lượt gửi của túi này không ở trạng thái đang chở');
    const active = await one(tx, `SELECT code, bin_id FROM reloop.bin_command WHERE submission_id = $1 AND status IN ('sent','opened','weighed')`, [sub.submission_id]);
    if (active) throw conflict('command_pending', `Túi đã có lệnh ${active.code} tại thùng ${active.bin_id}. Không gửi lệnh mở lần hai.`, { code: active.code });
    // Chọn ngăn theo nhóm pin đã khai báo: có pin lithium thì vào ngăn lithium, còn lại theo nhóm nặng nhất
    const groups = await many(tx, `SELECT b.bin_group, sum(d.quantity * b.unit_weight)::int AS g FROM reloop.submission_detail d
      JOIN reloop.battery_type b USING (battery_type_id) WHERE d.submission_id = $1 GROUP BY b.bin_group ORDER BY g DESC`, [sub.submission_id]);
    const group = groups.some((g) => g.bin_group === 'G2') ? 'G2' : groups[0]?.bin_group;
    const slot = await one(tx, 'SELECT slot FROM reloop.bin_compartment WHERE bin_id = $1 AND bin_group = $2 ORDER BY slot LIMIT 1', [s.bin_id, group]);
    if (!slot) throw unprocessable('no_compartment', 'Thùng này không có ngăn phù hợp loại pin của túi. Hãy chọn thùng khác.');
    await reserveSpace(tx, s.bin_id, sub.estimated_grams);
    const c = await one(tx, `INSERT INTO reloop.bin_command (code, client_request_id, session_id, bin_id, slot, submission_id, qr_tag_id)
      VALUES ('CMD-' || reloop.code_suffix(nextval('reloop.command_code_seq')), $1,$2,$3,$4,$5,$6) RETURNING code`,
      [input.clientRequestId, sessionId, s.bin_id, slot.slot, sub.submission_id, tag.qr_tag_id]);
    await audit(tx, `driver:${driverId}`, 'deposit.open_requested', 'battery_submission', sub.submission_id, { submissionId: sub.submission_id, binId: s.bin_id, slot: slot.slot, command: c.code });
    return c.code as string;
  });
  return commandStatus(db, driverId, code);
}

// ---------- NFR-14: trạng thái lệnh, "Chưa xác nhận" sau 5 giây, không tự gửi lại ----------
const COMMAND_LABEL: Record<string, string> = {
  sent: 'Đã gửi lệnh, chờ thùng mở ngăn', opened: 'Ngăn đã mở, chờ số cân', failed: 'Thùng báo không mở được ngăn',
  weighed: 'Đã cân xong', abandoned: 'Đã hủy lệnh'
};

export async function commandStatus(q: Queryable, driverId: string, code: string) {
  const cfg = await getConfig(q);
  const c = await one(q, `SELECT c.*, s.driver_id, t.qr_code, sub.code AS submission_code, sub.estimated_grams, sub.measured_grams,
      sub.reconcile_result, sub.deviation_pct, sub.status AS submission_status, b.name AS bin_name
    FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id) LEFT JOIN reloop.qr_tag t ON t.qr_tag_id = c.qr_tag_id
    JOIN reloop.battery_submission sub ON sub.submission_id = c.submission_id JOIN reloop.bin b ON b.bin_id = c.bin_id WHERE c.code = $1`, [code]);
  if (!c || c.driver_id !== driverId) throw notFound('Không tìm thấy lệnh');
  const ageSec = Math.round((Date.now() - new Date(c.sent_at).getTime()) / 1000);
  const unconfirmed = c.status === 'sent' && ageSec >= cfg.bin_ack_timeout_s;
  const h = c.status === 'weighed' ? await one(q, 'SELECT customer_points, driver_reward, status, reason FROM reloop.reward_hold WHERE submission_id = $1', [c.submission_id]) : null;
  const reward = c.status === 'weighed' ? await one(q, `SELECT amount FROM reloop.reward_entry WHERE ref_key = $1`, [`reward:${c.submission_id}`]) : null;
  return {
    code: c.code, status: c.status, label: unconfirmed ? 'Chưa xác nhận: thùng chưa phản hồi lệnh mở ngăn' : COMMAND_LABEL[c.status],
    unconfirmed, ageSec, canCancel: c.status === 'sent' && !c.delivered_at, slot: c.slot, binId: c.bin_id, binName: c.bin_name, qrCode: c.qr_code, submissionId: c.submission_id, submissionCode: c.submission_code,
    result: c.status === 'weighed' ? {
      estimatedGrams: c.estimated_grams, measuredGrams: c.measured_grams, reconcile: c.reconcile_result, reconcileLabel: RECONCILE_LABEL[c.reconcile_result],
      deviationPct: c.deviation_pct, rewardVnd: reward?.amount ?? 0, heldRewardVnd: h?.status === 'held' ? h.driver_reward : 0,
      holdMessage: h?.status !== 'held' ? null : c.reconcile_result !== 'match' && h.reason?.startsWith('Kết quả cân')
        ? 'ReLoop đang kiểm tra chênh lệch giữa khối lượng đã khai và số cân.'
        : 'Lượt gửi đang chờ ReLoop xem xét. Thưởng sẽ được cập nhật sau khi xác minh.',
      submissionStatus: c.submission_status
    } : null
  };
}

/** Đóng phiên thả. Lệnh chưa được thùng nhận thì hủy để túi được thả ở thùng khác; lệnh đã mở ngăn vẫn chờ số cân. */
export async function closeSession(db: Db, driverId: string, sessionId: string) {
  return withTx(db, async (tx) => {
    const s = await one(tx, 'SELECT * FROM reloop.deposit_session WHERE session_id = $1 FOR UPDATE', [sessionId]);
    if (!s || s.driver_id !== driverId) throw notFound('Không tìm thấy phiên thả');
    const dropped = await many(tx, `UPDATE reloop.bin_command SET status = 'abandoned' WHERE session_id = $1 AND status = 'sent' AND delivered_at IS NULL RETURNING code, submission_id`, [sessionId]);
    const commands = await many(tx, `SELECT c.code, c.status, coalesce(e.amount, 0) AS reward
      FROM reloop.bin_command c LEFT JOIN reloop.reward_entry e ON e.ref_key = 'reward:' || c.submission_id::text
      WHERE c.session_id = $1 AND c.status IN ('sent','opened','weighed')`, [sessionId]);
    const pending = commands.filter(c => c.status !== 'weighed');
    const weighed = commands.filter(c => c.status === 'weighed');
    await tx.query(`UPDATE reloop.deposit_session SET status = $2, closed_at = now() WHERE session_id = $1`, [sessionId, pending.length ? 'abandoned' : 'closed']);
    await audit(tx, `driver:${driverId}`, 'deposit.session_closed', 'bin', s.bin_id, { sessionId, abandonedCommands: dropped.map((d) => d.code), pending: pending.map((p) => p.code) });
    return { closed: true, weighedCount: weighed.length, rewardVnd: weighed.reduce((sum, row) => sum + row.reward, 0),
      abandonedCommands: dropped.map((d) => d.code), waitingWeight: pending.map((p) => p.code) };
  });
}

// ---------- Phía thiết bị thùng ----------
export async function pullCommands(db: Db, binId: string, simulator = false) {
  if (simulator && config.isProduction) throw forbidden('Chế độ mô phỏng chỉ dùng trong bản chạy thử.');
  await db.query('UPDATE reloop.bin SET last_seen_at = now() WHERE bin_id = $1', [binId]);
  // Khách tự thả không có tem: thùng nhận mã lượt gửi thay cho mã tem
  // Chỉ tiếp tục việc mô phỏng đã gián đoạn, không phát lại lệnh đã giao cho thiết bị thật.
  const rows = await many(db, `UPDATE reloop.bin_command c SET delivered_at = coalesce(c.delivered_at, now()),
      sim_claimed_at = CASE WHEN $2::boolean THEN now() ELSE NULL END
    FROM reloop.battery_submission s
    WHERE s.submission_id = c.submission_id AND c.bin_id = $1 AND (
      (c.status = 'sent' AND c.delivered_at IS NULL)
      OR ($2 AND c.status IN ('sent','opened') AND c.sim_claimed_at < now() - interval '10 seconds')
    )
    RETURNING c.code, c.slot, c.status, coalesce((SELECT t.qr_code FROM reloop.qr_tag t WHERE t.qr_tag_id = c.qr_tag_id), s.code) AS qr_code, c.sent_at, s.estimated_grams`, [binId, simulator]);
  // Thùng thật không cần biết khối lượng khai báo; chỉ máy dev gửi kèm để thùng giả lập cân ra số gần đúng
  const dev = !config.isProduction;
  return rows.map((r) => ({ code: r.code, slot: r.slot, qrCode: r.qr_code, sentAt: r.sent_at, ...(dev ? { devEstimatedGrams: r.estimated_grams } : {}), ...(simulator ? { resumeStatus: r.status } : {}) }));
}

export async function ackCommand(db: Db, binId: string, code: string, opened: boolean, error?: string) {
  return withTx(db, async (tx) => {
    const c = await one(tx, 'SELECT * FROM reloop.bin_command WHERE code = $1 FOR UPDATE', [code]);
    if (!c || c.bin_id !== binId) throw notFound('Không có lệnh này cho thùng');
    if (c.status !== 'sent') return { code, status: c.status, duplicate: true };
    await tx.query(`UPDATE reloop.bin_command SET status = $2, acked_at = now(), delivered_at = coalesce(delivered_at, now()) WHERE command_id = $1`, [c.command_id, opened ? 'opened' : 'failed']);
    if (opened) await tx.query(`UPDATE reloop.battery_submission SET status = 'deposited', updated_at = now() WHERE submission_id = $1 AND status IN ('picked_up','dropping')`, [c.submission_id]);
    // Khách tự thả mà thùng không mở được ngăn: trả lượt về "Đã lưu" để khách thử thùng khác
    else if (!c.qr_tag_id) {
      await tx.query(`UPDATE reloop.battery_submission SET status = 'draft', self_drop = false, version = version + 1, updated_at = now()
        WHERE submission_id = $1 AND status = 'dropping'`, [c.submission_id]);
      await tx.query("UPDATE reloop.deposit_session SET status = 'closed', closed_at = now() WHERE session_id = $1", [c.session_id]);
    }
    await audit(tx, `bin:${binId}`, opened ? 'bin.compartment_opened' : 'bin.open_failed', 'battery_submission', c.submission_id, { submissionId: c.submission_id, command: code, slot: c.slot, error });
    return { code, status: opened ? 'opened' : 'failed', duplicate: false };
  });
}

export const weightSchema = z.object({
  messageId: z.string().min(6).max(80),
  commandCode: z.string().min(3).max(20),
  qrCode: z.string().min(3).max(40),
  grams: z.number().int().min(0).max(100_000),
  measuredAt: z.iso.datetime()
});

export type WeightResult = {
  result: 'applied' | 'duplicate' | 'rejected'; reason?: string; submissionId?: string;
  notify?: { customerExt: string; driverExt: string | null; code: string; measured: number; reconcile: string; credited: boolean; points: number; reward: number };
};

/**
 * FR-35 – 41, NFR-09, 10, 13: nhận kết quả cân.
 * - message_id duy nhất: gửi lại 10 lần chỉ ghi 1 lần.
 * - Sai thùng/sai lệnh/sai túi, bản tin cũ trước lần dọn: từ chối, không đổi hồ sơ bàn giao, mức đầy hay số dư.
 * - Ghi số cân, đối chiếu, đóng lượt, vô hiệu tem, tạo chứng từ, cộng/giữ điểm trong MỘT giao dịch.
 */
export async function applyWeight(db: Db, binId: string, m: z.infer<typeof weightSchema>): Promise<WeightResult> {
  const prev = await one(db, 'SELECT result, reason, bin_id FROM reloop.weigh_message WHERE message_id = $1', [m.messageId]);
  if (prev) return { result: 'duplicate', reason: prev.reason ?? undefined };
  try {
    return await withTx(db, async (tx) => {
      const bin = await one(tx, 'SELECT * FROM reloop.bin WHERE bin_id = $1 FOR UPDATE', [binId]);
      if (!bin) throw notFound('Không có thùng');
      const again = await one(tx, 'SELECT result FROM reloop.weigh_message WHERE message_id = $1', [m.messageId]);
      if (again) return { result: 'duplicate' } as WeightResult;
      const reject = async (reason: string): Promise<WeightResult> => {
        await tx.query(`INSERT INTO reloop.weigh_message (message_id, bin_id, command_code, qr_code, grams, measured_at, result, reason)
          VALUES ($1,$2,$3,$4,$5,$6,'rejected',$7)`, [m.messageId, binId, m.commandCode, m.qrCode, m.grams, m.measuredAt, reason]);
        await audit(tx, `bin:${binId}`, 'bin.weight_rejected', 'bin', binId, { messageId: m.messageId, command: m.commandCode, reason });
        return { result: 'rejected', reason };
      };
      if (new Date(m.measuredAt) <= new Date(bin.last_cleaned_at)) return reject('stale_after_clean');
      const c = await one(tx, 'SELECT * FROM reloop.bin_command WHERE code = $1 FOR UPDATE', [m.commandCode]);
      if (!c) return reject('unknown_command');
      if (c.bin_id !== binId) return reject('wrong_bin');
      if (c.status === 'weighed') return reject('already_weighed');
      if (c.status === 'abandoned' || c.status === 'failed') return reject('command_closed');
      const sub = await one(tx, `SELECT s.*, c.external_customer_id, d.external_driver_id, cv.snapshot AS rules_at_booking FROM reloop.battery_submission s
        LEFT JOIN reloop.config_version cv ON cv.version = s.config_version
        JOIN reloop.customer c USING (customer_id) LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [c.submission_id]);
      const tag = c.qr_tag_id ? await one(tx, 'SELECT * FROM reloop.qr_tag WHERE qr_tag_id = $1 FOR UPDATE', [c.qr_tag_id]) : null;
      const selfDrop = !tag;
      if ((tag?.qr_code ?? sub.code) !== m.qrCode) return reject('wrong_tag');
      if (new Date(m.measuredAt).getTime() < new Date(c.sent_at).getTime() - 60_000) return reject('before_command');

      const cfg = await getConfig(tx);
      const dev = sub.estimated_grams > 0 ? Math.abs(m.grams - sub.estimated_grams) / sub.estimated_grams * 100 : 100;
      const deviation = Math.round(dev * 100) / 100;
      // Chỉ cố định ngưỡng đối soát. Giới hạn an toàn và tình trạng thùng vẫn theo thời gian thực.
      const matchPct = sub.rules_at_booking?.weigh_match_pct ?? cfg.weigh_match_pct;
      const reviewPct = sub.rules_at_booking?.weigh_review_pct ?? cfg.weigh_review_pct;
      const reconcile = deviation <= matchPct ? 'match' : deviation <= reviewPct ? 'review' : 'mismatch';

      await tx.query(`UPDATE reloop.bin_command SET status = 'weighed', weighed_at = now(), acked_at = coalesce(acked_at, now()) WHERE command_id = $1`, [c.command_id]);
      await tx.query(`UPDATE reloop.battery_submission SET measured_grams = $2, reconcile_result = $3, deviation_pct = $4, bin_id = $5,
        deposited_at = coalesce(deposited_at, now()), closed_at = now(), updated_at = now() WHERE submission_id = $1`,
        [sub.submission_id, m.grams, reconcile, deviation, binId]);
      if (tag) await tx.query(`UPDATE reloop.qr_tag SET status = 'used' WHERE qr_tag_id = $1`, [tag.qr_tag_id]);   // tem dùng một lần (FR-37)
      const fillBefore = bin.fill_grams; const fillAfter = fillBefore + m.grams;
      await tx.query(`UPDATE reloop.bin SET fill_grams = $2, hidden = ($2 >= capacity_grams), last_seen_at = now(), updated_at = now() WHERE bin_id = $1`, [binId, fillAfter]);
      const near = cfg.bin_near_full_pct / 100 * bin.capacity_grams;
      if (fillBefore < near && fillAfter >= near) await audit(tx, 'system', 'bin.near_full', 'bin', binId, { fillPct: Math.round(fillAfter / bin.capacity_grams * 100) });
      if (fillAfter >= bin.capacity_grams && fillBefore < bin.capacity_grams) await audit(tx, 'system', 'bin.full_hidden', 'bin', binId, {});
      await autoOrderIfNearFull(tx, binId, fillAfter, bin.capacity_grams);   // gần đầy → tự tạo lệnh thu gom

      const items = await many(tx, `SELECT b.type_name, d.quantity FROM reloop.submission_detail d JOIN reloop.battery_type b USING (battery_type_id) WHERE d.submission_id = $1`, [sub.submission_id]);
      const pick = await one(tx, `SELECT scanned_at, offline FROM reloop.scan_event WHERE submission_id = $1 AND result = 'accepted' LIMIT 1`, [sub.submission_id]);
      const doc = await one(tx, `INSERT INTO reloop.handover_doc (code, submission_id, payload)
        VALUES ('CT-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'MMDD') || '-' || reloop.code_suffix(nextval('reloop.doc_code_seq')), $1, $2) RETURNING code`,
        [sub.submission_id, JSON.stringify({
          submissionCode: sub.code, items: items.map((i) => ({ type: i.type_name, quantity: i.quantity })), estimatedGrams: sub.estimated_grams,
          ...(selfDrop
            ? { selfDrop: true, customerToBin: { at: new Date().toISOString(), binId, binName: bin.name, slot: c.slot, command: c.code } }
            : { customerToDriver: { at: pick?.scanned_at, qrCode: tag.qr_code, offlineScan: !!pick?.offline },
                driverToBin: { at: new Date().toISOString(), binId, binName: bin.name, slot: c.slot, command: c.code } }),
          measuredGrams: m.grams, reconcile, deviationPct: deviation
        })]);

      const hits = await evaluateFraud(tx, sub.submission_id);
      const holdReason = reconcile !== 'match'
        ? `Kết quả cân ${RECONCILE_LABEL[reconcile].toLowerCase()} (lệch ${deviation}%)`
        : hits.length ? `Bị gắn cờ: ${hits.map((h) => h.code).join(', ')}` : null;
      const credit = await creditOrHold(tx, { submissionId: sub.submission_id, customerId: sub.customer_id, driverId: sub.assigned_driver_id, measuredGrams: m.grams, holdReason });

      await tx.query(`INSERT INTO reloop.weigh_message (message_id, bin_id, command_code, qr_code, grams, measured_at, result) VALUES ($1,$2,$3,$4,$5,$6,'applied')`,
        [m.messageId, binId, m.commandCode, m.qrCode, m.grams, m.measuredAt]);
      await audit(tx, `bin:${binId}`, 'submission.weighed', 'battery_submission', sub.submission_id,
        { submissionId: sub.submission_id, grams: m.grams, reconcile, deviationPct: deviation, command: c.code, doc: doc.code });
      return {
        result: 'applied', submissionId: sub.submission_id,
        notify: { customerExt: sub.external_customer_id, driverExt: sub.external_driver_id ?? null, code: sub.code, measured: m.grams, reconcile, credited: credit.credited, points: credit.points, reward: credit.reward }
      } as WeightResult;
    });
  } catch (err: any) {
    if (err?.code === '23505') return { result: 'duplicate' };   // hai bản tin trùng chạy song song
    throw err;
  }
}

/** FR-42: báo khách số điểm vừa cộng và tài xế số tiền thưởng (gọi SAU khi giao dịch đã ghi xong). */
export async function notifyWeight(notify: (ext: string, t: string, b: string, d?: Record<string, unknown>) => Promise<void>, r: WeightResult) {
  const n = r.notify; if (!n) return;
  if (n.credited) {
    await notify(n.customerExt, `+${n.points} điểm Eco`, `Lượt ${n.code}: thùng cân ${n.measured} g, khớp khai báo. Điểm đã vào ví ReLoop.`, { submissionId: r.submissionId });
    if (n.driverExt) await notify(n.driverExt, `+${n.reward.toLocaleString('vi-VN')}đ thưởng ReLoop`, `Lượt ${n.code} đã cân ${n.measured} g. Thưởng được chi vào ví TTAP theo đợt hằng tuần.`, { submissionId: r.submissionId });
  } else {
    await notify(n.customerExt, 'Lượt gửi đang được xem xét', `Lượt ${n.code}: thùng cân ${n.measured} g. Điểm được giữ lại tới khi ReLoop xác minh xong.`, { submissionId: r.submissionId });
    if (n.driverExt) await notify(n.driverExt, 'Kết quả cân chờ xem xét', `Lượt ${n.code} cân ${n.measured} g. Thưởng tạm giữ tới khi xác minh.`, { submissionId: r.submissionId });
  }
}

/** FR-32: nhắc tài xế thả pin khi giữ túi quá hạn. Chạy định kỳ. */
export async function remindOverdue(db: Db, notify: (ext: string, t: string, b: string, d?: Record<string, unknown>) => Promise<void>) {
  const cfg = await getConfig(db);
  const rows = await many(db, `UPDATE reloop.battery_submission s SET overdue_notified_at = now()
    FROM reloop.driver d WHERE d.driver_id = s.assigned_driver_id AND s.status = 'picked_up' AND s.overdue_notified_at IS NULL
      AND (SELECT scanned_at FROM reloop.scan_event e WHERE e.submission_id = s.submission_id AND e.result = 'accepted' LIMIT 1) < now() - make_interval(hours => $1)
    RETURNING s.submission_id, s.code, d.external_driver_id`, [cfg.tag_hold_hours]);
  for (const r of rows) {
    await notify(r.external_driver_id, 'Túi pin quá hạn giữ', `Lượt ${r.code} đã giữ quá ${cfg.tag_hold_hours} giờ. Hãy thả vào thùng ReLoop gần nhất.`, { submissionId: r.submission_id });
    await audit(db, 'system', 'submission.overdue_reminded', 'battery_submission', r.submission_id, { submissionId: r.submission_id });
  }
  return rows.length;
}

export function assertOwnDriver(row: { assigned_driver_id: string } | null, driverId: string) {
  if (!row || row.assigned_driver_id !== driverId) throw forbidden('Lượt gửi không thuộc anh/chị');
}

// =====================================================================
// Khách tự mang pin đến thùng (không qua tài xế): quét mã thùng tại chỗ → mở ngăn → cân → cộng điểm Eco
// =====================================================================
export const selfDropSchema = openSessionSchema.extend({ clientRequestId: z.string().min(8).max(80) });

export async function selfDropOpen(db: Db, customerId: string, submissionId: string, input: z.infer<typeof selfDropSchema>) {
  const cfg = await getConfig(db);
  const b = await one(db, `SELECT b.*, ${OPEN_NOW} AS open_now FROM reloop.bin b WHERE upper(b.qr_code) = upper($1) ORDER BY (b.qr_code = $1) DESC LIMIT 1`, [input.binQr.trim()]);
  if (!b || b.status !== 'active') throw notFound('Mã thùng không hợp lệ hoặc thùng đã gỡ');
  checkDemoBin(input.demoBinId, b.bin_id);
  const distanceM = Math.round(distanceKm(input, b) * 1000);
  if (distanceM > cfg.bin_scan_radius_m) {
    await audit(db, `customer:${customerId}`, 'self_drop.too_far', 'bin', b.bin_id, { distanceM });
    throw unprocessable('too_far', `Bạn đang cách thùng ${distanceM} m. Hãy đến sát thùng (dưới ${cfg.bin_scan_radius_m} m) rồi quét lại.`, { distanceM, maxM: cfg.bin_scan_radius_m });
  }
  const code = await withTx(db, async (tx) => {
    const existing = await priorCommand(tx, input.clientRequestId);
    if (existing) {
      if (existing.customer_id !== customerId || existing.submission_id !== submissionId || existing.bin_id !== b.bin_id) throw differentRequest();
      return existing.code as string;
    }
    const sub = await one(tx, 'SELECT * FROM reloop.battery_submission WHERE submission_id = $1 AND customer_id = $2 FOR UPDATE', [submissionId, customerId]);
    if (!sub) throw notFound('Không tìm thấy lượt gửi');
    if (!['draft', 'held'].includes(sub.status)) throw conflict('submission_locked', 'Lượt gửi này không còn ở trạng thái chờ gửi');
    await reserveSpace(tx, b.bin_id, sub.estimated_grams, b.qr_code);
    const groups = await many(tx, `SELECT b.bin_group, sum(d.quantity * b.unit_weight)::int AS g FROM reloop.submission_detail d
      JOIN reloop.battery_type b USING (battery_type_id) WHERE d.submission_id = $1 GROUP BY b.bin_group ORDER BY g DESC`, [submissionId]);
    const group = groups.some((g) => g.bin_group === 'G2') ? 'G2' : groups[0]?.bin_group;
    const slot = await one(tx, 'SELECT slot FROM reloop.bin_compartment WHERE bin_id = $1 AND bin_group = $2 ORDER BY slot LIMIT 1', [b.bin_id, group]);
    if (!slot) throw unprocessable('no_compartment', 'Thùng này không có ngăn phù hợp loại pin của bạn. Hãy chọn thùng khác.');
    await tx.query(`UPDATE reloop.deposit_session SET status = 'closed', closed_at = now() WHERE customer_id = $1 AND status = 'open'`, [customerId]);
    const s = await one(tx, `INSERT INTO reloop.deposit_session (customer_id, bin_id, distance_m, lat, lng) VALUES ($1,$2,$3,$4,$5) RETURNING session_id`,
      [customerId, b.bin_id, distanceM, input.lat, input.lng]);
    const c = await one(tx, `INSERT INTO reloop.bin_command (code, client_request_id, session_id, bin_id, slot, submission_id, qr_tag_id)
      VALUES ('CMD-' || reloop.code_suffix(nextval('reloop.command_code_seq')), $1,$2,$3,$4,$5,NULL) RETURNING code`,
      [input.clientRequestId, s.session_id, b.bin_id, slot.slot, submissionId]);
    await tx.query(`UPDATE reloop.battery_submission SET status = 'dropping', self_drop = true, assigned_driver_id = NULL, version = version + 1, updated_at = now()
      WHERE submission_id = $1`, [submissionId]);
    await audit(tx, `customer:${customerId}`, 'self_drop.open_requested', 'battery_submission', submissionId, { submissionId, binId: b.bin_id, slot: slot.slot, command: c.code, distanceM, demo: !!input.demoBinId });
    return c.code as string;
  });
  return selfDropStatus(db, customerId, code);
}

export async function selfDropStatus(q: Queryable, customerId: string, code: string) {
  const cfg = await getConfig(q);
  const c = await one(q, `SELECT c.*, s.customer_id, sub.code AS submission_code, sub.estimated_grams, sub.measured_grams, sub.reconcile_result, sub.deviation_pct,
      sub.status AS submission_status, b.name AS bin_name, h.status AS hold_status, h.customer_points AS hold_points, h.reason AS hold_reason,
      (SELECT coalesce(sum(p.delta),0)::int FROM reloop.point_entry p WHERE p.submission_id = c.submission_id AND p.kind = 'earn') AS points
    FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id) JOIN reloop.battery_submission sub ON sub.submission_id = c.submission_id
    JOIN reloop.bin b ON b.bin_id = c.bin_id LEFT JOIN reloop.reward_hold h ON h.submission_id = c.submission_id WHERE c.code = $1`, [code]);
  if (!c || c.customer_id !== customerId) throw notFound('Không tìm thấy lệnh');
  const ageSec = Math.round((Date.now() - new Date(c.sent_at).getTime()) / 1000);
  const unconfirmed = c.status === 'sent' && ageSec >= cfg.bin_ack_timeout_s;
  const label: Record<string, string> = {
    sent: 'Đang gửi lệnh tới thùng…', opened: 'Ngăn đã mở: bỏ pin vào rồi đóng nắp', failed: 'Thùng báo không mở được ngăn',
    weighed: 'Thùng đã cân xong', abandoned: 'Đã hủy lệnh'
  };
  return {
    code: c.code, status: c.status as string, canCancel: c.status === 'sent' && !c.delivered_at,
    label: unconfirmed ? (c.delivered_at ? 'Thùng đã nhận lệnh, đang chờ xác nhận mở ngăn.' : 'Thùng chưa phản hồi. Bạn có thể hủy và thử lại.') : label[c.status], unconfirmed, ageSec,
    slot: c.slot, binId: c.bin_id, binName: c.bin_name, submissionId: c.submission_id, submissionCode: c.submission_code,
    result: c.status === 'weighed' ? {
      estimatedGrams: c.estimated_grams, measuredGrams: c.measured_grams, reconcile: c.reconcile_result, reconcileLabel: RECONCILE_LABEL[c.reconcile_result],
      deviationPct: c.deviation_pct, points: c.points, heldPoints: c.hold_status === 'held' ? c.hold_points : 0, holdReason: c.hold_status === 'held' ? c.hold_reason : null,
      submissionStatus: c.submission_status
    } : null
  };
}

/** Khách hủy khi thùng chưa nhận lệnh (đứng sai thùng, thùng mất mạng…): lượt gửi về "Đã lưu". */
export async function selfDropCancel(db: Db, customerId: string, code: string) {
  await withTx(db, async (tx) => {
    const c = await one(tx, `SELECT c.*, s.customer_id FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id) WHERE c.code = $1 FOR UPDATE OF c`, [code]);
    if (!c || c.customer_id !== customerId) throw notFound('Không tìm thấy lệnh');
    if (c.status !== 'sent' || c.delivered_at) throw conflict('command_delivered', 'Thùng đã nhận lệnh mở ngăn, hãy chờ số cân');
    await tx.query(`UPDATE reloop.bin_command SET status = 'abandoned' WHERE command_id = $1`, [c.command_id]);
    await tx.query(`UPDATE reloop.deposit_session SET status = 'abandoned', closed_at = now() WHERE session_id = $1`, [c.session_id]);
    await tx.query(`UPDATE reloop.battery_submission SET status = 'draft', self_drop = false, version = version + 1, updated_at = now() WHERE submission_id = $1 AND status = 'dropping'`, [c.submission_id]);
    await audit(tx, `customer:${customerId}`, 'self_drop.cancelled', 'battery_submission', c.submission_id, { command: code });
  });
  return selfDropStatus(db, customerId, code);
}
