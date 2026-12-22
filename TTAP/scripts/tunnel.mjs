// Mở hệ thống ra Internet để điện thoại dùng 4G ở đâu cũng vào được (không cần chung Wi-Fi).
//   npm run tunnel            → đường hầm cho API (4000) và miniapp (5173)
//   npm run tunnel -- --admin → thêm web quản trị ReLoop (5174) và web quản trị TTAP (5175)
// Dùng Cloudflare Tunnel miễn phí, không cần tài khoản. Địa chỉ đổi mỗi lần chạy.
// Lệnh tự ghi địa chỉ vào apps/customer/.env.local và apps/driver/.env.local, bấm Ctrl+C là tự xóa, trả về chế độ chung Wi-Fi.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const withAdmin = process.argv.includes('--admin');
const isWin = process.platform === 'win32';
const MARK = '# Tự sinh bởi "npm run tunnel" — tự xóa khi tắt đường hầm';
const ENV_FILES = ['apps/customer/.env.local', 'apps/driver/.env.local'].map((f) => join(root, f));
const children = [];
const say = (s = '') => console.log(s);

const offOnly = process.argv.includes('--off');
// ---------- 1. Có cloudflared chưa ----------
const bin = process.env.CLOUDFLARED ?? 'cloudflared';
const v = offOnly ? { status: 0 } : spawnSync(bin, ['--version'], { encoding: 'utf8', shell: isWin });
if (v.status !== 0) {
  say('❌ Chưa cài cloudflared (công cụ đường hầm miễn phí của Cloudflare).');
  say('   Cài một lần bằng PowerShell:  winget install --id Cloudflare.cloudflared');
  say('   Cài xong ĐÓNG rồi MỞ LẠI VS Code, chạy lại: npm run tunnel');
  say('   (macOS: brew install cloudflared)');
  process.exit(1);
}

// ---------- 2. Máy chủ trên máy đã chạy chưa ----------
async function up(url, mini = false) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error', cache: 'no-store' });
    if (r.status !== 200) { await r.body?.cancel(); return false; }
    if (url.endsWith('/health')) {
      const data = await r.json();
      return data?.ok === true && data.service === 'veo+reloop';
    }
    const html = await r.text();
    return !mini || html.includes('<title>ReLoop Battery</title>');
  } catch { return false; }
}
const need = [['API', 'http://localhost:4000/health'], ['Miniapp ReLoop', 'http://localhost:5173']];
if (withAdmin) need.push(['Web quản trị ReLoop', 'http://localhost:5174'], ['Web quản trị TTAP', 'http://localhost:5175']);
const missing = [];
if (!offOnly) for (const [name, url] of need) if (!(await up(url, name === 'Miniapp ReLoop'))) missing.push(name);
if (missing.length) {
  say(`❌ Chưa chạy: ${missing.join(', ')}.`);
  say('   Chạy tác vụ "3. ▶ Chạy tất cả" trước (hoặc npm run dev:api, npm run dev:miniapp), rồi chạy lại npm run tunnel.');
  process.exit(1);
}

// ---------- 3. Mở đường hầm ----------
function open(port, label) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { shell: isWin });
    children.push(p);
    let done = false;
    const timer = setTimeout(() => { if (!done) reject(new Error(`Không mở được đường hầm cho ${label} sau 60 giây. Kiểm tra mạng rồi thử lại.`)); }, 60_000);
    const onData = (buf) => {
      const m = String(buf).match(/https:\/\/[-a-z0-9]+\.trycloudflare\.com/);
      if (m && !done) { done = true; clearTimeout(timer); resolve(m[0]); }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('exit', (code) => { if (!done) { clearTimeout(timer); reject(new Error(`cloudflared cho ${label} dừng (mã ${code}).`)); } });
  });
}

// ---------- 4. Ghi / xóa cấu hình cho 2 app ----------
function writeEnv(api, mini) {
  for (const f of ENV_FILES) {
    if (existsSync(f) && !readFileSync(f, 'utf8').includes(MARK)) renameSync(f, `${f}.bak`); // giữ file riêng của cậu
    writeFileSync(f, `${MARK}\nEXPO_PUBLIC_API_URL=${api}\nEXPO_PUBLIC_MINIAPP_URL=${mini}\n`);
  }
}
function restoreEnv() {
  for (const f of ENV_FILES) {
    if (existsSync(f) && readFileSync(f, 'utf8').includes(MARK)) rmSync(f);
    if (existsSync(`${f}.bak`)) renameSync(`${f}.bak`, f);
  }
}
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  restoreEnv();
  for (const c of children) { try { c.kill(); } catch { /* đã dừng */ } }
}
process.on('SIGINT', () => { cleanup(); say('\n🔒 Đã tắt đường hầm. Hai app trở về chế độ chung Wi-Fi (chạy lại npx expo start -c).'); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);

if (process.argv.includes('--off')) { restoreEnv(); cleaned = true; say('🔒 Đã xóa cấu hình đường hầm cũ. Chạy lại npx expo start -c để dùng chế độ chung Wi-Fi.'); process.exit(0); }
restoreEnv(); // lần trước tắt đột ngột: dọn cấu hình cũ trước
say('🌐 Đang mở đường hầm qua Cloudflare (10–30 giây)…');
try {
  const [api, mini, admin, veoAdmin] = await Promise.all([open(4000, 'API'), open(5173, 'miniapp'),
    withAdmin ? open(5174, 'web quản trị ReLoop') : Promise.resolve(null), withAdmin ? open(5175, 'web quản trị TTAP') : Promise.resolve(null)]);
  // Chỉ cung cấp địa chỉ mới sau khi xác nhận đúng nội dung của cả hai dịch vụ.
  const until = Date.now() + 105000;
  for (;;) {
    const [apiOK, miniOK] = await Promise.all([up(api + '/health'), up(mini + '/', true)]);
    if (apiOK && miniOK) break;
    if (Date.now() >= until) throw new Error((!apiOK ? 'API' : 'Miniapp') + ' chưa sẵn sàng qua Cloudflare. Kiểm tra mạng rồi chạy lại npm run tunnel.');
    await new Promise(r => setTimeout(r, 2000));
  }
  writeEnv(api, mini);

  say('');
  say('Đã tạo đường hầm. Hãy thử kết nối trên từng điện thoại.');
  say(`   API      : ${api}`);
  say(`   Miniapp  : ${mini}`);
  if (admin) say(`   Quản trị ReLoop : ${admin}/?api=${encodeURIComponent(api)}`);
  if (veoAdmin) say(`   Quản trị TTAP    : ${veoAdmin}/?api=${encodeURIComponent(api)}`);
  say('');
  say('👉 Bước tiếp theo: chạy tác vụ "9. 📱 App khách + tài xế qua 4G" (hoặc 2 lệnh dưới, mỗi lệnh một terminal):');
  say('     cd apps\\customer ; npx expo start --tunnel -c');
  say('     cd apps\\driver   ; npx expo start --tunnel -c --port 8082');
  say('   Quét mã Expo Go đúng vai trò trên máy nhóm. Bán kính ghép chuyến vẫn áp dụng.');
  say('');
  say('⚠️  Chỉ gửi mã QR / địa chỉ trong nhóm: bản demo có OTP 123456 và mật khẩu mẫu, ai có link đều vào được.');
  say('   Giữ cửa sổ này mở trong lúc thử. Thử xong bấm Ctrl+C để tắt đường hầm.');
} catch (e) {
  say(`❌ ${e.message}`);
  cleanup();
  process.exit(1);
}
