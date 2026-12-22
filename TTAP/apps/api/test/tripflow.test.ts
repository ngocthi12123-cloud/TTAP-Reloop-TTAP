import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declaration, dropoff, SEED, setup, type Harness } from './helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });
const pickup = { name: SEED.place.dh01.name, lat: SEED.place.dh01.lat, lng: SEED.place.dh01.lng };
const online = async (who: 'hung' | 'mai' | 'phuc') => {
  const phone = { hung: SEED.driverHung.phone, mai: SEED.driverMai.phone, phuc: SEED.driverPhuc.phone }[who];
  const t = await h.veoLogin(phone);
  await h.call('PATCH', '/veo/driver/status', t, { online: true, ...SEED.testDrivers[who] });
  return t;
};
const ageOffers = (sec: number) => h.db.query(`UPDATE veo.trip_offers SET created_at = now() - make_interval(secs => $1) WHERE status = 'pending'`, [sec]);

describe('Lời mời tự hết hạn phía máy chủ', () => {
  it('Tài xế không phản hồi 20 giây → máy chủ hủy, mời người kế tiếp; hết người → báo khách', async () => {
    const phuc = await online('phuc'); const mai = await online('mai');
    const c = await h.customerReady();
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike' })).body;
    expect((await h.call('GET', '/veo/driver/offers', phuc)).body.offers).toHaveLength(1);
    await ageOffers(25);
    await h.call('GET', '/veo/trips/current', c.veo);         // app khách hỏi trạng thái → máy chủ dọn lời mời quá hạn
    expect((await h.call('GET', '/veo/driver/offers', phuc)).body.offers).toHaveLength(0);
    expect((await h.call('GET', '/veo/driver/offers', mai)).body.offers).toHaveLength(1);
    const pn = (await h.call('GET', '/veo/notifications', phuc)).body.notifications;
    expect(pn[0].title).toBe('Đơn đã chuyển cho tài xế khác');
    await ageOffers(25);
    const cur = (await h.call('GET', '/veo/trips/current', c.veo)).body.trip;
    expect(cur.id).toBe(t.id);
    expect(cur.status).toBe('no_driver');
  });

  it('Tìm quá 3 phút mà không có lời mời nào đang chờ → dừng, giữ pin "Chờ ghép"', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const hung = await online('hung');
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    const o = (await h.call('GET', '/veo/driver/offers', hung)).body.offers[0];
    // Hùng ngắt kết nối nhưng đơn vẫn chờ → hết hạn; không còn ai → no_driver
    await h.call('PATCH', '/veo/driver/status', hung, { online: false });
    await h.db.query(`UPDATE veo.trips SET created_at = now() - interval '200 seconds' WHERE id = $1`, [t.id]);
    await ageOffers(25);
    const cur = (await h.call('GET', '/veo/trips/current', c.veo)).body.trip;
    expect(cur.status).toBe('no_driver');
    expect((await h.call('GET', `/reloop/v1/submissions/${sub.id}`, c.reloop)).body.status).toBe('held');
    expect(o.offerId).toBeTruthy();
  });
});

describe('Nhận đơn có pin khi túi đã đầy', () => {
  it('Tài xế chọn "túi đầy" → vẫn nhận chuyến, pin Chờ ghép với lý do, tự tắt nhận pin', async () => {
    const hung = await online('hung');
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    const o = (await h.call('GET', '/veo/driver/offers', hung)).body.offers[0];
    const acc = await h.call('POST', `/veo/driver/offers/${o.offerId}/accept`, hung, { bagFull: true });
    expect(acc.body).toMatchObject({ status: 'assigned', hasBattery: false });
    expect((await h.call('GET', `/veo/trips/${t.id}`, c.veo)).body.batteryHeld).toMatchObject({ code: sub.code, reason: 'Túi thu gom của tài xế đã đầy' });
    expect((await h.call('GET', '/veo/driver/reloop-shift', hung)).body.acceptingPins).toBe(false);
  });
});

