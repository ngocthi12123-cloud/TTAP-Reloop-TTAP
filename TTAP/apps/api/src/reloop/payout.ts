import { randomUUID } from 'node:crypto';
import { many, one, withTx, type Db } from '../db.js';
import { conflict, notFound, unprocessable } from '../lib/errors.js';
import { takeFault } from '../lib/faults.js';
import type { PartnerResponse } from '../integration/partner.js';
import { audit, getConfig } from './common.js';

/**
 * FR-47, NFR-15: đợt chi thưởng tài xế qua TTAP.
 * - Mỗi đợt có request_id cố định. Gửi lại (kể cả sau khi mất phản hồi) luôn dùng đúng mã đó.
 * - Mất phản hồi → trạng thái "unknown": phải đối soát trước, không tạo lệnh chi mới cho cùng khoản thưởng.
 * - Chỉ ghi "đã chi" khi TTAP xác nhận.
 */
export type VeoCaller = (method: 'GET' | 'POST', path: string, payload?: unknown) => Promise<PartnerResponse>;

export async function createPayoutBatch(db: Db, adminId: string, until?: Date) {
  const cfg = await getConfig(db);
  if (cfg.ledger_frozen) throw conflict('ledger_frozen', 'Hệ thống đang đối soát sau khôi phục, chưa tạo đợt chi được');
  return withTx(db, async (tx) => {
    const cutoff = until ?? new Date();
    const rows = await many(tx, `SELECT e.entry_id, e.driver_id, e.amount, d.external_driver_id FROM reloop.reward_entry e JOIN reloop.driver d USING (driver_id)
      WHERE e.payout_id IS NULL AND e.amount <> 0 AND e.created_at <= $1 FOR UPDATE OF e`, [cutoff]);
    if (!rows.length) throw unprocessable('nothing_to_pay', 'Không có khoản thưởng nào đủ điều kiện để chi');
    const from = await one<{ d: string }>(tx, `SELECT to_char(min(created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS d FROM reloop.reward_entry WHERE entry_id = ANY($1)`, [rows.map((r) => r.entry_id)]);
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const drivers = new Set(rows.map((r) => r.driver_id)).size;
    const n = await one<{ n: number }>(tx, `SELECT count(*)::int + 1 AS n FROM reloop.payout_batch WHERE created_at::date = current_date`);
    const code = `PAY-${new Date().toISOString().slice(5, 10).replace('-', '')}-${String(n!.n).padStart(2, '0')}`;
    const b = await one(tx, `INSERT INTO reloop.payout_batch (code, request_id, period_from, period_to, total_amount, driver_count, status)
      VALUES ($1,$2,$3,$4,$5,$6,'ready') RETURNING *`, [code, `reloop-payout-${randomUUID()}`, from!.d, cutoff.toISOString().slice(0, 10), total, drivers]);
    await tx.query('UPDATE reloop.reward_entry SET payout_id = $1 WHERE entry_id = ANY($2)', [b.payout_id, rows.map((r) => r.entry_id)]);
    await audit(tx, `admin:${adminId}`, 'payout.created', 'payout_batch', b.payout_id, { code, total, drivers }, adminId);
    return payoutDto(b);
  });
}

export function payoutDto(b: any) {
  const label: Record<string, string> = { ready: 'Chờ gửi', sent: 'Đang gửi', unknown: 'Chờ đối soát', confirmed: 'Đã chi · TTAP xác nhận', failed: 'TTAP từ chối' };
  return {
    payoutId: b.payout_id, code: b.code, requestId: b.request_id, periodFrom: b.period_from, periodTo: b.period_to,
    totalAmount: b.total_amount, driverCount: b.driver_count, status: b.status, statusLabel: label[b.status], attempts: b.attempts,
    sentAt: b.sent_at, confirmedAt: b.confirmed_at, partnerRef: b.partner_ref
  };
}

async function items(db: Db, payoutId: string) {
  return many(db, `SELECT d.external_driver_id AS "externalDriverId", sum(e.amount)::int AS amount FROM reloop.reward_entry e
    JOIN reloop.driver d USING (driver_id) WHERE e.payout_id = $1 GROUP BY d.external_driver_id`, [payoutId]);
}

export async function sendPayout(db: Db, veo: VeoCaller, adminId: string, payoutId: string) {
  const cfg = await getConfig(db);
  if (cfg.ledger_frozen) throw conflict('ledger_frozen', 'Hệ thống đang đối soát sau khôi phục, chưa chi thưởng được');
  const b = await withTx(db, async (tx) => {
    const b = await one(tx, 'SELECT * FROM reloop.payout_batch WHERE payout_id = $1 FOR UPDATE', [payoutId]);
    if (!b) throw notFound('Không tìm thấy đợt chi');
    if (b.status === 'confirmed') throw conflict('already_paid', 'Đợt chi đã được TTAP xác nhận');
    if (b.status === 'unknown' || b.status === 'sent') throw conflict('needs_reconcile', 'Đợt chi đã gửi nhưng chưa rõ kết quả. Hãy đối soát với TTAP trước, không gửi lệnh mới.');
    await tx.query(`UPDATE reloop.payout_batch SET status = 'sent', attempts = attempts + 1, sent_at = now() WHERE payout_id = $1`, [payoutId]);
    return b;
  });
  const payload = { requestId: b.request_id, code: b.code, totalAmount: b.total_amount, items: await items(db, payoutId) };
  let res: PartnerResponse | null = null;
  try {
    res = await veo('POST', '/partner/v1/payouts', payload);
    if (takeFault('payoutResponseLost')) res = null;   // mô phỏng: TTAP đã nhận lệnh nhưng phản hồi bị mất
  } catch {
    res = null;
  }
  let status: string;
  if (!res || res.status >= 500) status = 'unknown';
  else if (res.status >= 400) status = 'failed';
  else status = 'confirmed';
  const updated = await one(db, `UPDATE reloop.payout_batch SET status = $2, confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() END,
    partner_ref = coalesce($3, partner_ref) WHERE payout_id = $1 RETURNING *`, [payoutId, status, res?.body?.partnerRef ?? null]);
  await audit(db, `admin:${adminId}`, `payout.${status}`, 'payout_batch', payoutId, { code: b.code, requestId: b.request_id }, adminId);
  return payoutDto(updated);
}

/** Đối soát theo mã giao dịch: TTAP đã ghi nhận → xác nhận; chưa ghi nhận → cho phép gửi lại đúng mã đó. */
export async function reconcilePayout(db: Db, veo: VeoCaller, adminId: string, payoutId: string) {
  const b = await one(db, 'SELECT * FROM reloop.payout_batch WHERE payout_id = $1', [payoutId]);
  if (!b) throw notFound('Không tìm thấy đợt chi');
  if (b.status === 'confirmed') return payoutDto(b);
  const r = await veo('GET', `/partner/v1/payouts/${encodeURIComponent(b.request_id)}`);
  let status = b.status;
  if (r.status === 200 && r.body?.found) status = 'confirmed';
  else if (r.status === 404) status = 'ready';
  const updated = await one(db, `UPDATE reloop.payout_batch SET status = $2, confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END,
    partner_ref = coalesce($3, partner_ref) WHERE payout_id = $1 RETURNING *`, [payoutId, status, r.body?.partnerRef ?? null]);
  await audit(db, `admin:${adminId}`, 'payout.reconciled', 'payout_batch', payoutId, { code: b.code, result: status }, adminId);
  return payoutDto(updated);
}
