import { randomInt, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeVeoCtx } from '../src/veo/context.js';
import { retryBatterySync } from '../src/veo/dispatch.js';
import { declaration, dropoff, SEED, setup, type Harness } from './helpers.js';
import { depositAndWeigh, pickedUp } from './deposit-helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });
const pickup = SEED.place.dh01;
const request = { pickup, dropoff, vehicleType: 'bike' };
const book = (token: string, extra = {}) => h.call('POST', '/veo/trips', token, { ...request, ...extra });
async function driver() {
  const token = await h.veoLogin(SEED.driverHung.phone);
  await h.call('PATCH', '/veo/driver/status', token, { online: true, ...SEED.testDrivers.hung });
  return token;
}
async function withPin() {
  const c = await h.customerReady();
  const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
  return { ...c, sub };
}
function interrupt(path: string, statusCode: number, body: unknown, afterWrite = false) {
  const inject = h.app.inject.bind(h.app);
  return vi.spyOn(h.app, 'inject').mockImplementation((async (options: any) => {
    if (!options.url.startsWith('/integration/v1/') || !options.url.endsWith(path)) return inject(options);
    if (afterWrite) await inject(options);
    return { statusCode, body: JSON.stringify(body) };
  }) as any);
}

it('Không khởi hành khi mất phản hồi, thiếu lượt gửi hoặc nhận trạng thái của lượt khác', async () => {
  const d = await driver();
  const c = await withPin();
  const t = await book(c.veo, { reloopSubmissionId: c.sub.id });
  const o = (await h.call('GET', '/veo/driver/offers', d)).body.offers[0];
  const accept = `/veo/driver/offers/${o.offerId}/accept`;
  const fail = interrupt('/driver-assigned', 500, {});
  expect((await h.call('POST', accept, d)).body.code).toBe('battery_unavailable');
  fail.mockRestore();
  expect((await h.call('POST', accept, d)).body.status).toBe('assigned');
  const step = `/veo/driver/trips/${t.body.id}/`;
  await h.call('POST', step + 'arrived', d);
  for (const [status, body] of [[500, {}], [200, { hasBattery: false }], [200, { hasBattery: true, submission: { id: 'other', status: 'picked_up' } }]] as const) {
    const spy = interrupt('/battery', status, body);
    expect((await h.call('POST', step + 'start', d)).body.code).toBe('battery_unavailable');
    spy.mockRestore();
  }
  expect((await h.call('POST', step + 'start', d)).body.code).toBe('battery_pending');
});

it('Mất phản hồi đặt xe sau khi đã gắn pin thì hủy chuyến và trả lượt về bản nháp', async () => {
  const c = await withPin();
  interrupt('/battery-booked', 500, {}, true);
  expect((await book(c.veo, { reloopSubmissionId: c.sub.id })).body.code).toBe('battery_booking_failed');
  expect((await h.call('GET', `/reloop/v1/submissions/${c.sub.id}`, c.reloop)).body.status).toBe('draft');
  expect((await h.db.query('SELECT status FROM veo.trips WHERE reloop_submission_id = $1', [c.sub.id])).rows[0].status).toBe('cancelled');
});

it.each([false, true])('Chỉ tách pin khi lưu thành công, có thể thử lại nếu mất phản hồi sau khi ghi (%s)', async afterWrite => {
  const c = await withPin();
  const spy = interrupt('/no-eligible-driver', afterWrite ? 500 : 200, { saved: false }, afterWrite);
  const t = await book(c.veo, { reloopSubmissionId: c.sub.id });
  expect(t.body.batterySyncPending).toBe(true);
  const row = async () => (await h.db.query('SELECT * FROM veo.trips WHERE id = $1', [t.body.id])).rows[0];
  expect(await row()).toMatchObject({ status: 'no_driver', reloop_submission_id: c.sub.id, battery_note: null, battery_sync: { action: 'hold' } });
  spy.mockRestore();
  await h.db.query("UPDATE veo.trips SET updated_at = now() - interval '10 seconds'");
  await retryBatterySync(makeVeoCtx(h.app, h.db));
  expect(await row()).toMatchObject({ reloop_submission_id: null, battery_note: { submissionId: c.sub.id }, battery_sync: null });
});

