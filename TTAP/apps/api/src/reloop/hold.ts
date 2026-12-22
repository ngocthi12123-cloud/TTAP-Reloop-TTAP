import { one, withTx, type Db, type Queryable } from '../db.js';
import { audit } from './common.js';

export type HeldSubmission = { submissionId: string; code: string; totalCount: number; customerExt: string };

/**
 * Chuyển lượt gửi đang "Chờ tài xế nhận" của một chuyến về "Chờ ghép".
 * Dùng khi tài xế của chuyến không nhận được pin: không ai trong bán kính, tài xế tắt nhận pin,
 * hết túi thu gom... Lượt gửi rời chuyến đó và tự gắn vào lần đặt xe sau của khách.
 */
export async function holdSubmission(db: Db, externalTripId: string, reason: string, actor: string): Promise<HeldSubmission | null> {
  return withTx(db, async (tx) => {
    const row = await one(tx, `SELECT s.submission_id FROM reloop.battery_submission s JOIN reloop.trip t ON t.trip_id = s.trip_id
      WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver' FOR UPDATE OF s`, [externalTripId]);
    if (!row) return null;
    return holdById(tx, row.submission_id, externalTripId, reason, actor);
  });
}

/** Phần dùng chung, chạy trong giao dịch đã khóa dòng lượt gửi. */
export async function holdById(tx: Queryable, submissionId: string, externalTripId: string, reason: string, actor: string): Promise<HeldSubmission> {
  const s = await one(tx, `SELECT s.submission_id, s.code, s.trip_id, c.external_customer_id,
      (SELECT coalesce(sum(quantity),0)::int FROM reloop.submission_detail d WHERE d.submission_id = s.submission_id) AS total
    FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.submission_id = $1`, [submissionId]);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'held', trip_id = NULL, assigned_driver_id = NULL,
      held_at = now(), held_reason = $2, held_trip_id = $3, held_count = held_count + 1, version = version + 1, updated_at = now()
    WHERE submission_id = $1`, [submissionId, reason, externalTripId]);
  if (s.trip_id) await tx.query(`UPDATE reloop.trip SET trip_status = 'no_eligible_driver' WHERE trip_id = $1`, [s.trip_id]);
  await audit(tx, actor, 'submission.held', 'battery_submission', submissionId, { externalTripId, reason });
  return { submissionId, code: s.code, totalCount: s.total, customerExt: s.external_customer_id };
}
