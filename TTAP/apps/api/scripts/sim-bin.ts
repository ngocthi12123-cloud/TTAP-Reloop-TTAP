/**
 * Mô phỏng các thùng thông minh khi chưa có thùng thật (mặc định chạy cùng lúc mọi thùng mẫu, kể cả BIN-DH01 ở hẻm 107 Đào Duy Từ).
 *   npm run sim:bin                         # tự lấy lệnh, mở ngăn, gửi số cân lệch ±5% so với khai báo (khớp)
 *   npm run sim:bin -- --grams 130          # luôn cân ra 130 g (để thử "Chờ xem xét")
 *   npm run sim:bin -- --silent             # thùng mất kết nối: không xác nhận, không gửi số cân (NFR-14)
 *   npm run sim:bin -- --bin BIN-DH01       # chỉ chạy một thùng
 * Dùng cho cả tài xế thả túi lẫn khách tự mang pin đến thùng (lệnh của khách mang mã lượt gửi thay cho mã tem).
 * API phải đang chạy. Khóa thiết bị dev: dev-bin-secret-<mã thùng>.
 */
import { randomUUID } from 'node:crypto';
import { NETWORK_BINS } from '../src/reloop/bin-network.js';
import { signBin } from '../src/reloop/bin.routes.js';

const API = process.env.API_URL ?? 'http://localhost:4000';
const args = process.argv.slice(2);
const one = args.includes('--bin') ? args[args.indexOf('--bin') + 1] : process.env.BIN_ID;
const BINS = one ? [one] : NETWORK_BINS;
const ready = new Set<string>();
const secretOf = (bin: string) => process.env.BIN_SECRET ?? `dev-bin-secret-${bin}`;
const fixed = args.includes('--grams') ? Number(args[args.indexOf('--grams') + 1]) : null;
const silent = args.includes('--silent');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(bin: string, path: string, body: unknown = {}) {
  const raw = JSON.stringify(body);
  const s = signBin(secretOf(bin), 'POST', path, raw);
  const res = await fetch(API + path, { signal: AbortSignal.timeout(12000), method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-bin-id': bin, 'x-timestamp': s.ts, 'x-signature': s.signature } });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path} → ${res.status} ${json?.message ?? ''}`);
  return json;
}

console.log(`🗑️  Thùng ${BINS.join(', ')} đang chạy${silent ? ' (giả lập mất kết nối)' : ''}. Ctrl+C để dừng.`);

async function handle(bin: string, c: any) {
  if (c.resumeStatus === 'opened') {
    console.log(`   ↻ ${bin} · ${c.code} đã mở ngăn. Tiếp tục cân.`);
  } else {
    console.log(`📥 ${bin} · lệnh ${c.code}: mở ngăn ${c.slot} cho ${c.qrCode}`);
    await sleep(800);
    const ack = await call(bin, `/bins/v1/commands/${c.code}/ack`, { opened: true });
    if (ack.status !== 'opened' || ack.duplicate) return;
    console.log(`   🔓 ${bin}: đã mở ngăn, chờ bỏ pin và đóng nắp…`);
  }
  await sleep(4000);
  const est = c.devEstimatedGrams ?? 120;
  const grams = fixed ?? Math.max(1, Math.round(est * (0.95 + Math.random() * 0.1)));
  const r = await call(bin, '/bins/v1/weights', { messageId: `W-${bin}-${randomUUID()}`, commandCode: c.code, qrCode: c.qrCode, grams, measuredAt: new Date().toISOString() });
  console.log(`   ⚖️  ${bin}: cân ${grams} g → ${r.result}${r.reason ? ` (${r.reason})` : ''}`);
}

// Mỗi thùng có vòng nhận lệnh riêng. Chờ cân ở một thùng không chặn 24 thùng khác.
async function simulate(bin: string, delay: number) {
  await sleep(delay);
  for (;;) {
    try {
      const { commands } = await call(bin, '/bins/v1/commands/pull', { simulator: true });
      if (!ready.has(bin)) {
        ready.add(bin);
        if (ready.size === BINS.length) console.log('BINS_READY ' + BINS.join(','));
      }
      await Promise.all(commands.map((c: any) => handle(bin, c).catch(e => console.warn(`⚠️  ${bin} · ${c.code}:`, e.message))));
    } catch (e: any) { console.warn(`⚠️  ${bin}:`, e.message); }
    await sleep(1800);
  }
}

if (silent) {
  for (;;) await sleep(3000);
} else {
  await Promise.all(BINS.map((bin, i) => simulate(bin, Math.floor(i * 1500 / BINS.length))));
}
