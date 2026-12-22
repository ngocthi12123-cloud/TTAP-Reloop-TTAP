import { one, type Queryable } from '../db.js';
import { getConfig } from './common.js';
import { gradeQuiz } from './quiz.js';

export type Eligibility = {
  eligible: boolean;
  checks: { enrolled: boolean; acceptingPins: boolean; hasEmptyTag: boolean; certValid: boolean; withinLoad: boolean };
  emptyTags: number;
  loadGrams: number;
  maxGrams: number;
  programStatus: string | null;
  certExpiresAt: Date | null;
  /** Bài kiểm tra an toàn: điểm, mức đạt, câu sai (chỉ hiện sau khi quản trị đã xem) và ghi chú của quản trị */
  quiz: { score: number | null; total: number | null; passScore: number; submittedAt: Date | null; wrong: number[]; reviewNote: string | null };
  /** Câu giải thích ngắn khi chưa đủ điều kiện (hiện cho khách và tài xế) */
  reason: string | null;
};

/** Lý do đầu tiên khiến tài xế không nhận được pin, theo thứ tự tài xế dễ hiểu nhất. */
export function ineligibleReason(c: Eligibility['checks']): string | null {
  if (!c.enrolled) return 'Tài xế không tham gia chương trình ReLoop';
  if (!c.acceptingPins) return 'Tài xế đã tắt nhận pin trong ca';
  if (!c.hasEmptyTag) return 'Tài xế đã hết túi thu gom';
  if (!c.withinLoad) return 'Xe tài xế đã chở đủ tải pin';
  if (!c.certValid) return 'Chứng nhận an toàn của tài xế đã hết hạn';
  return null;
}

/**
 * FR-22: tài xế đủ điều kiện khi đang tham gia chương trình, đã bật nhận pin,
 * còn túi trống và chứng nhận an toàn còn hạn. Thêm điều kiện tải trọng (FR-25)
 * nếu biết khối lượng của lượt gửi sắp nhận.
 */
export async function driverEligibility(q: Queryable, driverId: string, extraGrams = 0): Promise<Eligibility> {
  const cfg = await getConfig(q);
  const p = await one(q, `
    SELECT d.status AS driver_status, p.status, p.accepting_pins, p.cert_expires_at, p.quiz_score, p.quiz_total, p.quiz_answers, p.quiz_submitted_at, p.review_note,
      (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.driver_id = d.driver_id AND t.status = 'empty') AS empty_tags,
      (SELECT coalesce(sum(s.estimated_grams),0)::int FROM reloop.battery_submission s
        WHERE s.assigned_driver_id = d.driver_id AND s.status = 'picked_up') AS load_grams
    FROM reloop.driver d LEFT JOIN reloop.driver_program p ON p.driver_id = d.driver_id
    WHERE d.driver_id = $1`, [driverId]);
  const checks = {
    enrolled: !!p && p.driver_status === 'active' && p.status === 'active',
    acceptingPins: !!p?.accepting_pins,
    hasEmptyTag: (p?.empty_tags ?? 0) > 0,
    certValid: !!p?.cert_expires_at && new Date(p.cert_expires_at) > new Date(),
    withinLoad: (p?.load_grams ?? 0) + extraGrams <= cfg.max_vehicle_grams
  };
  return {
    eligible: Object.values(checks).every(Boolean),
    checks,
    emptyTags: p?.empty_tags ?? 0,
    loadGrams: p?.load_grams ?? 0,
    maxGrams: cfg.max_vehicle_grams,
    programStatus: p?.status ?? null,
    certExpiresAt: p?.cert_expires_at ?? null,
    quiz: {
      score: p?.quiz_score ?? null, total: p?.quiz_total ?? null, passScore: cfg.quiz_pass_score, submittedAt: p?.quiz_submitted_at ?? null,
      wrong: ['rejected', 'active'].includes(p?.status) && p?.quiz_answers ? gradeQuiz(p.quiz_answers).items.filter((x) => !x.isCorrect).map((x) => x.index + 1) : [],
      reviewNote: p?.review_note ?? null
    },
    reason: ineligibleReason(checks)
  };
}
