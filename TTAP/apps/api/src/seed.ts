import { openingBalance } from './veo/wallet.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPool, withTx, type Db } from './db.js';
import { migrate, resetDatabase } from './migrate.js';
import { hashPassword } from './lib/password.js';
import { config } from './config.js';
import { fareFor, routeKm } from './veo/pricing.js';
import { DRIVER_SHARE } from './veo/payment.js';
import { createOrder } from './reloop/collection.js';

// Dữ liệu mẫu dùng chung cho dev, kiểm thử và mô phỏng. Không phải dữ liệu thật.
export const SEED = {
  customer: { id: '11111111-1111-4111-8111-111111111111', phone: '0912345678', name: 'Minh Anh' },
  customer2: { id: '11111111-1111-4111-8111-222222222222', phone: '0912000002', name: 'Quốc Bảo' },
  driverHung: { id: '22222222-2222-4222-8222-000000000001', phone: '0901000001', name: 'Trần Văn Hùng' },
  driverMai: { id: '22222222-2222-4222-8222-000000000002', phone: '0901000002', name: 'Lê Thị Mai' },
  driverPhuc: { id: '22222222-2222-4222-8222-000000000003', phone: '0901000003', name: 'Nguyễn Văn Phúc' },
  admin: { email: 'admin@reloop.local', password: 'reloop-admin' },
  veoAdmin: { email: 'admin@veo.local', password: 'veo-admin' },
  collector: { email: 'thugom@reloop.local', password: 'thugom-demo' },
  place: {
    pickup: { name: '12 Lê Lợi, Quận 1', lat: 10.7745, lng: 106.7019 },
    dropoff: { name: 'Landmark 81, Bình Thạnh', lat: 10.795, lng: 106.7218 },
    outside: { name: 'Khu công nghệ cao, TP. Thủ Đức', lat: 10.8411, lng: 106.81 },
    // Điểm thử nghiệm ghép tài xế: thùng ReLoop trong hẻm 107 Đào Duy Từ (gần UBND phường cũ, ĐH Kinh tế cơ sở B)
    dh01: { name: 'Hẻm 107 Đào Duy Từ, Phường Diên Hồng', lat: 10.76012, lng: 106.66625 }
  },
  /**
   * 3 tài xế thử nghiệm quanh thùng hẻm 107 Đào Duy Từ (vị trí lúc lên ca nếu máy không có GPS):
   *  - Phúc: chưa tham gia ReLoop, gần nhất (~0,5 km)
   *  - Mai: đã tham gia nhưng đang tắt "Nhận pin trong ca này" (~1,2 km)
   *  - Hùng: đã tham gia, đang bật nhận pin (~2,6 km, trong bán kính 3 km)
   */
  testDrivers: {
    phuc: { lat: 10.76462, lng: 106.66625 },
    mai: { lat: 10.76012, lng: 106.67725 },
    hung: { lat: 10.77712, lng: 106.68275 }
  }
};

