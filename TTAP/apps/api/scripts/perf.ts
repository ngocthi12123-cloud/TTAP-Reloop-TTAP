/**
 * Đo hiệu năng và chịu tải theo NFR-01, 02, 03 (điều kiện đo ở trang 4 tài liệu NFR).
 *
 *   npm run perf                       # NFR-01, 02: mỗi thao tác 200 mẫu, tính p95
 *   npm run load -- --minutes 30       # NFR-03: 100 người dùng, tổng 10 yêu cầu/giây trong 30 phút
 *   thêm --rtt 100                     # cộng thời gian khứ hồi mạng mô phỏng (ms) vào mỗi mẫu
 *
 * Chạy trên CSDL riêng reloop_perf (tự tạo, tự xóa dữ liệu), máy chủ HTTP thật ở cổng 4100.
 * Thùng và TTAP được mô phỏng trong cùng tiến trình. Không đụng dữ liệu dev.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { createPool } from '../src/db.js';
import { resetDatabase } from '../src/migrate.js';
import { seed } from '../src/seed.js';
import { signReloopToken } from '../src/lib/tokens.js';
import { signBin } from '../src/reloop/bin.routes.js';

const args = process.argv.slice(2);
const flag = (n: string, d: number) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const MODE = args.includes('load') ? 'load' : 'perf';
const RTT = flag('rtt', 0);
const MINUTES = flag('minutes', 30);
const SAMPLES = flag('samples', 200);
const PORT = 4100;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const perfUrl = process.env.PERF_DATABASE_URL ?? config.databaseUrl.replace(/\/[^/?]+(\?|$)/, '/reloop_perf$1');
async function ensureDb(url: string) {
  const u = new URL(url); const name = u.pathname.slice(1); u.pathname = '/postgres';
  const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
  try { if (!(await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount) await c.query(`CREATE DATABASE "${name}"`); } finally { await c.end(); }
}

type Sample = { ms: number; ok: boolean; status: number };
async function timed(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}): Promise<Sample & { json: any }> {
  const t0 = performance.now();
  try {
    const res = await fetch(BASE + path, { method, signal: AbortSignal.timeout(5000),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    const ms = performance.now() - t0 + RTT;
    // Lỗi kỹ thuật: 5xx, mất phản hồi, chờ quá 5 giây. Từ chối đúng quy tắc nghiệp vụ (4xx) không tính là lỗi.
    return { ms, ok: res.status < 500 && ms <= 5000, status: res.status, json };
  } catch {
    return { ms: performance.now() - t0 + RTT, ok: false, status: 0, json: null };
  }
}
const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)] ?? 0; };

async function main() {
  await ensureDb(perfUrl);
  const db = createPool(perfUrl);
  await resetDatabase(db);
  await seed(db);
  await db.query(`UPDATE reloop.config SET value = '100000' WHERE key IN ('max_submissions_per_month','max_points_per_month')`);
  await db.query(`UPDATE reloop.config SET value = '1000000' WHERE key = 'max_vehicle_grams'`);
  const app = await buildApp({ db });
  await app.listen({ port: PORT, host: '127.0.0.1' });

  // Dữ liệu thử: 400 khách đã đồng ý điều khoản, 1 tài xế đủ điều kiện có nhiều túi trống
  const N = Math.max(400, SAMPLES * 2);
  const customers: { id: string; token: string }[] = [];
  for (let i = 0; i < N; i++) {
    const r = await db.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at, terms_version) VALUES ($1, now(), 'v1-2026-12') RETURNING customer_id`, [`perf-${i}`]);
    customers.push({ id: r.rows[0].customer_id, token: await signReloopToken({ sub: r.rows[0].customer_id, role: 'customer', ext: `perf-${i}` }) });
  }
  const drv = (await db.query(`SELECT driver_id FROM reloop.driver WHERE external_driver_id = '22222222-2222-4222-8222-000000000001'`)).rows[0].driver_id;
  const driverToken = await signReloopToken({ sub: drv, role: 'driver', ext: 'perf-driver' });
  const tags: string[] = [];
  for (let i = 0; i < N; i++) { const t = `TAG-P${String(i).padStart(5, '0')}`; tags.push(t); await db.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, activated_at) VALUES ($1,$2,'empty',now())`, [drv, t]); }
  const body = (q = 4) => ({ items: [{ batteryTypeId: 'AA', quantity: q }, { batteryTypeId: 'AAA', quantity: 2 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } });
  /** lượt gửi đang chờ tài xế nhận, để đo xác thực mã QR */
  async function waitingFor(c: { id: string }) {
    const s = await db.query(`INSERT INTO reloop.battery_submission (code, customer_id, status, safety_confirmed, estimated_grams, estimated_points, assigned_driver_id)
      VALUES ($1,$2,'waiting_driver',true,120,240,$3) RETURNING submission_id`, [`S-P-${randomUUID().slice(0, 8)}`, c.id, drv]);
    await db.query(`INSERT INTO reloop.submission_detail VALUES ($1,'AA',4)`, [s.rows[0].submission_id]);
    return s.rows[0].submission_id as string;
  }

  if (MODE === 'perf') {
    const res: Record<string, number[]> = { 'Ước tính điểm': [], 'Tạo lượt gửi': [], 'Sửa lượt gửi': [], 'Hủy lượt gửi': [], 'Xem số dư': [], 'Xác thực mã QR túi': [], 'Xác thực mã QR thùng': [] };
    const errors: Record<string, number> = {};
    const rec = (k: string, s: Sample) => { res[k].push(s.ms); if (!s.ok) errors[k] = (errors[k] ?? 0) + 1; };
    for (let i = 0; i < SAMPLES; i++) {
      const c = customers[i];
      rec('Ước tính điểm', await timed('POST', '/reloop/v1/estimate', c.token, { items: body().items, hazards: [] }));
      const cr = await timed('POST', '/reloop/v1/submissions', c.token, body()); rec('Tạo lượt gửi', cr);
      const ed = await timed('PATCH', `/reloop/v1/submissions/${cr.json?.id}`, c.token, { ...body(5), version: cr.json?.version }); rec('Sửa lượt gửi', ed);
      rec('Hủy lượt gửi', await timed('POST', `/reloop/v1/submissions/${cr.json?.id}/cancel`, c.token));
      rec('Xem số dư', await timed('GET', '/reloop/v1/me', c.token));
      const sid = await waitingFor(customers[SAMPLES + i]);
      rec('Xác thực mã QR túi', await timed('POST', '/reloop/v1/driver/scans', driverToken, { clientScanId: randomUUID(), qrCode: tags[i], submissionId: sid, scannedAt: new Date().toISOString(), lat: 10.77, lng: 106.70 }));
      rec('Xác thực mã QR thùng', await timed('POST', '/reloop/v1/driver/deposit-sessions', driverToken, { binQr: 'BIN-BT03', lat: 10.7950, lng: 106.7218 }));
    }
    console.log(`\nNFR-01 / NFR-02 · ${SAMPLES} mẫu mỗi thao tác${RTT ? ` · cộng ${RTT} ms khứ hồi` : ''}`);
    console.log('Thao tác'.padEnd(26), 'p50 ms'.padStart(8), 'p95 ms'.padStart(8), 'Ngưỡng'.padStart(8), 'Kết quả'.padStart(9));
    let pass = true;
    for (const [k, xs] of Object.entries(res)) {
      const limit = k.startsWith('Xác thực') ? 1500 : 2000;
      const s = [...xs].sort((a, b) => a - b); const ok = p95(xs) <= limit && (errors[k] ?? 0) === 0; pass &&= ok;
      console.log(k.padEnd(26), s[Math.floor(s.length / 2)].toFixed(0).padStart(8), p95(xs).toFixed(0).padStart(8), String(limit).padStart(8), (ok ? 'ĐẠT' : 'CHƯA ĐẠT').padStart(9));
    }
    console.log(pass ? '\n✅ Đạt NFR-01 và NFR-02' : '\n❌ Có thao tác chưa đạt');
  } else {
    // NFR-03: 100 người dùng đồng thời, tổng 10 yêu cầu/giây
    const USERS = 100, RPS = 10, total = MINUTES * 60 * RPS;
    const per: Record<string, number[]> = {}; let errors = 0, done = 0;
    const binSecret = 'dev-bin-secret-BIN-MON';
    const ops: [string, number, (u: number) => Promise<Sample>][] = [
      ['Xem số dư', 0.35, (u) => timed('GET', '/reloop/v1/me', customers[u].token)],
      ['Ước tính điểm', 0.2, (u) => timed('POST', '/reloop/v1/estimate', customers[u].token, { items: body().items, hazards: [] })],
      ['Tạo + hủy lượt gửi', 0.15, async (u) => { const a = await timed('POST', '/reloop/v1/submissions', customers[u].token, body()); if (a.json?.id) await timed('POST', `/reloop/v1/submissions/${a.json.id}/cancel`, customers[u].token); return a; }],
      ['Xác thực mã QR túi', 0.2, async (u) => timed('POST', '/reloop/v1/driver/scans', driverToken, { clientScanId: randomUUID(), qrCode: `TAG-X${u}`, submissionId: randomUUID(), scannedAt: new Date().toISOString() })],
      ['Nhận số cân', 0.1, async () => { const raw = JSON.stringify({ messageId: `L-${randomUUID()}`, commandCode: 'CMD-NONE', qrCode: 'TAG-X', grams: 10, measuredAt: new Date().toISOString() }); const s = signBin(binSecret, 'POST', '/bins/v1/weights', raw);
        return timed('POST', '/bins/v1/weights', undefined, raw, { 'content-type': 'application/json', 'x-bin-id': 'BIN-MON', 'x-timestamp': s.ts, 'x-signature': s.signature }); }]
    ];
    const pick = () => { let r = Math.random(); for (const o of ops) { if ((r -= o[1]) <= 0) return o; } return ops[0]; };
    console.log(`NFR-03: ${USERS} người dùng, ${RPS} yêu cầu/giây trong ${MINUTES} phút (${total} yêu cầu)…`);
    const start = Date.now(); const inflight = new Set<Promise<void>>();
    for (let i = 0; i < total; i++) {
      const due = start + (i * 1000) / RPS; const wait = due - Date.now(); if (wait > 0) await sleep(wait);
      const [name, , fn] = pick(); const user = i % USERS;
      const p = fn(user).then((s) => { (per[name] ??= []).push(s.ms); if (!s.ok) errors++; done++; }).finally(() => inflight.delete(p));
      inflight.add(p);
      if (i % (RPS * 60) === 0 && i) console.log(`  … phút ${Math.round(i / RPS / 60)}: ${done} xong, ${errors} lỗi`);
    }
    await Promise.all(inflight);
    const rate = errors / total * 100;
    console.log(`\nTỷ lệ lỗi kỹ thuật: ${rate.toFixed(2)}% (ngưỡng < 1%) → ${rate < 1 ? 'ĐẠT' : 'CHƯA ĐẠT'}`);
    for (const [k, xs] of Object.entries(per)) console.log(`  ${k.padEnd(22)} p95 ${p95(xs).toFixed(0)} ms (${xs.length} yêu cầu)`);
  }
  await app.close(); await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
