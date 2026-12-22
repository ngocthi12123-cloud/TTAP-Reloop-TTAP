/**
 * NFR-05: sao lưu và khôi phục CSDL. Bản sao được mã hóa AES-256-GCM bằng DATA_KEY (NFR-17).
 *   npm run backup                         # tạo backups/reloop-YYYYMMDD-HHMM.dump.enc
 *   npm run restore -- backups/<tệp>.enc   # khôi phục rồi KHÓA cộng điểm/chi thưởng cho tới khi đối soát
 * Đặt lịch 15 phút/lần để bản sao không cũ quá 15 phút (Windows: Task Scheduler; Linux: cron).
 * Cần pg_dump / pg_restore trong PATH (có sẵn trong thư mục bin của PostgreSQL).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { decrypt, encrypt } from '../src/lib/crypto.js';
import { createPool } from '../src/db.js';

const dir = path.resolve(process.env.BACKUP_DIR ?? 'backups');
const mode = process.argv[2];

if (mode === 'restore') {
  const file = process.argv[3];
  if (!file) { console.error('Cách dùng: npm run restore -- <tệp .enc>'); process.exit(1); }
  const tmp = path.join(dir, '.restore.dump');
  writeFileSync(tmp, decrypt(readFileSync(file)));
  const r = spawnSync('pg_restore', ['--clean', '--if-exists', '--no-owner', '-d', config.databaseUrl, tmp], { stdio: 'inherit' });
  rmSync(tmp, { force: true });
  if (r.status !== 0) { console.error('❌ Khôi phục lỗi'); process.exit(1); }
  const db = createPool();
  await db.query(`UPDATE reloop.config SET value = 'true' WHERE key = 'ledger_frozen'`);
  await db.end();
  console.log('✅ Đã khôi phục. Cộng điểm và chi thưởng đang khóa: vào web quản trị → Cấu hình → "Đối soát sau khôi phục" để mở lại.');
} else {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const r = spawnSync('pg_dump', ['-Fc', config.databaseUrl], { maxBuffer: 1 << 30 });
  if (r.status !== 0) { console.error('❌ pg_dump lỗi:', r.stderr?.toString()); process.exit(1); }
  const out = path.join(dir, `reloop-${stamp}.dump.enc`);
  writeFileSync(out, encrypt(r.stdout));
  // Giữ 7 ngày gần nhất
  for (const f of readdirSync(dir)) if (f.endsWith('.enc') && Date.now() - statSync(path.join(dir, f)).mtimeMs > 7 * 86400_000) rmSync(path.join(dir, f));
  console.log(`✅ Đã sao lưu (mã hóa): ${out}`);
}