export async function seed(db: Db) {
  await withTx(db, async (tx) => {
    // ----- TTAP -----
    const users = [
      [SEED.customer.id, SEED.customer.phone, SEED.customer.name, 'customer'],
      [SEED.customer2.id, SEED.customer2.phone, SEED.customer2.name, 'customer'],
      [SEED.driverHung.id, SEED.driverHung.phone, SEED.driverHung.name, 'driver'],
      [SEED.driverMai.id, SEED.driverMai.phone, SEED.driverMai.name, 'driver'],
      [SEED.driverPhuc.id, SEED.driverPhuc.phone, SEED.driverPhuc.name, 'driver']
    ];
    // Tài khoản mẫu đăng nhập được bằng Gmail + mật khẩu 123456 (hoặc số điện thoại + OTP 123456)
    const demoPw = await hashPassword('123456');
    const mails: Record<string, string> = {
      [SEED.customer.id]: 'minhanh.veo@gmail.com', [SEED.customer2.id]: 'quocbao.veo@gmail.com',
      [SEED.driverHung.id]: 'hung.veo@gmail.com', [SEED.driverMai.id]: 'mai.veo@gmail.com', [SEED.driverPhuc.id]: 'phuc.veo@gmail.com'
    };
    for (const u of users) await tx.query('INSERT INTO veo.users (id, phone, name, role, email, password_hash) VALUES ($1,$2,$3,$4,$5,$6)', [...u, mails[u[0]], demoPw]);
    // Nhân viên vận hành TTAP: đăng nhập web quản trị TTAP để duyệt hồ sơ tài xế
    await tx.query(`INSERT INTO veo.staff (email, name, password_hash) VALUES ($1, 'Vận hành TTAP', $2)`, [SEED.veoAdmin.email, await hashPassword(SEED.veoAdmin.password)]);
    const td = SEED.testDrivers;
    await tx.query(
      `INSERT INTO veo.drivers (user_id, vehicle_type, vehicle_name, plate, rating, online, lat, lng) VALUES
       ($1,'bike','Honda Vision trắng','59-X1 234.56',4.9,false,$4,$5),
       ($2,'bike','Yamaha Janus đỏ','59-T2 118.20',4.8,false,$6,$7),
       ($3,'bike','Honda Wave xanh','59-K3 552.10',4.7,false,$8,$9)`,
      [SEED.driverHung.id, SEED.driverMai.id, SEED.driverPhuc.id, td.hung.lat, td.hung.lng, td.mai.lat, td.mai.lng, td.phuc.lat, td.phuc.lng]
    );

    // ----- ReLoop -----
    await tx.query(`INSERT INTO reloop.battery_type (battery_type_id, type_name, unit_weight, bin_group) VALUES
      ('AA','Pin AA',25,'G1'), ('AAA','Pin AAA',10,'G1'), ('BUTTON','Pin cúc áo',3,'G1'), ('LI_SMALL','Pin sạc lithium nhỏ',45,'G2')`);
    await tx.query(`INSERT INTO reloop.point_rule VALUES ('R01','Quy tắc thí điểm',2,10,'2026-01-01','2027-12-31')`);
    const cfg: Record<string, unknown> = {
      terms_version: 'v1-2026-12',
      max_batteries_per_submission: 20,         // FR-08
      max_vehicle_grams: 2000,                  // FR-25
      tag_hold_hours: 24,                       // FR-32
      quiz_pass_score: 8,                       // FR-15: bài kiểm tra 10 câu, đúng từ 8 câu mới được duyệt
      cert_valid_days: 365,
      blocked_hazards: ['swollen', 'leaking', 'lead_acid', 'ev_battery'], // FR-07
      bin_scan_radius_m: 50,                    // FR-33
      weigh_match_pct: 15,                      // FR-36: lệch ≤ 15% → Khớp
      weigh_review_pct: 50,                     // FR-36: lệch ≤ 50% → Chờ xem xét, lớn hơn → Không khớp
      bin_near_full_pct: 80,                    // FR-49
      max_submissions_per_month: 8,             // FR-46
      max_points_per_month: 5000,               // FR-46
      bin_ack_timeout_s: 5,                     // NFR-14
      ledger_frozen: false,                     // NFR-05
      fraud_rules: {                            // FR-55
        weight_mismatch: { days: 7, minCount: 3, deviationPct: 25 },
        repeated_pair: { days: 30, minCount: 8 },
        burst_submissions: { hours: 24, minCount: 4 }
      }
    };
    for (const [k, v] of Object.entries(cfg)) await tx.query('INSERT INTO reloop.config (key, value) VALUES ($1,$2)', [k, JSON.stringify(v)]);
    await tx.query('INSERT INTO reloop.config_version (version, snapshot) VALUES (1, $1)', [JSON.stringify(cfg)]);

    // ----- Thùng thu gom (FR-48). Khóa thiết bị dev cố định để chạy mô phỏng thùng (scripts/sim-bin.ts) -----
    const bins = [
      ['BIN-BT03', 'Landmark 81, Bình Thạnh', 10.7950, 106.7218, null, null, 40000, 16400, [[1, 'G1'], [2, 'G2']]],
      ['BIN-Q101', '12 Lê Lợi, Quận 1', 10.7746, 106.7020, null, null, 36000, 33100, [[1, 'G1'], [2, 'G2']]],
      ['BIN-PN02', 'Phan Xích Long, Phú Nhuận', 10.7998, 106.6873, '07:00', '21:00', 40000, 7200, [[1, 'G1']]],
      ['BIN-BT07', 'Hàng Xanh, Bình Thạnh', 10.8016, 106.7112, '06:00', '22:00', 30000, 30000, [[1, 'G1']]],
      ['BIN-DH01', 'Hẻm 107 Đào Duy Từ, P. Diên Hồng', SEED.place.dh01.lat, SEED.place.dh01.lng, null, null, 30000, 0, [[1, 'G1'], [2, 'G2']]]
    ] as const;
    for (const [id, name, lat, lng, from, to, cap, fill, slots] of bins) {
      await tx.query(`INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, open_from, open_to, capacity_grams, fill_grams, hidden, device_secret)
        VALUES ($1,$1,$2,$3,$4,$5::time,$6::time,$7::int,$8::int,$8::int >= $7::int,$9)`, [id, name, lat, lng, from, to, cap, fill, `dev-bin-secret-${id}`]);
      for (const [slot, g] of slots) await tx.query('INSERT INTO reloop.bin_compartment VALUES ($1,$2,$3)', [id, slot, g]);
    }
    // ----- Điểm cấp phát túi tem: tài xế yêu cầu cấp túi rồi đến đây lấy -----
    await tx.query(`INSERT INTO reloop.issue_point (point_id, name, address, lat, lng, open_hours, phone) VALUES
      ('IP-DH', 'Điểm cấp túi Diên Hồng', 'Hẻm 107 Đào Duy Từ, P. Diên Hồng (cạnh thùng BIN-DH01)', $1, $2, '08:00–20:00', '1900 0000'),
      ('IP-Q1', 'Điểm cấp túi Quận 1', '12 Lê Lợi, P. Bến Nghé, Quận 1', 10.7746, 106.7020, '08:00–17:00', '1900 0000'),
      ('IP-BT', 'Kho ReLoop Bình Thạnh', '720A Điện Biên Phủ, Bình Thạnh (gần Landmark 81)', 10.7950, 106.7218, '08:00–17:00', '1900 0000')`,
      [SEED.place.dh01.lat + 0.00004, SEED.place.dh01.lng + 0.00004]);
    // Thùng và tài khoản dành riêng cho giám sát (NFR-04), không xuất hiện trong gợi ý và số liệu
    await tx.query(`INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, capacity_grams, hidden, device_secret) VALUES ('BIN-MON','BIN-MON','Thùng giám sát (không dùng)',0,0,1000,true,'dev-bin-secret-BIN-MON')`);
    await tx.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at, terms_version) VALUES ('monitor-customer', now(), 'v1-2026-12')`);
    await tx.query(`INSERT INTO reloop.driver (external_driver_id) VALUES ('monitor-driver')`);

    // ----- Voucher (FR-44, 45) -----
    await tx.query(`INSERT INTO reloop.voucher (voucher_id, name, sponsor, kind, points_cost, value_vnd, quantity_total, quantity_left, valid_to, conditions) VALUES
      ('V-BIKE10','Giảm 10.000đ TTAP Bike','TTAP','ride_discount',1000,10000,NULL,NULL,'2027-12-31','Áp cho chuyến TTAP Bike tiếp theo'),
      ('V-CAR20','Giảm 20% TTAP Car, tối đa 25.000đ','TTAP','ride_discount',1200,25000,2000,2000,'2027-03-31','Áp cho chuyến TTAP Car tiếp theo'),
      ('V-HL20','Voucher Highlands 20.000đ','Highlands Coffee','partner',1800,20000,120,120,'2027-01-31','Hóa đơn từ 60.000đ'),
      ('V-BOTTLE','Bình nước từ nhựa tái chế','Green Hub','partner',3000,50000,100,100,'2027-06-30','Nhận tại điểm thu gom')`);
    await tx.query(`INSERT INTO reloop.service_area VALUES
      ('Q1','Quận 1',10.7769,106.7009,3,true), ('BT','Bình Thạnh',10.8106,106.7091,3,true), ('PN','Phú Nhuận',10.7992,106.6803,2,true),
      ('DH','Diên Hồng (Quận 10)',$1,$2,3,true)`, [SEED.place.dh01.lat, SEED.place.dh01.lng]);
    await tx.query(`INSERT INTO reloop.admin (admin_name, email, role, password_hash) VALUES ('Quản trị A',$1,'admin',$2)`,
      [SEED.admin.email, await hashPassword(SEED.admin.password)]);
    // Đơn vị thu gom (bản demo) và tài khoản web của đơn vị: chỉ thấy trang "Lệnh thu gom"
    await tx.query(`INSERT INTO reloop.collector (collector_id, name, phone, email, areas) VALUES
      ('DV-01', 'Công ty Môi trường Xanh', '0283 000 111', 'thugom@moitruongxanh.example', '{}')`);
    await tx.query(`INSERT INTO reloop.admin (admin_name, email, role, password_hash, collector_id) VALUES ('Môi trường Xanh',$1,'collector',$2,'DV-01')`,
      [SEED.collector.email, await hashPassword(SEED.collector.password)]);
    // Thùng Hàng Xanh đã đầy 100%: có sẵn một lệnh thu gom tự tạo để xem thử trang đơn vị thu gom
    await createOrder(tx, 'BIN-BT07', { trigger: 'auto' });

    // Tài xế Hùng: đã tham gia, đã duyệt, bật nhận pin, có túi trống
    const hung = (await tx.query(`INSERT INTO reloop.driver (external_driver_id) VALUES ($1) RETURNING driver_id`, [SEED.driverHung.id])).rows[0].driver_id;
    await tx.query(`INSERT INTO reloop.driver_program (driver_id, vehicle_type, areas, status, quiz_score, quiz_total, quiz_answers, quiz_submitted_at, quiz_passed_at, cert_expires_at, accepting_pins, reviewed_at)
      VALUES ($1,'bike',ARRAY['Q1','BT','DH'],'active',10,10,ARRAY[1,1,0,1,0,2,1,0,2,2],now(),now(),now() + interval '365 days',true,now())`, [hung]);
    const batch = (await tx.query(`INSERT INTO reloop.tag_batch (code, driver_id, issue_point) VALUES ('L-1218-07',$1,'Bình Thạnh') RETURNING batch_id`, [hung])).rows[0].batch_id;
    for (const [code, status] of [['TAG-0040', 'empty'], ['TAG-0041', 'empty'], ['TAG-0043', 'empty'], ['TAG-0044', 'issued']]) {
      await tx.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, batch_id, activated_at) VALUES ($1,$2,$3,$4, CASE WHEN $3='empty' THEN now() END)`,
        [hung, code, status, batch]);
    }
    // Tài xế Mai: đã duyệt nhưng đang tắt nhận pin trong ca
    const mai = (await tx.query(`INSERT INTO reloop.driver (external_driver_id) VALUES ($1) RETURNING driver_id`, [SEED.driverMai.id])).rows[0].driver_id;
    await tx.query(`INSERT INTO reloop.driver_program (driver_id, vehicle_type, areas, status, quiz_score, quiz_total, quiz_answers, quiz_submitted_at, quiz_passed_at, cert_expires_at, accepting_pins, reviewed_at)
      VALUES ($1,'bike',ARRAY['Q1','DH'],'active',9,10,ARRAY[1,1,0,1,0,2,1,0,0,2],now(),now(),now() + interval '365 days',false,now())`, [mai]);
    await tx.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, activated_at) VALUES ($1,'TAG-0090','empty',now())`, [mai]);
    // Tài xế Phúc: chưa tham gia ReLoop

    // ----- Ví tài xế TTAP và tài khoản nhận tiền -----
    await tx.query(`UPDATE veo.drivers SET bank_name = 'Vietcombank', bank_account = '0071000004821' WHERE user_id = $1`, [SEED.driverHung.id]);
    await tx.query(`UPDATE veo.drivers SET bank_name = 'Techcombank', bank_account = '1903000007702' WHERE user_id = $1`, [SEED.driverMai.id]);
    await openingBalance(tx);
  });
}

// Bổ sung cho các tài khoản mẫu có sẵn. Không đặt lại trạng thái tem hay bất cứ chuyến nào.
export async function addSamples(db: Db) {
  if (config.isProduction) throw new Error('Không nạp dữ liệu mẫu trong môi trường vận hành.');
  return withTx(db, async tx => {
    const accounts = [SEED.customer2, SEED.driverHung, SEED.driverMai];
    for (const a of accounts) {
      const exists = await tx.query('SELECT 1 FROM veo.users WHERE id=$1 AND phone=$2', [a.id, a.phone]);
      if (!exists.rowCount) throw new Error('Thiếu tài khoản mẫu ' + a.name + '. Giữ nguyên dữ liệu hiện tại.');
    }
    // Chỉ cập nhật nhãn và địa chỉ ví dụ nguyên bản của đơn vị mẫu V3.
    await tx.query(`UPDATE reloop.collector SET name='Công ty Môi trường Xanh',
      email=CASE WHEN email='thugom.demo@gmail.com' THEN 'thugom@moitruongxanh.example' ELSE email END
      WHERE collector_id='DV-01' AND name='Công ty Môi trường Xanh (demo)'`);
    let tags = 0, trips = 0;
    for (const [driver, codes] of [
      [SEED.driverHung, ['TAG-0045', 'TAG-0046', 'TAG-0047']],
      [SEED.driverMai, ['TAG-0091', 'TAG-0092', 'TAG-0093', 'TAG-0094', 'TAG-0095']]
    ] as const) {
      const d = await tx.query('SELECT driver_id FROM reloop.driver WHERE external_driver_id=$1', [driver.id]);
      if (!d.rowCount) throw new Error('Thiếu hồ sơ ReLoop của ' + driver.name);
      for (const code of codes) {
        const added = await tx.query(`INSERT INTO reloop.qr_tag(driver_id,qr_code,status,activated_at)
          VALUES ($1,$2,'empty',now()) ON CONFLICT(qr_code) DO NOTHING`, [d.rows[0].driver_id,code]);
        tags += added.rowCount ?? 0;
      }
    }
    const market = { name: 'Chợ Bến Thành, Quận 1', lat: 10.7725, lng: 106.698 };
    const library = { name: 'Thư viện Khoa học Tổng hợp, Quận 1', lat: 10.7748, lng: 106.6992 };
    const { pickup, dropoff, dh01 } = SEED.place;
    for (const [id, code, from, to, days, minutes] of [
      ['31000000-0000-4100-8100-000000000001','V-87121',dh01,library,9,21],
      ['31000000-0000-4100-8100-000000000002','V-87482',market,dropoff,5,19],
      ['31000000-0000-4100-8100-000000000003','V-88031',pickup,dh01,2,23]
    ] as const) {
      const km = routeKm(from,to);
      const fare = fareFor('bike',km);
      const created = await tx.query(`INSERT INTO veo.trips
        (id,code,customer_id,driver_id,vehicle_type,pickup,dropoff,distance_km,fare,status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,'bike',$5,$6,$7,$8,'completed',
          now()-make_interval(days=>$9,mins=>$10),now()-make_interval(days=>$9))
        ON CONFLICT DO NOTHING RETURNING updated_at`,
        [id,code,SEED.customer2.id,SEED.driverMai.id,from,to,km,fare,days,minutes]);
      if (!created.rowCount) continue;
      const at = created.rows[0].updated_at;
      await tx.query(`INSERT INTO veo.trip_offers(trip_id,driver_id,status,created_at)
        SELECT id,driver_id,'accepted',created_at FROM veo.trips WHERE id=$1`,[id]);
      await tx.query(`INSERT INTO veo.wallet_entries(user_id,amount,note,ref,created_at)
        VALUES ($1,$2,$3,$4,$5)`, [SEED.driverMai.id,Math.round(fare*DRIVER_SHARE)-fare,
        'Phí nền tảng chuyến ' + code + ' (tiền mặt)','fee:'+id,at]);
      trips++;
    }
    return { trips, tags };
  });
}

// Cài lần đầu chỉ thêm dữ liệu mẫu khi chưa có bảng ứng dụng.
export async function initialize(db: Db) {
  const before = await db.query(`SELECT 1 FROM pg_tables WHERE schemaname IN ('veo','reloop') LIMIT 1`);
  await migrate(db);
  if (before.rowCount) return false;
  await seed(db);
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const db = createPool();
  const init = process.argv.includes('--if-empty');
  (init ? initialize(db) : resetDatabase(db).then(() => seed(db)).then(() => true))
    .then(async seeded => {
      if (seeded && !config.isProduction) await addSamples(db);
      return seeded;
    })
    .then((seeded) => console.log(seeded ? 'Đã nạp dữ liệu mẫu.' : 'Đã cập nhật cấu trúc và giữ dữ liệu cũ.'))
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => db.end());
}
