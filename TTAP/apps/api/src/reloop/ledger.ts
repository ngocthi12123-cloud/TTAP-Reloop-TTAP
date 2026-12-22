import { one, type Queryable } from '../db.js';
import { conflict, notFound } from '../lib/errors.js';
import { activeRule, audit, getConfig, periodStartSql, type ReloopConfig } from './common.js';

/**
 * Sổ điểm của khách và thưởng của tài xế (FR-39 – 42, 46; NFR-11).
 * - Mỗi khoản có ref_key duy nhất: xử lý cùng một kết quả 10 lần vẫn chỉ cộng 1 lần.
 * - Khoản đang tạm giữ nằm ở reward_hold, không tính vào số dư khả dụng hay tiền có thể chi.
 */

export async function pointsBalance(q: Queryable, customerId: string) {
  const r = await one<{ balance: number; held: number; month_earned: number }>(q, `
    SELECT
      (SELECT coalesce(sum(delta),0)::int FROM reloop.point_entry WHERE customer_id = $1) AS balance,
      (SELECT coalesce(sum(h.customer_points),0)::int FROM reloop.reward_hold h
         JOIN reloop.battery_submission s USING (submission_id) WHERE s.customer_id = $1 AND h.status = 'held') AS held,
      (SELECT coalesce(sum(delta),0)::int FROM reloop.point_entry
         WHERE customer_id = $1 AND kind IN ('earn','adjust') AND delta > 0 AND created_at >= ${periodStartSql('month')}) AS month_earned`, [customerId]);
  return { balance: r!.balance, held: r!.held, monthEarned: r!.month_earned };
}

/** Số điểm tính từ khối lượng cân thật, sau khi áp giới hạn điểm mỗi tháng (FR-46). */
async function cappedPoints(q: Queryable, customerId: string, rawPoints: number, cfg: ReloopConfig) {
  const { monthEarned } = await pointsBalance(q, customerId);
  const room = Math.max(0, cfg.max_points_per_month - monthEarned);
  return { points: Math.min(rawPoints, room), capped: rawPoints > room };
}

export async function amountsFor(q: Queryable, measuredGrams: number) {
  const rule = await activeRule(q);
  return { points: Math.round(measuredGrams * rule.points_per_gram), reward: Math.round(measuredGrams * rule.reward_per_gram) };
}

type CreditInput = {
  submissionId: string;
  customerId: string;
  driverId: string | null;          // null = khách tự mang đến thùng: chỉ cộng điểm khách, không có thưởng tài xế
  measuredGrams: number;
  holdReason: string | null;      // khác null → tạm giữ thay vì cộng ngay
};

/**
 * Gọi trong giao dịch đóng lượt gửi. Cộng ngay khi "Khớp" và không bị gắn cờ,
 * ngược lại tạo khoản tạm giữ (FR-41).
 */
export async function creditOrHold(tx: Queryable, input: CreditInput) {
  const cfg = await getConfig(tx);
  const amt = await amountsFor(tx, input.measuredGrams);
  const points = amt.points; const reward = input.driverId ? amt.reward : 0;
  const reason = input.holdReason ?? (cfg.ledger_frozen ? 'Hệ thống đang đối soát sau khôi phục, điểm sẽ được cộng sau' : null);
  if (reason) {
    await tx.query(`INSERT INTO reloop.reward_hold (submission_id, customer_points, driver_reward, reason)
      VALUES ($1,$2,$3,$4) ON CONFLICT (submission_id) DO NOTHING`, [input.submissionId, points, reward, reason]);
    await tx.query(`UPDATE reloop.battery_submission SET status = 'on_hold', updated_at = now() WHERE submission_id = $1`, [input.submissionId]);
    await audit(tx, 'system', 'reward.held', 'battery_submission', input.submissionId, { submissionId: input.submissionId, points, reward, reason });
    return { credited: false, held: true, points, reward, reason };
  }
  const granted = await grant(tx, input.submissionId, input.customerId, input.driverId, points, reward, cfg);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'completed', updated_at = now() WHERE submission_id = $1`, [input.submissionId]);
  return { credited: true, held: false, points: granted.points, reward, reason: null, capped: granted.capped };
}

/** Ghi điểm và thưởng với khóa chống trùng. Trả về số điểm thật sự ghi (0 nếu đã ghi trước đó). */
async function grant(tx: Queryable, submissionId: string, customerId: string, driverId: string | null, points: number, reward: number, cfg: ReloopConfig) {
  const cap = await cappedPoints(tx, customerId, points, cfg);
  const p = await tx.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key, submission_id, note)
    VALUES ($1,$2,'earn',$3,$4,$5) ON CONFLICT (ref_key) DO NOTHING`,
    [customerId, cap.points, `earn:${submissionId}`, submissionId, cap.capped ? `Đã chạm giới hạn ${cfg.max_points_per_month} điểm/tháng` : null]);
  const r = driverId
    ? await tx.query(`INSERT INTO reloop.reward_entry (driver_id, amount, kind, ref_key, submission_id)
        VALUES ($1,$2,'reward',$3,$4) ON CONFLICT (ref_key) DO NOTHING`, [driverId, reward, `reward:${submissionId}`, submissionId])
    : { rowCount: 0 };
  if (p.rowCount) await audit(tx, 'system', 'points.earned', 'battery_submission', submissionId, { submissionId, points: cap.points, capped: cap.capped });
  if (r.rowCount) await audit(tx, 'system', 'reward.recorded', 'battery_submission', submissionId, { submissionId, reward });
  return { points: p.rowCount ? cap.points : 0, reward: r.rowCount ? reward : 0, capped: cap.capped };
}

