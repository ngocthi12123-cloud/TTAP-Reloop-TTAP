import { randomUUID } from 'node:crypto';
import { many, one, type Queryable } from '../db.js';
import { distanceKm } from '../lib/geo.js';
import { audit } from './common.js';

/** Tạo lô tem QR cho tài xế; tem ở trạng thái "Chưa kích hoạt" tới khi tài xế quét kích hoạt (FR-17, 53). */
export async function issueBatch(tx: Queryable, driverId: string, count: number, issuePoint: string, adminId: string) {
  const n = await one<{ n: number }>(tx, 'SELECT count(*)::int + 1 AS n FROM reloop.tag_batch');
  const code = `L-${new Date().toISOString().slice(5, 10).replace('-', '')}-${String(n!.n).padStart(2, '0')}`;
  const batch = await one(tx, 'INSERT INTO reloop.tag_batch (code, driver_id, issue_point, issued_by) VALUES ($1,$2,$3,$4) RETURNING batch_id, issued_at',
    [code, driverId, issuePoint, adminId]);
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const qr = `TAG-${randomUUID().slice(0, 8).toUpperCase()}`;
    await tx.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, batch_id) VALUES ($1,$2,'issued',$3)`, [driverId, qr, batch.batch_id]);
    codes.push(qr);
  }
  await audit(tx, `admin:${adminId}`, 'tag_batch.issued', 'tag_batch', batch.batch_id, { count, issuePoint }, adminId);
  return { batchId: batch.batch_id as string, batchCode: code, issuedAt: batch.issued_at, qrCodes: codes };
}

export const BAG_STATUS: Record<string, string> = {
  pending: 'Chờ duyệt', ready: 'Sẵn sàng, đến lấy túi', collected: 'Đã nhận túi', rejected: 'Bị từ chối', cancelled: 'Đã hủy'
};

const SELECT = `SELECT r.*, p.name AS point_name, p.address AS point_address, p.lat AS point_lat, p.lng AS point_lng, p.open_hours, p.phone AS point_phone,
    b.code AS batch_code, d.external_driver_id,
    (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.batch_id = r.batch_id AND t.status <> 'issued') AS activated,
    (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.driver_id = r.driver_id AND t.status = 'empty') AS empty_tags
  FROM reloop.bag_request r JOIN reloop.issue_point p USING (point_id) JOIN reloop.driver d ON d.driver_id = r.driver_id
  LEFT JOIN reloop.tag_batch b ON b.batch_id = r.batch_id`;

export function bagRequestDto(r: any) {
  return {
    id: r.request_id, code: r.code, quantity: r.quantity, approvedQty: r.approved_qty, note: r.note,
    status: r.status, statusLabel: BAG_STATUS[r.status], rejectReason: r.reject_reason, readyUntil: r.ready_until,
    batchCode: r.batch_code ?? null, activated: r.activated ?? 0, emptyTags: r.empty_tags ?? 0, externalDriverId: r.external_driver_id,
    createdAt: r.created_at, reviewedAt: r.reviewed_at, collectedAt: r.collected_at,
    point: { id: r.point_id, name: r.point_name, address: r.point_address, lat: r.point_lat, lng: r.point_lng, openHours: r.open_hours, phone: r.point_phone }
  };
}

export async function listBagRequests(q: Queryable, where: string, params: unknown[], limit = 50) {
  return (await many(q, `${SELECT} WHERE ${where} ORDER BY r.created_at DESC LIMIT ${limit}`, params)).map(bagRequestDto);
}

export async function getBagRequest(q: Queryable, id: string) {
  const r = await one(q, `${SELECT} WHERE r.request_id = $1`, [id]);
  return r ? bagRequestDto(r) : null;
}

export async function issuePoints(q: Queryable, at?: { lat: number; lng: number }) {
  const rows = await many(q, 'SELECT * FROM reloop.issue_point WHERE active ORDER BY name');
  return rows
    .map((p) => ({ id: p.point_id, name: p.name, address: p.address, lat: p.lat, lng: p.lng, openHours: p.open_hours, phone: p.phone,
      distanceM: at ? Math.round(distanceKm(at, p) * 1000) : null }))
    .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
}
