// Cài đặt lần đầu: hỏi mật khẩu PostgreSQL → ghi file .env (sinh khóa ngẫu nhiên) → tạo CSDL → nạp dữ liệu mẫu
// → cài thư viện app khách + app tài xế.
// Chạy: npm install  rồi  npm run setup
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env');
const run = (cmd, cwd = root) => {
  console.log(`\n▶ ${cmd}${cwd !== root ? `   (trong ${cwd.replace(root, '.')})` : ''}`);
  const r = spawnSync(cmd, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) { console.error(`\n❌ Lệnh thất bại: ${cmd}`); process.exit(r.status ?? 1); }
};

// Hỏi từng câu; chạy được cả khi gõ tay lẫn khi nhập qua ống dẫn.
const rl = createInterface({ input: process.stdin, output: process.stdout });
const lines = []; let waiting = null; let ended = false;
rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l); } else lines.push(l); });
rl.on('close', () => { ended = true; if (waiting) { const w = waiting; waiting = null; w(''); } });
const ask = (q) => { process.stdout.write(q); if (lines.length) { const l = lines.shift(); process.stdout.write('\n'); return Promise.resolve(l); } if (ended) { process.stdout.write('\n'); return Promise.resolve(''); } return new Promise((r) => { waiting = r; }); };

console.log('=== Cài đặt TTAP + ReLoop ===');
let reuse = false;
if (existsSync(envFile)) {
  const a = (await ask('Đã có file .env. Dùng lại cấu hình cũ? (C/k): ')).trim().toLowerCase();
  reuse = a === '' || a === 'c' || a === 'y';
}
if (!reuse) {
  const user = (await ask('Tên đăng nhập PostgreSQL (Enter = postgres): ')).trim() || 'postgres';
  const pass = await ask('Mật khẩu PostgreSQL (để trống nếu không đặt): ');
  const port = (await ask('Cổng PostgreSQL (Enter = 5432): ')).trim() || '5432';
  const auth = pass ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}` : encodeURIComponent(user);
  const base = `postgres://${auth}@127.0.0.1:${port}`;
  const original = existsSync(envFile) ? readFileSync(envFile, 'utf8') : null;
  const source = original ?? readFileSync(join(root, '.env.example'), 'utf8');
  const connected = source
    .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${base}/reloop_dev`)
    .replace(/^TEST_DATABASE_URL=.*$/m, `TEST_DATABASE_URL=${base}/reloop_test`);
  // Chỉ sinh khóa khi cài mới. Đổi kết nối phải giữ DATA_KEY và các thiết lập riêng.
  const updated = original !== null ? connected : connected
    .replace(/=doi-thanh-chuoi-ngau-nhien-dai$/gm, () => `=${randomBytes(32).toString('hex')}`)
    .replace(/^DATA_KEY=$/m, `DATA_KEY=${randomBytes(32).toString('base64')}`);
  writeFileSync(envFile, updated);
  console.log('✅ Đã ghi file .env (chứa mật khẩu và khóa mã hóa DATA_KEY: đừng gửi cho người khác, đừng làm mất).');
}

rl.close();
run('npm run db:create');
run('npm run seed -w apps/api -- --if-empty');
run('npm install', join(root, 'apps', 'customer'));
run('npm install', join(root, 'apps', 'driver'));
console.log(`
✅ Xong! Bước tiếp theo trong VS Code:
   Ctrl+Shift+P → "Tasks: Run Task" → "3. ▶ Chạy tất cả"
   hoặc mở các terminal và chạy:
     npm run dev:api                          (API · http://localhost:4000)
     npm run dev:miniapp                      (miniapp ReLoop · http://localhost:5173)
     npm run dev:admin                        (web quản trị · http://localhost:5174)
     npm run dev:veo-admin                    (quản trị TTAP · http://localhost:5175)
     npm run sim:bin                          (thùng thông minh giả lập)
     cd apps/customer ; npx expo start        (app TTAP khách)
     cd apps/driver ; npx expo start --port 8082   (app TTAP Driver)
`);