describe('Chat và gọi trong chuyến', () => {
  it('Hai bên nhắn qua lại, có chấm tin mới, thấy số để gọi; chuyến xong thì khóa chat; người ngoài không xem được', async () => {
    const phuc = await online('phuc');
    const c = await h.customerReady();
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike' })).body;
    expect((await h.call('GET', `/veo/trips/${t.id}/messages`, c.veo)).status).toBe(404);   // chưa có tài xế
    const o = (await h.call('GET', '/veo/driver/offers', phuc)).body.offers[0];
    await h.call('POST', `/veo/driver/offers/${o.offerId}/accept`, phuc);
    expect((await h.call('POST', `/veo/trips/${t.id}/messages`, phuc, { body: 'Tôi đang tới, 3 phút nữa' })).status).toBe(201);
    expect((await h.call('GET', `/veo/trips/${t.id}`, c.veo)).body.unreadMessages).toBe(1);
    const m = (await h.call('GET', `/veo/trips/${t.id}/messages`, c.veo)).body;
    expect(m).toMatchObject({ canSend: true, peer: { name: 'Nguyễn Văn Phúc', phone: SEED.driverPhuc.phone } });
    expect(m.messages[0]).toMatchObject({ body: 'Tôi đang tới, 3 phút nữa', mine: false });
    expect((await h.call('GET', `/veo/trips/${t.id}`, c.veo)).body.unreadMessages).toBe(0);
    await h.call('POST', `/veo/trips/${t.id}/messages`, c.veo, { body: 'Mình đứng trước hẻm 107' });
    expect((await h.call('GET', '/veo/driver/trips/current', phuc)).body.trip.unreadMessages).toBe(1);
    const other = await h.veoLogin(SEED.customer2.phone);
    expect((await h.call('GET', `/veo/trips/${t.id}/messages`, other)).status).toBe(404);
    for (const s of ['arrived', 'start', 'complete']) await h.call('POST', `/veo/driver/trips/${t.id}/${s}`, phuc);
    expect((await h.call('POST', `/veo/trips/${t.id}/messages`, c.veo, { body: 'Cảm ơn' })).body.code).toBe('chat_closed');
  });
});

describe('Tài khoản: quên mật khẩu, đổi mật khẩu, sửa hồ sơ, ảnh giấy tờ', () => {
  it('Quên mật khẩu bằng SĐT + OTP → đăng nhập Gmail bằng mật khẩu mới', async () => {
    expect((await h.call('POST', '/veo/auth/password/otp', undefined, { phone: '0999999999' })).status).toBe(404);
    expect((await h.call('POST', '/veo/auth/password/otp', undefined, { phone: SEED.customer.phone })).body.devCode).toBe('123456');
    const r = await h.call('POST', '/veo/auth/password/reset', undefined, { phone: SEED.customer.phone, code: '123456', password: 'moi12345', role: 'customer' });
    expect(r.body.user.name).toBe('Minh Anh');
    expect((await h.call('POST', '/veo/auth/login', undefined, { email: 'minhanh.veo@gmail.com', password: '123456' })).status).toBe(401);
    expect((await h.call('POST', '/veo/auth/login', undefined, { email: 'minhanh.veo@gmail.com', password: 'moi12345' })).status).toBe(200);
  });

  it('Đổi mật khẩu cần mật khẩu cũ; sửa tên, Gmail (không trùng)', async () => {
    const t = await h.veoLogin(SEED.customer.phone);
    expect((await h.call('POST', '/veo/me/password', t, { current: 'sai', password: 'abc12345' })).status).toBe(401);
    expect((await h.call('POST', '/veo/me/password', t, { current: '123456', password: 'abc12345' })).status).toBe(200);
    expect((await h.call('PATCH', '/veo/me', t, { email: 'hung.veo@gmail.com' })).body.code).toBe('email_taken');
    const u = (await h.call('PATCH', '/veo/me', t, { name: 'Minh Anh Nguyễn', email: 'MinhAnh.Moi@gmail.com' })).body.user;
    expect(u).toMatchObject({ name: 'Minh Anh Nguyễn', email: 'minhanh.moi@gmail.com' });
    expect((await h.call('POST', '/veo/auth/login', undefined, { email: 'minhanh.moi@gmail.com', password: 'abc12345' })).status).toBe(200);
  });

  it('Tài xế tải ảnh giấy tờ (mã hóa), quản trị TTAP xem được ảnh khi duyệt', async () => {
    const o = await h.call('POST', '/veo/auth/register/otp', undefined, { phone: '0955000111' });
    const v = await h.call('POST', '/veo/auth/register/verify', undefined, { phone: '0955000111', code: o.body.devCode });
    const r = await h.call('POST', '/veo/auth/register/complete', undefined, { phone: '0955000111', regToken: v.body.regToken, role: 'driver', name: 'Đỗ Văn Ảnh', email: 'anh.taixe@gmail.com', password: 'taixe123',
      driver: { vehicleType: 'bike', vehicleName: 'Honda Vision', plate: '59-A1 000.11', areas: ['Quận 10'] } });
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64');
    expect((await h.call('POST', '/veo/driver/documents', r.body.token, { kind: 'license', photoBase64: jpeg })).status).toBe(201);
    expect((await h.call('GET', '/veo/me', r.body.token)).body.user.documents).toEqual(['license']);
    const admin = await h.veoAdminLogin();
    const d = (await h.call('GET', '/veo/admin/drivers?status=pending', admin)).body.drivers[0];
    expect(d.documents).toMatchObject([{ kind: 'license', label: 'Giấy phép lái xe' }]);
    const img = await h.app.inject({ method: 'GET', url: `/veo/admin/drivers/${d.userId}/documents/license`, headers: { authorization: `Bearer ${admin}` } });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toContain('image/jpeg');
    expect(img.rawPayload.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  });
});
