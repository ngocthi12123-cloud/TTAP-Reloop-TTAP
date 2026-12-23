import { many, one, type Queryable } from '../db.js';
import { audit, getConfig } from './common.js';

export const ORDER_STATUS: Record<string, string> = { sent: 'Đã báo, chờ đơn vị nhận', accepted: 'Đơn vị đã nhận lệnh', collected: 'Đã thu gom', cancelled: 'Đã hủy' };

const SELECT = `SELECT o.*, b.name AS bin_name, b.qr_code, b.lat, b.lng, b.open_from, b.open_to, b.fill_grams, b.capacity_grams,
    c.name AS collector_name, c.phone AS collector_phone
  FROM reloop.collection_order o JOIN reloop.bin b USING (bin_id) JOIN reloop.collector c USING (collector_id)`;

export function orderDto(o: any) {
  return {
    id: o.order_id, code: o.code, status: o.status, statusLabel: ORDER_STATUS[o.status], trigger: o.trigger,
    fillPctAt: o.fill_pct_at, fillGramsAt: o.fill_grams_at, note: o.note,
    createdAt: o.created_at, acceptedAt: o.accepted_at, collectedAt: o.collected_at, collectedGrams: o.collected_grams,
    bin: { id: o.bin_id, name: o.bin_name, lat: o.lat, lng: o.lng, openHours: o.open_from ? `${String(o.open_from).slice(0, 5)}–${String(o.open_to).slice(0, 5)}` : '24/7',
      fillGrams: o.fill_grams, capacityGrams: o.capacity_grams, fillPct: Math.min(100, Math.round((o.fill_grams / o.capacity_grams) * 100)) },
    collector: { id: o.collector_id, name: o.collector_name, phone: o.collector_phone }
  };
}

export async function listOrders(q: Queryable, where: string, params: unknown[], limit = 100) {
  return (await many(q, `${SELECT} WHERE ${where} ORDER BY o.created_at DESC LIMIT ${limit}`, params)).map(orderDto);
}
export async function getOrder(q: Queryable, id: string) {
  const o = await one(q, `${SELECT} WHERE o.order_id = $1`, [id]);
  return o ? orderDto(o) : null;
}

/** Đơn vị phụ trách thùng: ưu tiên đơn vị có khu vực chứa thùng, không có thì đơn vị đầu tiên đang hoạt động. */
async function pickCollector(q: Queryable, binId: string) {
  const b = await one(q, 'SELECT lat, lng FROM reloop.bin WHERE bin_id = $1', [binId]);
  const areas = b ? (await many(q, `SELECT area_id FROM reloop.service_area
    WHERE active AND 6371 * 2 * asin(sqrt(power(sin(radians(center_lat - $1) / 2), 2) + cos(radians($1)) * cos(radians(center_lat)) * power(sin(radians(center_lng - $2) / 2), 2))) <= radius_km`, [b.lat, b.lng])).map((a) => a.area_id) : [];
  return one(q, `SELECT collector_id FROM reloop.collector WHERE active ORDER BY (areas && $1::text[]) DESC, (areas = '{}') DESC, collector_id LIMIT 1`, [areas]);
}

/**
 * Tạo lệnh thu gom cho thùng (nếu chưa có lệnh đang mở).
 * trigger 'auto': thùng vừa vượt ngưỡng gần đầy sau khi cân; 'admin': quản trị bấm "Báo thu gom".
 */
export async function createOrder(q: Queryable, binId: string, opts: { trigger: 'auto' | 'admin'; collectorId?: string; note?: string; adminId?: string }) {
  const open = await one(q, `SELECT order_id FROM reloop.collection_order WHERE bin_id = $1 AND status IN ('sent','accepted')`, [binId]);
  if (open) return { created: false, orderId: open.order_id as string };
  const c = opts.collectorId ? { collector_id: opts.collectorId } : await pickCollector(q, binId);
  if (!c) return { created: false, orderId: null };
  const b = await one(q, 'SELECT fill_grams, capacity_grams FROM reloop.bin WHERE bin_id = $1', [binId]);
  const o = await one(q, `INSERT INTO reloop.collection_order (code, bin_id, collector_id, trigger, fill_grams_at, fill_pct_at, note, created_by)
    VALUES ('TG-' || reloop.code_suffix(nextval('reloop.collection_seq')), $1, $2, $3, $4, $5, $6, $7) RETURNING order_id, code`,
    [binId, c.collector_id, opts.trigger, b.fill_grams, Math.min(100, Math.round((b.fill_grams / b.capacity_grams) * 100)), opts.note ?? null, opts.adminId ?? null]);
  await audit(q, opts.adminId ? `admin:${opts.adminId}` : 'system', 'collection.ordered', 'bin', binId, { code: o.code, trigger: opts.trigger, collectorId: c.collector_id }, opts.adminId);
  return { created: true, orderId: o.order_id as string, code: o.code as string };
}

/** Sau khi thùng cân xong: vượt ngưỡng gần đầy thì tự tạo lệnh thu gom. */
export async function autoOrderIfNearFull(q: Queryable, binId: string, fillAfter: number, capacity: number) {
  const cfg = await getConfig(q);
  if ((fillAfter / capacity) * 100 < cfg.bin_near_full_pct) return null;
  return createOrder(q, binId, { trigger: 'auto' });
}
