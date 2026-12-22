// Kiểm tra tại máy trình diễn. Không đăng nhập, không tạo chuyến hoặc lệnh mở thùng.
import { existsSync } from 'node:fs';
import pg from 'pg';
import { many, one } from '../src/db.js';
import { distanceKm } from '../src/lib/geo.js';
import { getConfig, activeRule, periodStartSql } from '../src/reloop/common.js';
import { demoBinLocations } from '../src/reloop/deposit.js';
import { driverEligibility } from '../src/reloop/eligibility.js';
import { pointsBalance } from '../src/reloop/ledger.js';
import { config } from '../src/config.js';
import { SEED } from '../src/seed.js';
import { DISPATCH } from '../src/veo/dispatch.js';

let issues = 0;
function check(ok: boolean, name: string, hint: string) {
  if (!ok) issues++;
  console.log(ok ? '[OK] ' + name : '[KIỂM TRA] ' + name + ' · ' + hint);
}

async function service(port: number, path: string, name: string, expected: string, hint: string) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + path, { signal: AbortSignal.timeout(4500), redirect: 'error' });
    check(response.ok && (await response.text()).includes(expected), name, hint);
  } catch { check(false, name, hint); }
}

console.log('TTAP · Kiểm tra nhanh trước buổi báo cáo');
await Promise.all([
  service(config.port, '/health', 'Máy chủ TTAP', 'veo+reloop', 'Xem cửa sổ API và cổng trong .env. Phép thử dùng HTTP nội bộ.'),
  service(5173, '/', 'ReLoop', 'ReLoop Battery', 'Mở miniapp trên cổng 5173.'),
  service(8081, '/status', 'Metro cổng 8081', 'packager-status:running', 'Khởi động Expo khách trên cổng mặc định.'),
  service(8082, '/status', 'Metro cổng 8082', 'packager-status:running', 'Khởi động Expo tài xế trên cổng 8082.')
]);
const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : (args[index+1] ?? '');
};
const bin = flag('--bin','BIN-DH01').toUpperCase();
const practice = args.includes('--practice');
const driver = practice ? SEED.driverMai : SEED.driverHung;
const customer = practice ? SEED.customer2 : SEED.customer;
const point = flag('--pickup', '10.7745,106.7019');
const [lat,lng] = point.split(',').map(Number);
if (!/^BIN-[A-Z0-9]{2,20}$/.test(bin) || !/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(point) ||
    Math.abs(lat)>90 || Math.abs(lng)>180 || args.some((a,i) => !['--practice','--bin','--pickup'].includes(a) && !['--pickup','--bin'].includes(args[i-1]))) {
  console.error('Cú pháp hợp lệ · npm run check:ready -- --bin BIN-DH01 --pickup 10.7745,106.7019 [--practice]');
  process.exit(1);
}
console.log(`${customer.name} · ${driver.name} · Điểm đón ${point} · ${bin}`);
const png = (name: string) => existsSync(new URL('../../../docs/QR/' + (name.startsWith('BIN-') ? 'thung/' : 'tui/') + name + '.png', import.meta.url));
const pool = new pg.Pool({ connectionString: config.databaseUrl, connectionTimeoutMillis: 4000, statement_timeout: 4000 });
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const cfg = await getConfig(db);
    const rule = await activeRule(db);
    const expected = 120 * rule.points_per_gram;
    check(!cfg.ledger_frozen && expected === 240 && rule.reward_per_gram === 10, '120 g · 240 điểm · 1.200đ', 'Kiểm tra quy tắc quy đổi và trạng thái sổ điểm.');
    const area = (await many(db,'SELECT * FROM reloop.service_area WHERE active')).find(a =>
      distanceKm({lat,lng},{lat:a.center_lat,lng:a.center_lng}) <= a.radius_km);
    check(!!area, 'Điểm đón trong vùng gửi pin' + (area ? ' · ' + area.name : ''), 'Vị trí quét thùng không thay đổi điểm đón. Chọn một điểm được phục vụ.');
    const units = await one(db, `SELECT sum(CASE WHEN battery_type_id='AA' THEN 4 ELSE 2 END * unit_weight) AS grams, count(*) AS types
      FROM reloop.battery_type WHERE battery_type_id IN ('AA','AAA') AND accepted AND bin_group='G1'`);
    check(units.types === 2 && units.grams === 120 && cfg.max_batteries_per_submission >= 6, 'Khai báo 4 AA và 2 AAA', 'Kiểm tra danh mục pin và giới hạn số viên.');
    const available = await demoBinLocations(db);
    const b = await one(db, `SELECT b.*,
      b.last_seen_at BETWEEN now()-interval '20 seconds' AND now() AS recent,
      EXISTS(SELECT 1 FROM reloop.bin_compartment WHERE bin_id=b.bin_id AND bin_group='G1') AS g1,
      (SELECT coalesce(sum(s.estimated_grams),0) FROM reloop.bin_command c
        JOIN reloop.battery_submission s USING(submission_id)
        WHERE c.bin_id=b.bin_id AND c.status IN ('sent','opened')) AS reserved
      FROM reloop.bin b WHERE b.bin_id=$1`,[bin]);
    check(available.some(x => x.binId === bin) && b?.qr_code === bin && png(bin),
      bin + ' · đang mở, có QR và có thể chọn tọa độ', 'Xem đúng thùng, giờ mở cửa, trạng thái đầy, ảnh QR và DEMO_BIN_LOCATION.');
    check(!!b?.g1 && b.capacity_grams - b.fill_grams - b.reserved >= 120, bin + ' · ngăn G1 còn chỗ cho 4 AA và 2 AAA', 'Xem sức chứa và các lệnh đang chờ.');
    check(!!b?.recent, bin + ' · có liên lạc trong 20 giây qua', 'Chạy npm run sim:bin -- --bin ' + bin + ' --grams 120 rồi kiểm tra lại.');
    if (b?.reserved) console.log('  Có lệnh chờ tại thùng đã chọn. Kiểm tra mục Theo dõi lệnh trước khi quét.');
    const d = await one(db, `SELECT d.*, r.driver_id FROM veo.drivers d JOIN reloop.driver r ON r.external_driver_id=d.user_id::text WHERE d.user_id=$1`,[driver.id]);
    const km = d?.lat != null && d?.lng != null ? distanceKm({lat,lng}, d) : Infinity;
    check(d?.status === 'active' && d.online && d.vehicle_type === 'bike', driver.name + ' · đang trực tuyến với TTAP Bike', 'Đăng nhập đúng tài xế và bật trực tuyến.');
    check(km <= DISPATCH.searchKm && km <= Math.max(...DISPATCH.batteryRingsKm), 'Tài xế trong vùng ưu tiên · ' + km.toFixed(2) + ' km', 'Kiểm tra GPS tài xế và tọa độ điểm đón đã chọn.');
    if (d) {
      const elig = await driverEligibility(db,d.driver_id,120);
      check(elig.eligible, 'Nhận pin · chứng nhận, công tắc, túi và tải trọng', elig.reason ?? 'Kiểm tra hồ sơ.');
      const printed = (await many(db,`SELECT qr_code FROM reloop.qr_tag WHERE driver_id=$1 AND status='empty' ORDER BY qr_code`,[d.driver_id]))
        .map(t => String(t.qr_code)).filter(code => /^TAG-[0-9]+$/.test(code) && png(code));
      check(printed.length>0,'Tem có thể dùng · '+printed.join(', '),'Hết tem đã in cho tài xế này. Cấp tem khác trước khi đi.');
      if (printed.length === 1) console.log('  Chỉ còn một tem có ảnh QR. Giữ cho lượt báo cáo.');
    }
    const busy = await one(db,`SELECT code FROM veo.trips WHERE (customer_id=$1 OR driver_id=$2)
      AND status IN ('searching','assigned','arrived','in_progress') LIMIT 1`,[customer.id,driver.id]);
    check(!busy,'Cả hai tài khoản đều rảnh','Kiểm tra chuyến đang mở ' + (busy?.code ?? ''));
    const other = await one(db,`SELECT 1 FROM veo.drivers WHERE online AND status='active' AND user_id<>$1 AND vehicle_type='bike'`,[driver.id]);
    if (other) console.log('  Có tài xế khác đang trực tuyến. Tắt ca của họ nếu muốn nhận đúng máy.');
    const account = await one(db,"SELECT 1 FROM veo.users WHERE id=$1 AND role='customer'",[customer.id]);
    const c = await one(db,'SELECT * FROM reloop.customer WHERE external_customer_id=$1',[customer.id]);
    check(!!account && (!c || c.status === 'active'), customer.name + ' · có thể sử dụng dịch vụ', 'Kiểm tra tài khoản khách và trạng thái ReLoop.');
    if (!c?.terms_accepted_at || c.terms_version !== cfg.terms_version) console.log('  Mở ReLoop và đọc điều khoản trước khi khai báo.');
    const bs = cfg.fraud_rules.burst_submissions, rp = cfg.fraud_rules.repeated_pair;
    const stats = await one(db,`SELECT
      count(*) FILTER (WHERE created_at>=now()-make_interval(hours=>$2) AND status NOT IN ('cancelled','draft','held')) AS recent,
      count(*) FILTER (WHERE assigned_driver_id=$3 AND closed_at>=now()-make_interval(days=>$4)) AS pair,
      count(*) FILTER (WHERE status<>'cancelled' AND created_at>=${periodStartSql('month')}) AS monthly,
      max(code) FILTER (WHERE status IN ('draft','waiting_driver','held')) AS pending
      FROM reloop.battery_submission WHERE customer_id=$1`,[c?.customer_id ?? null,bs.hours,d?.driver_id ?? null,rp.days]);
    const earned = c ? (await pointsBalance(db,c.customer_id)).monthEarned : 0;
    check(!stats.pending,'Khách có thể tạo khai báo mới','Xem lại lượt đã có ' + stats.pending + ' trước khi khai thêm.');
    check(stats.recent+1 < bs.minCount && stats.pair+1 < rp.minCount,
      `Lịch sử · ${stats.recent} lượt trong ${bs.hours} giờ · ${stats.pair} lượt cùng tài xế trong ${rp.days} ngày`,
      'Lượt tiếp theo có thể bị giữ điểm và thưởng để xem xét.');
    check(stats.monthly < cfg.max_submissions_per_month && earned+expected <= cfg.max_points_per_month,
      `Tháng này · ${stats.monthly}/${cfg.max_submissions_per_month} lượt · ${earned}/${cfg.max_points_per_month} điểm`, 'Không còn đủ hạn mức cho lượt mới.');
  } finally {
    await db.query('ROLLBACK').catch(() => {});
    db.release();
  }
} catch (e) {
  check(false, 'Truy cập dữ liệu', 'Kiểm tra PostgreSQL, DATABASE_URL và npm run db:migrate. ' + (e instanceof Error ? e.message : ''));
} finally { await pool.end(); }
console.log('Ghép xe trong ' + DISPATCH.searchKm + ' km quanh điểm đón. Hạn mời tối đa ' + DISPATCH.offerTtlSec + ' giây.');
console.log('Cần thử trên điện thoại thật để xác nhận mạng, quyền GPS, camera và tài khoản Expo Go.');
if (issues) { console.log('Còn ' + issues + ' mục cần xem lại.'); process.exitCode = 1; }
else console.log('Đã đạt các bước kiểm tra tại máy chủ cho ' + bin + '.');