/** Duyệt khoản tạm giữ: cộng đúng một lần (NFR-11). */
export async function releaseHold(tx: Queryable, submissionId: string, adminId: string | null, note: string) {
  const h = await one(tx, `SELECT h.*, s.customer_id, s.assigned_driver_id FROM reloop.reward_hold h
    JOIN reloop.battery_submission s USING (submission_id) WHERE h.submission_id = $1 FOR UPDATE OF h`, [submissionId]);
  if (!h) throw notFound('Lượt gửi không có khoản tạm giữ');
  if (h.status !== 'held') throw conflict('hold_resolved', 'Khoản tạm giữ đã được xử lý trước đó');
  const cfg = await getConfig(tx);
  const g = await grant(tx, submissionId, h.customer_id, h.assigned_driver_id, h.customer_points, h.driver_reward, cfg);
  await tx.query(`UPDATE reloop.reward_hold SET status = 'released', resolved_at = now(), resolved_by = $2, resolution_note = $3 WHERE hold_id = $1`, [h.hold_id, adminId, note]);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'completed', updated_at = now() WHERE submission_id = $1`, [submissionId]);
  await audit(tx, adminId ? `admin:${adminId}` : 'system', 'reward.released', 'battery_submission', submissionId, { submissionId, points: g.points, reward: g.reward, note }, adminId ?? undefined);
  return { customerId: h.customer_id as string, driverId: h.assigned_driver_id as string | null, points: g.points, reward: g.reward };
}

/** Hủy khoản tạm giữ: không cộng điểm và thưởng cho lượt này. */
export async function cancelHold(tx: Queryable, submissionId: string, adminId: string | null, note: string) {
  const h = await one(tx, `SELECT * FROM reloop.reward_hold WHERE submission_id = $1 FOR UPDATE`, [submissionId]);
  if (!h || h.status !== 'held') return false;
  await tx.query(`UPDATE reloop.reward_hold SET status = 'cancelled', resolved_at = now(), resolved_by = $2, resolution_note = $3 WHERE hold_id = $1`, [h.hold_id, adminId, note]);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'not_credited', updated_at = now() WHERE submission_id = $1`, [submissionId]);
  await audit(tx, adminId ? `admin:${adminId}` : 'system', 'reward.cancelled', 'battery_submission', submissionId, { submissionId, note }, adminId ?? undefined);
  return true;
}

/** Tạm giữ một lượt đã cộng? Không làm: lượt đã cộng chỉ điều chỉnh qua khiếu nại. Lượt chưa cộng thì chuyển sang tạm giữ. */
export async function holdIfNotCredited(tx: Queryable, submissionId: string, reason: string) {
  const s = await one(tx, `SELECT s.status, s.measured_grams FROM reloop.battery_submission s WHERE submission_id = $1 FOR UPDATE`, [submissionId]);
  if (!s || s.status !== 'on_hold') return false;
  await tx.query(`UPDATE reloop.reward_hold SET reason = reason || '; ' || $2 WHERE submission_id = $1 AND status = 'held'`, [submissionId, reason]);
  return true;
}

/** Điều chỉnh điểm sau khiếu nại (FR-58). ref_key theo mã khiếu nại nên duyệt lại không cộng thêm. */
export async function adjustPoints(tx: Queryable, customerId: string, delta: number, refKey: string, submissionId: string, note: string) {
  if (!delta) return 0;
  const r = await tx.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key, submission_id, note)
    VALUES ($1,$2,'adjust',$3,$4,$5) ON CONFLICT (ref_key) DO NOTHING`, [customerId, delta, refKey, submissionId, note]);
  return r.rowCount ? delta : 0;
}

/** Thu nhập tài xế theo kỳ (FR-43). */
export async function driverEarnings(q: Queryable, driverId: string, period: 'day' | 'week' | 'month') {
  const r = await one<{ total: number; grams: number; count: number; held: number; paid: number; unpaid: number }>(q, `
    SELECT
      (SELECT coalesce(sum(amount),0)::int FROM reloop.reward_entry WHERE driver_id = $1 AND created_at >= ${periodStartSql(period)}) AS total,
      (SELECT coalesce(sum(s.measured_grams),0)::int FROM reloop.reward_entry e JOIN reloop.battery_submission s USING (submission_id)
         WHERE e.driver_id = $1 AND e.kind = 'reward' AND e.created_at >= ${periodStartSql(period)}) AS grams,
      (SELECT count(*)::int FROM reloop.reward_entry WHERE driver_id = $1 AND kind = 'reward' AND created_at >= ${periodStartSql(period)}) AS count,
      (SELECT coalesce(sum(h.driver_reward),0)::int FROM reloop.reward_hold h JOIN reloop.battery_submission s USING (submission_id)
         WHERE s.assigned_driver_id = $1 AND h.status = 'held') AS held,
      (SELECT coalesce(sum(e.amount),0)::int FROM reloop.reward_entry e JOIN reloop.payout_batch p USING (payout_id)
         WHERE e.driver_id = $1 AND p.status = 'confirmed') AS paid,
      (SELECT coalesce(sum(e.amount),0)::int FROM reloop.reward_entry e LEFT JOIN reloop.payout_batch p USING (payout_id)
         WHERE e.driver_id = $1 AND (p.payout_id IS NULL OR p.status <> 'confirmed')) AS unpaid`, [driverId]);
  return r!;
}
