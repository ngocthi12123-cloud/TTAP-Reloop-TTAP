// Tạo dữ liệu trong một CSDL độc lập. Không nhận URL hoặc tên CSDL có sẵn.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { createRequire } from 'node:module';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const pg = createRequire(new URL('../apps/api/package.json', import.meta.url))('pg');

async function credentials() {
  let hidden = false;
  const output = new Writable({write(chunk, enc, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  }});
  const rl = createInterface({input:process.stdin, output, terminal:!!process.stdin.isTTY, historySize:0});
  const lines = rl[Symbol.asyncIterator]();
  async function ask(prompt, secret = false) {
    hidden = secret;
    process.stdout.write(prompt);
    const {value, done} = await lines.next();
    hidden = false;
    if (secret) process.stdout.write('\n');
    if (done) throw Error('cancel');
    return value;
  }
  rl.on('SIGINT', () => rl.close());
  try {
    const user = (await ask('Tên đăng nhập PostgreSQL (Enter = postgres)  ')).trim() || 'postgres';
    process.stdout.write('Gõ mật khẩu PostgreSQL rồi nhấn Enter. Ký tự kể cả dấu ! sẽ được ẩn.\n');
    const password = await ask('Mật khẩu PostgreSQL  ',true);
    const port = (await ask('Cổng PostgreSQL (Enter = 5432)  ')).trim() || '5432';
    if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535) throw Error('port');
    const auth = encodeURIComponent(user) + (password ? ':' + encodeURIComponent(password) : '');
    return 'postgres://' + auth + '@127.0.0.1:' + Number(port) + '/';
  } finally { rl.close(); }
}

async function install() {
  if (existsSync('.env') || existsSync('apps/api/.env') || existsSync('apps/.env')) throw Error('exists');
  if (process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.NODE_ENV === 'production') throw Error('env');
  const template = readFileSync('.env.example', 'utf8');
  const base = await credentials();
  const name = 'ttap_321_' + randomBytes(6).toString('hex');
  const test = name + '_test';
  const env = template.replace(/^DATABASE_URL=.*$/m, ()=>'DATABASE_URL='+base+name)
    .replace(/^TEST_DATABASE_URL=.*$/m, ()=>'TEST_DATABASE_URL='+base+test)
    .replace(/=doi-thanh-chuoi-ngau-nhien-dai$/gm, ()=>'='+randomBytes(32).toString('hex'))
    .replace(/^DATA_KEY=$/m, ()=>'DATA_KEY='+randomBytes(32).toString('base64'));
  if (!env.includes('DATABASE_URL='+base+name) || !env.includes('TEST_DATABASE_URL='+base+test) ||
      !/^DATA_KEY=.{44}$/m.test(env) || env.includes('doi-thanh-chuoi-ngau-nhien-dai')) throw Error('template');
  const admin = new pg.Client({connectionString:base+'postgres',connectionTimeoutMillis:10000});
  try {
    await admin.connect();
    // Generated names contain only a fixed prefix, hex digits and underscores.
    // Plain CREATE fails on a collision, so an existing database can never be used here.
    await admin.query('CREATE DATABASE "'+name+'"');
    await admin.query('CREATE DATABASE "'+test+'"');
  } finally { await admin.end().catch(()=>{}); }
  console.log('Đã tạo cơ sở dữ liệu riêng '+name+'. Đang nạp dữ liệu mẫu…');
  for (const row of env.split(/\r?\n/)) {
    const kv = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(row);
    if (kv) process.env[kv[1]]=kv[2];
  }
  const {initialize,addSamples} = await import('../apps/api/src/seed.ts');
  const db = new pg.Pool({connectionString:base+name,connectionTimeoutMillis:10000});
  try {
    if (!(await initialize(db))) throw Error('populated');
    await addSamples(db);
    const {rows:[r]}=await db.query(`SELECT
      (SELECT count(*) FROM veo.trips WHERE status='completed') trips,
      (SELECT count(*) FROM reloop.bin WHERE hidden=false) bins,
      (SELECT count(*) FROM reloop.qr_tag WHERE status='empty') tags,
      (SELECT count(*) FROM veo.users WHERE email IN ('minhanh.veo@gmail.com','hung.veo@gmail.com')) pair`);
    const {rows:[wallet]}=await db.query(`SELECT coalesce(sum(w.amount),0) AS v FROM veo.wallet_entries w
      JOIN veo.users u ON u.id=w.user_id WHERE u.email='hung.veo@gmail.com'`);
    if (+wallet.v!==200000) throw Error('wallet');
    if (+r.trips!==3 || +r.bins<1 || +r.tags<12 || +r.pair!==2) throw Error('incomplete');
    console.log('Đã kiểm tra số dư 200.000đ của tài xế Hùng.');
    writeFileSync('.env',env,{flag:'wx',mode:0o600});
    console.log('Đã nạp dữ liệu mẫu. Có '+r.trips+' chuyến mẫu, '+r.bins+' thùng hiển thị và '+r.tags+' tem trống.');
  } finally {await db.end();}
}
try {await install();}
catch (err) {
  const help = {
    exists:'Thư mục đã có cấu hình. Hãy dùng bản giải nén mới ở thư mục trống.',
    EEXIST:'Đã có .env. Giữ nguyên cấu hình hiện tại.',
    env:'Máy đã đặt sẵn biến kết nối cơ sở dữ liệu hoặc đang dùng môi trường sản xuất.',
    cancel:'Đã hủy cài đặt.', port:'Cổng phải là số từ 1 đến 65535.',
    '28P01':'Sai tài khoản hoặc mật khẩu PostgreSQL. Mở lại CAI-MOI.cmd để nhập lại.',
    '42501':'Tài khoản PostgreSQL cần quyền tạo cơ sở dữ liệu.',
    ECONNRESET:'PostgreSQL đã ngắt kết nối. Hãy kiểm tra dịch vụ rồi thử lại.',
    EACCES:'Thư mục không cho phép ghi tệp. Hãy giải nén vào thư mục mới trong Downloads.',
    ECONNREFUSED:'Chưa kết nối được PostgreSQL. Kiểm tra dịch vụ trong services.msc và cổng đã nhập.',
    wallet:'Chưa tạo đúng số dư ví mẫu. Đã dừng trước khi ghi cấu hình.',
    incomplete:'Chưa đủ dữ liệu mẫu để chạy ứng dụng.', populated:'Cơ sở dữ liệu không trống. Đã dừng.',
    template:'Không đọc được đúng mẫu cấu hình .env.example.'
  };
  const code = err.code || err.message;
  console.error(help[code] || 'Không hoàn thành cài đặt. Kiểm tra PostgreSQL và quyền ghi thư mục.' +
    (/^[A-Z0-9_]{3,36}$/.test(code) ? ' ('+code+')' : ''));
  process.exitCode = 1;
}