it.each([true, false])('Hết 180 giây dù lời mời còn mới, không nhận hoặc chuyển cho tài xế kế tiếp (%s)', async accept => {
  const d = await driver();
  const c = await h.customerReady();
  const t = await book(c.veo);
  const o = (await h.call('GET', '/veo/driver/offers', d)).body.offers[0];
  await h.db.query("UPDATE veo.trips SET created_at = now() - interval '181 seconds' WHERE id = $1", [t.body.id]);
  if (accept) expect((await h.call('POST', `/veo/driver/offers/${o.offerId}/accept`, d)).status).toBe(409);
  expect((await h.call('GET', '/veo/trips/current', c.veo)).body.trip.status).toBe('no_driver');
  expect((await h.db.query("SELECT status FROM veo.trip_offers WHERE trip_id = $1", [t.body.id])).rows).toEqual([{ status: 'expired' }]);
});

it('1.000 điểm đổi 20.000đ độc lập với tên, mã xe máy và ô tô chỉ áp dụng đúng loại', async () => {
  const c = await h.customerReady();
  const admin = await h.adminLogin();
  const me = (await h.call('GET', '/reloop/v1/me', c.reloop)).body;
  await h.db.query("INSERT INTO reloop.point_entry (customer_id,delta,kind,ref_key) VALUES ($1,2500,'adjust','test:credit')", [me.customerId]);
  const v = { name: 'Quà tháng này', sponsor: 'TTAP', pointsCost: 1000, kind: 'ride_discount', vehicleScope: 'bike', valueVnd: 20000, quantity: 1, validTo: '2099-01-01' };
  const create = (valueVnd: number) => h.call('POST', '/reloop/v1/admin/vouchers', admin, { ...v, valueVnd });
  expect((await create(0)).status).toBe(422);
  const id = (await create(20000)).body.id;
  const redeem = async (id: string) => (await h.call('POST', `/reloop/v1/vouchers/${id}/redeem`, c.reloop)).body;
  const bike = await redeem(id);
  expect(bike.balance).toBe(1500);
  const car = await redeem('V-CAR20');
  const p = (await h.call('GET', '/veo/promos', c.veo)).body.promos;
  expect(p).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: bike.code, discountVnd: 20000, vehicleScope: 'bike' }),
    expect.objectContaining({ code: car.code, discountPct: 20, maxVnd: 25000, vehicleScope: 'car' })
  ]));
  for (const vehicleType of ['car4', 'car7']) {
    expect((await book(c.veo, { vehicleType, promoCode: bike.code })).body.code).toBe('promo_vehicle_mismatch');
  }
  expect((await book(c.veo, { promoCode: car.code })).body.code).toBe('promo_vehicle_mismatch');
  const ride = (await book(c.veo, { promoCode: bike.code })).body;
  expect(ride.discount).toBe(Math.min(ride.fare, 20000));
  const auto = (await book(c.veo, { vehicleType: 'car7', promoCode: car.code })).body;
  expect(auto.discount).toBe(Math.min(25000, Math.round(auto.fare * 0.2)));
});

it('Thống kê tính hết ngày Việt Nam và loại mã đã hết số lượng', async () => {
  await h.db.query(`UPDATE reloop.voucher SET valid_to = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
    quantity_left = CASE WHEN voucher_id = 'V-CAR20' THEN 1 ELSE 0 END`);
  const { body } = await h.call('GET', '/reloop/v1/admin/vouchers', await h.adminLogin());
  expect(body.stats.open).toBe(1);
  expect(body.vouchers.filter((v: any) => v.status === 'open')).toHaveLength(1);
});

it('Không ghi nhận dọn thùng nếu thiếu khối lượng hoặc khối lượng bằng 0', async () => {
  const admin = await h.adminLogin();
  for (const removedKg of [undefined, '', 0, -1]) {
    const result = await h.call('POST', '/reloop/v1/admin/bins/BIN-BT07/cleanings', admin, { removedKg });
    expect(result.status).toBe(400);
  }
  expect((await h.db.query("SELECT fill_grams FROM reloop.bin WHERE bin_id = 'BIN-BT07'")).rows[0].fill_grams).toBeGreaterThan(0);
});

