import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

async function verified(phone: string) {
  const o = await h.call('POST', '/veo/auth/register/otp', undefined, { phone });
  expect(o.body.devCode).toBe('123456');
  const v = await h.call('POST', '/veo/auth/register/verify', undefined, { phone, code: '123456' });
  expect(v.status).toBe(200);
  return v.body.regToken as string;
}

describe('Tự đăng ký bằng số điện thoại, đăng nhập bằng Gmail + mật khẩu', () => {
  it('Khách: SĐT → OTP 123456 → Gmail + mật khẩu → lần sau đăng nhập bằng Gmail', async () => {
    const regToken = await verified('0987654321');
    const r = await h.call('POST', '/veo/auth/register/complete', undefined, { phone: '0987654321', regToken, role: 'customer', name: 'Thu Hà', email: 'ThuHa.Test@Gmail.com', password: 'matkhau1' });
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ name: 'Thu Hà', role: 'customer', email: 'thuha.test@gmail.com', phone: '0987654321' });
    // Mã đăng ký chỉ dùng một lần
    expect((await h.call('POST', '/veo/auth/register/complete', undefined, { phone: '0987654321', regToken, role: 'customer', name: 'Xuân', email: 'x@gmail.com', password: 'matkhau1' })).status).toBe(401);

    const bad = await h.call('POST', '/veo/auth/login', undefined, { email: 'thuha.test@gmail.com', password: 'sai' });
    expect(bad.status).toBe(401);
    const ok = await h.call('POST', '/veo/auth/login', undefined, { email: 'thuha.test@gmail.com', password: 'matkhau1', role: 'customer' });
    expect(ok.body.user.id).toBe(r.body.user.id);
    expect((await h.call('GET', '/veo/me', ok.body.token)).body.user.name).toBe('Thu Hà');
    // Đăng ký lại cùng số thì bị chặn
    expect((await h.call('POST', '/veo/auth/register/otp', undefined, { phone: '0987654321' })).body.code).toBe('phone_taken');
    // Đăng nhập nhầm app
    expect((await h.call('POST', '/veo/auth/login', undefined, { email: 'thuha.test@gmail.com', password: 'matkhau1', role: 'driver' })).status).toBe(403);
  });

  it('Gmail đã dùng thì không đăng ký được; sai OTP bị từ chối', async () => {
    const wrong = await h.call('POST', '/veo/auth/register/otp', undefined, { phone: '0977000111' });
    expect(wrong.status).toBe(200);
    expect((await h.call('POST', '/veo/auth/register/verify', undefined, { phone: '0977000111', code: '000000' })).status).toBe(401);
    const regToken = await verified('0977000111');
    const r = await h.call('POST', '/veo/auth/register/complete', undefined, { phone: '0977000111', regToken, role: 'customer', name: 'Ai Đó', email: 'minhanh.veo@gmail.com', password: 'matkhau1' });
    expect(r.body.code).toBe('email_taken');
  });

  it('Tài xế: đăng ký hồ sơ → chờ duyệt (chưa bật kết nối được) → demo duyệt → chạy được; đăng nhập Gmail đúng tài khoản', async () => {
    const regToken = await verified('0977888999');
    const r = await h.call('POST', '/veo/auth/register/complete', undefined, {
      phone: '0977888999', regToken, role: 'driver', name: 'Phạm Văn Toàn', email: 'toan.taixe@gmail.com', password: 'taixe123',
      driver: { dob: '12/05/1995', idNumber: '079095012345', address: '25 Nguyễn Trãi, Quận 5', vehicleType: 'bike', vehicleName: 'Honda Air Blade 125', plate: '59-h1 456.78', color: 'Đen', licenseNo: '790123456789', licenseClass: 'A1', areas: ['Quận 1', 'Quận 10'] }
    });
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ role: 'driver', driverStatus: 'pending', plate: '59-H1 456.78', vehicleName: 'Honda Air Blade 125 đen' });
    const t = r.body.token;
    expect((await h.call('PATCH', '/veo/driver/status', t, { online: true, lat: 10.76, lng: 106.66 })).status).toBe(403);
    expect((await h.call('POST', '/veo/driver/demo-approve', t)).body.user.driverStatus).toBe('active');
    expect((await h.call('PATCH', '/veo/driver/status', t, { online: true, lat: 10.76, lng: 106.66 })).status).toBe(200);
    expect((await h.call('PATCH', '/veo/driver/location', t, { lat: 10.761, lng: 106.667 })).status).toBe(200);
    const me = (await h.call('GET', '/veo/me', t)).body.user;
    expect([me.lat, me.lng]).toEqual([10.761, 106.667]);
    const login = await h.call('POST', '/veo/auth/login', undefined, { email: 'toan.taixe@gmail.com', password: 'taixe123', role: 'driver' });
    expect(login.body.user.id).toBe(r.body.user.id);
  });

  it('Tài khoản mẫu đăng nhập được bằng Gmail + mật khẩu 123456', async () => {
    const r = await h.call('POST', '/veo/auth/login', undefined, { email: 'hung.veo@gmail.com', password: '123456', role: 'driver' });
    expect(r.body.user).toMatchObject({ name: 'Trần Văn Hùng', driverStatus: 'active' });
  });

  it('Web quản trị TTAP duyệt hồ sơ tài xế: từ chối kèm lý do → tài xế gửi lại → duyệt → lên ca được', async () => {
    const regToken = await verified('0966111222');
    const r = await h.call('POST', '/veo/auth/register/complete', undefined, {
      phone: '0966111222', regToken, role: 'driver', name: 'Lê Văn Tài', email: 'tai.taixe@gmail.com', password: 'taixe123',
      driver: { vehicleType: 'bike', vehicleName: 'Yamaha Sirius', plate: '59-X2 111.22', idNumber: '079095099999', licenseNo: '790999', licenseClass: 'A1', areas: ['Quận 10'], docs: ['CCCD mặt trước', 'Giấy phép lái xe'] }
    });
    const t = r.body.token; const id = r.body.user.id;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64');
    await h.call('POST', '/veo/driver/documents', t, { kind: 'license', photoBase64: jpeg });

    // Hồ sơ tài xế TTAP do web quản trị TTAP duyệt; quản trị ReLoop không còn xem được
    const reloopAdmin = await h.adminLogin();
    expect((await h.call('GET', '/reloop/v1/admin/veo-drivers?status=pending', reloopAdmin)).status).toBe(404);
    expect((await h.call('GET', '/veo/admin/drivers', reloopAdmin)).status).toBe(401);
    expect((await h.call('GET', '/veo/admin/drivers', t)).status).toBe(401);                       // phiên tài xế không dùng được
    expect((await h.call('POST', '/veo/admin/login', undefined, { email: 'admin@veo.local', password: 'sai' })).status).toBe(401);
    const admin = await h.veoAdminLogin();
    expect((await h.call('GET', '/veo/admin/overview', admin)).body.pendingSignups).toBe(1);
    const list = await h.call('GET', '/veo/admin/drivers?status=pending', admin);
    expect(list.body.counts.pending).toBe(1);
    expect(list.body.drivers).toHaveLength(1);
    expect(list.body.drivers[0]).toMatchObject({ userId: id, name: 'Lê Văn Tài', phone: '0966111222', email: 'tai.taixe@gmail.com', plate: '59-X2 111.22',
      idNumber: '079095099999', licenseClass: 'A1', areas: ['Quận 10'], status: 'pending', documents: [{ kind: 'license', label: 'Giấy phép lái xe' }] });

    // Thiếu ảnh CCCD → không duyệt được
    expect((await h.call('POST', `/veo/admin/drivers/${id}/review`, admin, { decision: 'approve' })).body).toMatchObject({ code: 'docs_missing' });
    expect((await h.call('POST', `/veo/admin/drivers/${id}/review`, admin, { decision: 'reject' })).body.code).toBe('note_required');
    expect((await h.call('POST', `/veo/admin/drivers/${id}/review`, admin, { decision: 'reject', note: 'Thiếu ảnh CCCD hai mặt' })).body.status).toBe('rejected');
    const me = (await h.call('GET', '/veo/me', t)).body.user;
    expect(me).toMatchObject({ driverStatus: 'rejected', reviewNote: 'Thiếu ảnh CCCD hai mặt' });
    expect((await h.call('PATCH', '/veo/driver/status', t, { online: true, lat: 10.76, lng: 106.66 })).status).toBe(403);
    const notes = (await h.call('GET', '/veo/notifications', t)).body.notifications;
    expect(notes[0].title).toBe('Hồ sơ tài xế chưa được duyệt');

    for (const kind of ['id_front', 'id_back']) await h.call('POST', '/veo/driver/documents', t, { kind, photoBase64: jpeg });
    expect((await h.call('POST', '/veo/driver/resubmit', t)).body.user.driverStatus).toBe('pending');
    expect((await h.call('POST', `/veo/admin/drivers/${id}/review`, admin, { decision: 'approve' })).body.status).toBe('active');
    expect((await h.call('POST', `/veo/admin/drivers/${id}/review`, admin, { decision: 'approve' })).body.code).toBe('not_pending');
    expect((await h.call('PATCH', '/veo/driver/status', t, { online: true, lat: 10.76, lng: 106.66 })).status).toBe(200);
    expect((await h.call('GET', '/veo/admin/drivers?status=active', admin)).body.drivers.find((d: any) => d.userId === id)).toMatchObject({ reviewedBy: 'Vận hành TTAP', docsUpdated: false });

    // Đã duyệt rồi tài xế đổi ảnh đại diện (ảnh chân dung) → TTAP thấy cờ "giấy tờ cập nhật", xem xong thì bỏ cờ
    await new Promise((r) => setTimeout(r, 20));
    expect((await h.call('POST', '/veo/driver/documents', t, { kind: 'portrait', photoBase64: jpeg })).status).toBe(201);
    expect((await h.call('GET', '/veo/driver/documents/portrait', t)).body).toMatchObject({ kind: 'portrait', mime: 'image/jpeg' });
    expect((await h.call('GET', '/veo/admin/overview', admin)).body.docUpdates).toBe(1);
    const upd = (await h.call('GET', '/veo/admin/drivers?status=updated', admin)).body.drivers;
    expect(upd).toHaveLength(1);
    expect(upd[0].documents.find((x: any) => x.kind === 'portrait')).toMatchObject({ updatedAfterReview: true });
    await h.call('POST', `/veo/admin/drivers/${id}/docs-checked`, admin);
    expect((await h.call('GET', '/veo/admin/drivers?status=updated', admin)).body.drivers).toHaveLength(0);
  });
});
