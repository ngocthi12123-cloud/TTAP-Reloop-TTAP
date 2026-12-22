import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { signBin } from '../src/reloop/bin.routes.js';
import { scan, SEED, type Harness } from './helpers.js';

/** Hỗ trợ kiểm thử GĐ3: ký bản tin của thùng, tạo lượt đã nhận, thả và cân. */
export const BT03 = { lat: 10.7950, lng: 106.7218 };

export async function binCall(h: Harness, binId: string, method: 'POST', path: string, body: unknown = {}) {
  const raw = JSON.stringify(body);
  const s = signBin(`dev-bin-secret-${binId}`, method, path, raw);
  const r = await h.app.inject({ method, url: path, payload: raw, headers: { 'content-type': 'application/json', 'x-bin-id': binId, 'x-timestamp': s.ts, 'x-signature': s.signature } });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}

/** Tạo n lượt gửi của n khách khác nhau, Hùng đã quét nhận (trạng thái "Tài xế đã nhận pin"). */
export async function pickedUp(h: Harness, hung: string, n: number, grams = 120) {
  const driver = (await h.db.query('SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [SEED.driverHung.id])).rows[0].driver_id;
  const out: { id: string; code: string; tag: string; customerId: string }[] = [];
  for (let i = 0; i < n; i++) {
    const tag = `TAG-T${i}${randomUUID().slice(0, 4).toUpperCase()}`;
    await h.db.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, activated_at) VALUES ($1,$2,'empty',now())`, [driver, tag]);
    const c = await h.db.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at) VALUES ($1, now()) RETURNING customer_id`, [`ext-${randomUUID()}`]);
    const t = await h.db.query(`INSERT INTO reloop.trip (external_trip_id, customer_id, driver_id, trip_status) VALUES ($1,$2,$3,'assigned') RETURNING trip_id`, [`V-S${i}-${randomUUID().slice(0, 6)}`, c.rows[0].customer_id, driver]);
    const code = `S-T${i}-${randomUUID().slice(0, 4)}`;
    const s = await h.db.query(`INSERT INTO reloop.battery_submission (code, customer_id, trip_id, status, safety_confirmed, estimated_grams, estimated_points, assigned_driver_id)
      VALUES ($1,$2,$3,'waiting_driver',true,$4,$5,$6) RETURNING submission_id`, [code, c.rows[0].customer_id, t.rows[0].trip_id, grams, grams * 2, driver]);
    await h.db.query(`INSERT INTO reloop.submission_detail VALUES ($1,'AA',$2)`, [s.rows[0].submission_id, Math.max(1, Math.round(grams / 25))]);
    const r = await h.call('POST', '/reloop/v1/driver/scans', hung, scan(tag, s.rows[0].submission_id));
    expect(r.body.result).toBe('accepted');
    out.push({ id: s.rows[0].submission_id, code, tag, customerId: c.rows[0].customer_id });
  }
  return out;
}

export async function depositAndWeigh(h: Harness, hung: string, bag: { tag: string }, grams: number, binId = 'BIN-BT03', at = BT03) {
  const sess = await h.call('POST', '/reloop/v1/driver/deposit-sessions', hung, { binQr: binId, ...at });
  expect(sess.status).toBe(201);
  const cmd = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, hung, { qrCode: bag.tag, clientRequestId: randomUUID() });
  expect(cmd.status).toBe(200);
  const pulled = await binCall(h, binId, 'POST', '/bins/v1/commands/pull');
  expect(pulled.body.commands.map((c: any) => c.code)).toContain(cmd.body.code);
  await binCall(h, binId, 'POST', `/bins/v1/commands/${cmd.body.code}/ack`, { opened: true });
  const w = await binCall(h, binId, 'POST', '/bins/v1/weights', { messageId: `W-${randomUUID()}`, commandCode: cmd.body.code, qrCode: bag.tag, grams, measuredAt: new Date().toISOString() });
  return { session: sess.body, command: cmd.body, weight: w.body };
}