it('Số +84 có khoảng trắng và đầu 0 đăng nhập cùng tài khoản', async () => {
  const phone = '09' + String(randomInt(10000000, 100000000));
  const password = randomUUID();
  const otp = await h.call('POST', '/veo/auth/register/otp', undefined, { phone });
  const verified = await h.call('POST', '/veo/auth/register/verify', undefined, { phone, code: otp.body.devCode });
  const account = await h.call('POST', '/veo/auth/register/complete', undefined, {
    phone, regToken: verified.body.regToken, role: 'customer', name: 'Kiểm thử', email: 'login@example.test', password
  });
  expect(account.status).toBe(201);
  for (const email of [phone, '+84 ' + phone.slice(1)]) {
    const result = await h.call('POST', '/veo/auth/login', undefined, { email, password, role: 'customer' });
    expect(result.body.user.id).toBe(account.body.user.id);
  }
});

it('Hai người duyệt cùng hồ sơ thì chỉ một quyết định thành công', async () => {
  const token = await h.adminLogin();
  const id = (await h.db.query(`UPDATE reloop.driver_program SET status = 'pending_review' WHERE driver_id =
    (SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1) RETURNING driver_id`, [SEED.driverHung.id])).rows[0].driver_id;
  const results = await Promise.all(['approve','reject'].map(decision =>
    h.call('POST', `/reloop/v1/admin/drivers/${id}/review`, token, { decision, note: 'Kiểm tra lại hồ sơ' })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
});

it('Đối soát theo ngưỡng lúc khai báo dù cấu hình đã đổi', async () => {
  const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
  const [bag] = await pickedUp(h, hung, 1, 100);
  await h.db.query('UPDATE reloop.battery_submission SET config_version = 1 WHERE submission_id = $1', [bag.id]);
  expect((await h.call('PUT', '/reloop/v1/admin/config', await h.adminLogin(), { weigh_match_pct: 10 })).status).toBe(200);
  await depositAndWeigh(h, hung, bag, 112);
  expect((await h.db.query('SELECT reconcile_result FROM reloop.battery_submission WHERE submission_id = $1', [bag.id])).rows[0].reconcile_result).toBe('match');
});

it('Mã tăng từ 9999 lên 10000 mà không mất chữ số', async () => {
  const c = await h.customerReady();
  await h.db.query("SELECT setval('reloop.submission_code_seq',9999)");
  const s = await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration());
  expect(s.body.code).toMatch(/-10000$/);
  expect((await h.db.query('SELECT reloop.code_suffix(1) AS small, reloop.code_suffix(100000) AS big')).rows[0]).toEqual({ small: '0001', big: '100000' });
});

it('Xác nhận khách chủ động hủy lượt gửi vẫn cho phép khởi hành', async () => {
  const d = await driver();
  const c = await withPin();
  const t = await book(c.veo, { reloopSubmissionId: c.sub.id });
  const o = (await h.call('GET', '/veo/driver/offers', d)).body.offers[0];
  expect((await h.call('POST', `/veo/driver/offers/${o.offerId}/accept`, d)).body.status).toBe('assigned');
  await h.call('POST', `/veo/driver/trips/${t.body.id}/arrived`, d);
  expect((await h.call('POST', `/reloop/v1/submissions/${c.sub.id}/cancel`, c.reloop)).status).toBe(200);
  expect((await h.call('POST', `/veo/driver/trips/${t.body.id}/start`, d)).body.status).toBe('in_progress');
});

it('TTAP chỉ ghi một quyết định và một thông báo khi duyệt hồ sơ đồng thời', async () => {
  const id = SEED.driverHung.id;
  const admin = await h.veoAdminLogin();
  await h.db.query("UPDATE veo.drivers SET profile = '{}', status = 'pending' WHERE user_id = $1", [id]);
  await h.db.query(`INSERT INTO veo.driver_documents(user_id,kind,file)
    SELECT $1, kind, 'test' FROM unnest(ARRAY['id_front','id_back','license']) kind ON CONFLICT DO NOTHING`, [id]);
  const count = async () => (await h.db.query("SELECT count(*)::int AS n FROM veo.notifications WHERE user_id = $1", [id])).rows[0].n;
  const before = await count();
  const results = await Promise.all(['approve', 'reject'].map(decision =>
    h.call('POST', `/veo/admin/drivers/${id}/review`, admin, { decision, note: 'Kiểm tra hồ sơ' })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await count()).toBe(before + 1);
});
