import { z } from 'zod';
import { many, type Queryable } from '../db.js';
import { unprocessable } from '../lib/errors.js';
import { activeRule, getConfig, HAZARD_LABEL } from './common.js';

export const itemsSchema = z.array(z.object({
  batteryTypeId: z.string().min(1),
  quantity: z.number().int().min(0).max(999)
})).max(20);

export const hazardsSchema = z.array(z.enum(['swollen', 'leaking', 'lead_acid', 'ev_battery'])).default([]);

export type Blocked = { code: 'hazardous_battery' | 'over_safety_limit' | 'empty_declaration'; message: string };

export type Evaluation = {
  items: { batteryTypeId: string; typeName: string; quantity: number; unitWeight: number }[];
  totalCount: number;
  estimatedGrams: number;
  estimatedPoints: number;
  maxPerSubmission: number;
  blocked: Blocked | null;
};

/**
 * Đánh giá một khai báo (FR-06, 07, 08, 10):
 * chặn pin nguy hiểm, chặn vượt ngưỡng an toàn, ước tính khối lượng và điểm dự kiến.
 */
export async function evaluateDeclaration(q: Queryable, rawItems: z.infer<typeof itemsSchema>, hazards: string[]): Promise<Evaluation> {
  const cfg = await getConfig(q);
  const types = await many<{ battery_type_id: string; type_name: string; unit_weight: number; accepted: boolean }>(
    q, 'SELECT battery_type_id, type_name, unit_weight, accepted FROM reloop.battery_type');
  const byId = new Map(types.map((t) => [t.battery_type_id, t]));

  const merged = new Map<string, number>();
  for (const it of rawItems) {
    if (it.quantity === 0) continue;
    const t = byId.get(it.batteryTypeId);
    if (!t || !t.accepted) throw unprocessable('unknown_battery_type', `Loại pin "${it.batteryTypeId}" không có trong danh mục`);
    merged.set(it.batteryTypeId, (merged.get(it.batteryTypeId) ?? 0) + it.quantity);
  }
  const items = [...merged].map(([id, quantity]) => {
    const t = byId.get(id)!;
    return { batteryTypeId: id, typeName: t.type_name, quantity, unitWeight: t.unit_weight };
  });
  const totalCount = items.reduce((a, i) => a + i.quantity, 0);
  const estimatedGrams = items.reduce((a, i) => a + i.quantity * i.unitWeight, 0);
  const rule = await activeRule(q);
  const estimatedPoints = Math.round(estimatedGrams * rule.points_per_gram);

  let blocked: Blocked | null = null;
  const bad = hazards.filter((h) => cfg.blocked_hazards.includes(h));
  if (bad.length) {
    blocked = {
      code: 'hazardous_battery',
      message: `${bad.map((h) => HAZARD_LABEL[h] ?? h).join(', ')}: không gửi qua tài xế được. Hãy mang tới điểm thu hồi chất thải nguy hại.`
    };
  } else if (totalCount > cfg.max_batteries_per_submission) {
    blocked = { code: 'over_safety_limit', message: `Mỗi lượt tối đa ${cfg.max_batteries_per_submission} viên. Hãy giảm số viên.` };
  } else if (totalCount === 0) {
    blocked = { code: 'empty_declaration', message: 'Chọn ít nhất 1 viên pin' };
  }
  return { items, totalCount, estimatedGrams, estimatedPoints, maxPerSubmission: cfg.max_batteries_per_submission, blocked };
}
