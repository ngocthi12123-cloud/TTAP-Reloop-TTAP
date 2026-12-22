import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { Db } from '../db.js';
import { one } from '../db.js';
import { signReloopToken } from '../lib/tokens.js';
import { signBin } from './bin.routes.js';
import { remindOverdue } from './deposit.js';
import { makeNotifier } from './notify.js';

/**
 * Việc chạy định kỳ khi chạy máy chủ:
 *  - FR-32: nhắc tài xế thả pin quá hạn (5 phút/lần)
 *  - NFR-04: mỗi phút tự kiểm tra 4 dịch vụ bằng dữ liệu thử tách biệt (tài khoản monitor-*, thùng BIN-MON)
 */
export const MONITOR = { customerExt: 'monitor-customer', driverExt: 'monitor-driver', binId: 'BIN-MON' };

export async function runHealthChecks(app: FastifyInstance, db: Db) {
  const c = await one(db, 'SELECT customer_id FROM reloop.customer WHERE external_customer_id = $1', [MONITOR.customerExt]);
  const d = await one(db, 'SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [MONITOR.driverExt]);
  const bin = await one(db, 'SELECT device_secret FROM reloop.bin WHERE bin_id = $1', [MONITOR.binId]);
  if (!c || !d || !bin) return [];
  const ct = await signReloopToken({ sub: c.customer_id, role: 'customer', ext: MONITOR.customerExt });
  const dt = await signReloopToken({ sub: d.driver_id, role: 'driver', ext: MONITOR.driverExt });
  const call = (method: 'GET' | 'POST', url: string, token?: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers } });

  const checks: [string, () => Promise<boolean>][] = [
    ['create_submission', async () => {
      const r = await call('POST', '/reloop/v1/submissions', ct, { items: [{ batteryTypeId: 'AAA', quantity: 1 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } });
      if (r.statusCode !== 201) return false;
      const cancel = await call('POST', `/reloop/v1/submissions/${r.json().id}/cancel`, ct);
      return cancel.statusCode === 200;
    }],
    ['verify_tag', async () => {
      const r = await call('POST', '/reloop/v1/driver/scans', dt, { clientScanId: `mon-${randomUUID()}`, qrCode: 'TAG-MONITOR', submissionId: randomUUID(), scannedAt: new Date().toISOString() });
      return r.statusCode === 200 && r.json().reason === 'tag_not_found';
    }],
    ['receive_weight', async () => {
      const body = JSON.stringify({ messageId: 'MON-HEALTH-0001', commandCode: 'CMD-MON', qrCode: 'TAG-MONITOR', grams: 1, measuredAt: new Date().toISOString() });
      const s = signBin(bin.device_secret, 'POST', '/bins/v1/weights', body);
      const r = await app.inject({ method: 'POST', url: '/bins/v1/weights', payload: body, headers: { 'content-type': 'application/json', 'x-bin-id': MONITOR.binId, 'x-timestamp': s.ts, 'x-signature': s.signature } });
      return r.statusCode === 200 && ['duplicate', 'rejected'].includes(r.json().result);
    }],
    ['points_balance', async () => {
      const r = await call('GET', '/reloop/v1/me', ct);
      return r.statusCode === 200 && typeof r.json().pointsBalance === 'number';
    }]
  ];
  const out = [];
  for (const [service, fn] of checks) {
    const t0 = Date.now();
    let ok = false;
    try { ok = await fn(); } catch { ok = false; }
    const ms = Date.now() - t0;
    const pass = ok && ms <= 5000;
    await db.query('INSERT INTO reloop.health_check (service, ok, ms) VALUES ($1,$2,$3)', [service, pass, ms]);
    out.push({ service, ok: pass, ms });
  }
  return out;
}

export function startJobs(app: FastifyInstance, db: Db, opts: { monitor: boolean }) {
  const notify = makeNotifier(app);
  const timers = [
    setInterval(() => { remindOverdue(db, notify).catch((e) => app.log.warn({ e }, 'Nhắc túi quá hạn lỗi')); }, 5 * 60_000)
  ];
  if (opts.monitor) timers.push(setInterval(() => { runHealthChecks(app, db).catch((e) => app.log.warn({ e }, 'Giám sát lỗi')); }, 60_000));
  app.addHook('onClose', async () => { timers.forEach(clearInterval); });
}
