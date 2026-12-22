// Tạo CSDL reloop_dev và reloop_test nếu chưa có (dùng tài khoản trong DATABASE_URL).
import pg from 'pg';
import { config } from './config.js';

async function ensure(url: string) {
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Tên CSDL không hợp lệ: ${name}`);
  u.pathname = '/postgres';
  const client = new pg.Client({ connectionString: u.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rowCount) console.log(`• Đã có CSDL ${name}`);
    else { await client.query(`CREATE DATABASE "${name}"`); console.log(`✅ Đã tạo CSDL ${name}`); }
  } finally {
    await client.end();
  }
}

const testUrl = process.env.TEST_DATABASE_URL ?? config.databaseUrl.replace(/\/[^/?]+(\?|$)/, '/reloop_test$1');
try {
  await ensure(config.databaseUrl);
  await ensure(testUrl);
} catch (e: any) {
  console.error('❌ Không kết nối được PostgreSQL:', e.message);
  console.error('   Kiểm tra PostgreSQL đã chạy chưa và mật khẩu trong file .env có đúng không.');
  process.exit(1);
}
