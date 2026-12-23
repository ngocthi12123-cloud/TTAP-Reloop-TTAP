import { many, one, type Queryable } from '../db.js';
import { audit, getConfig } from './common.js';

/**
 * FR-55: chấm điểm bất thường theo quy tắc cấu hình được (config.fraud_rules).
 * Chạy trong giao dịch đóng lượt gửi: nếu lượt vừa đóng dính cảnh báo thì bị gắn cờ và tạm giữ (FR-41).
 * Mỗi (quy tắc, đối tượng) chỉ có một cảnh báo đang mở; cảnh báo mới cập nhật điểm và bằng chứng.
 */
export type FraudHit = { code: string; rule: string; score: number };

export async function evaluateFraud(tx: Queryable, submissionId: string): Promise<FraudHit[]> {
  const cfg = await getConfig(tx);
  const rules = cfg.fraud_rules;
  const s = await one(tx, `SELECT submission_id, customer_id, assigned_driver_id AS driver_id FROM reloop.battery_submission WHERE submission_id = $1`, [submissionId]);
  if (!s) return [];
  const hits: FraudHit[] = [];

  // R1, R2 chỉ áp cho lượt có tài xế (khách tự mang đến thùng thì bỏ qua)
  if (s.driver_id) {
  // R1. Tài xế có nhiều lượt lệch cân lớn trong N ngày
  const wm = rules.weight_mismatch;
  const mism = await many(tx, `SELECT submission_id, code, estimated_grams, measured_grams, deviation_pct FROM reloop.battery_submission
    WHERE assigned_driver_id = $1 AND deviation_pct > $2 AND closed_at >= now() - make_interval(days => $3) ORDER BY closed_at`,
    [s.driver_id, wm.deviationPct, wm.days]);
  if (mism.length >= wm.minCount && mism.some((m) => m.submission_id === submissionId)) {
    hits.push(await raise(tx, 'weight_mismatch', 'driver', s.driver_id, Math.min(100, 50 + mism.length * 8),
      { title: 'Lệch cân lặp lại', count: mism.length, days: wm.days, samples: mism.map((m) => ({ code: m.code, estimated: m.estimated_grams, measured: m.measured_grams, deviationPct: m.deviation_pct })) },
      mism.map((m) => m.submission_id)));
  }

  // R2. Cùng một cặp khách – tài xế lặp lại nhiều lần
  const rp = rules.repeated_pair;
  const pair = await many(tx, `SELECT submission_id, code FROM reloop.battery_submission
    WHERE customer_id = $1 AND assigned_driver_id = $2 AND closed_at >= now() - make_interval(days => $3)`, [s.customer_id, s.driver_id, rp.days]);
  if (pair.length >= rp.minCount) {
    hits.push(await raise(tx, 'repeated_pair', 'driver', s.driver_id, Math.min(100, 40 + pair.length * 3),
      { title: 'Khách và tài xế lặp lại', count: pair.length, days: rp.days, customerId: s.customer_id, codes: pair.map((p) => p.code) },
      pair.map((p) => p.submission_id)));
  }
  }

  // R3. Một khách tạo dồn dập nhiều lượt trong thời gian ngắn
  const bs = rules.burst_submissions;
  const burst = await many(tx, `SELECT submission_id, code FROM reloop.battery_submission
    WHERE customer_id = $1 AND created_at >= now() - make_interval(hours => $2) AND status NOT IN ('cancelled','draft','held')`, [s.customer_id, bs.hours]);
  if (burst.length >= bs.minCount) {
    hits.push(await raise(tx, 'burst_submissions', 'customer', s.customer_id, Math.min(100, 40 + burst.length * 5),
      { title: 'Nhiều lượt gửi trong thời gian ngắn', count: burst.length, hours: bs.hours, codes: burst.map((b) => b.code) },
      burst.map((b) => b.submission_id)));
  }

  if (hits.length) await tx.query('UPDATE reloop.battery_submission SET flagged = true WHERE submission_id = $1', [submissionId]);
  return hits;
}

async function raise(tx: Queryable, rule: string, subjectType: 'driver' | 'customer', subjectId: string, score: number, evidence: Record<string, unknown>, submissionIds: string[]): Promise<FraudHit> {
  const open = await one(tx, `SELECT alert_id, code FROM reloop.fraud_alert WHERE rule = $1 AND subject_type = $2 AND subject_id = $3 AND status = 'open' FOR UPDATE`,
    [rule, subjectType, subjectId]);
  if (open) {
    await tx.query(`UPDATE reloop.fraud_alert SET score = greatest(score, $2), evidence = $3, submission_ids = $4 WHERE alert_id = $1`,
      [open.alert_id, score, JSON.stringify(evidence), submissionIds]);
    return { code: open.code, rule, score };
  }
  const a = await one(tx, `INSERT INTO reloop.fraud_alert (code, rule, subject_type, subject_id, score, evidence, submission_ids)
    VALUES ('GL-' || reloop.code_suffix(nextval('reloop.fraud_code_seq')), $1,$2,$3,$4,$5,$6) RETURNING alert_id, code`,
    [rule, subjectType, subjectId, score, JSON.stringify(evidence), submissionIds]);
  await audit(tx, 'system', 'fraud.alert_raised', 'fraud_alert', a.alert_id, { code: a.code, rule, score, submissionIds });
  return { code: a.code, rule, score };
}
