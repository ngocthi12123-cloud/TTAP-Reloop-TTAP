import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { declaration, dropoff, outside, pickup, scan, SEED, setup, type Harness } from './helpers.js';

/**
 * Luồng GĐ1–2 đầy đủ, đúng thứ tự trên bảng thiết kế:
 * khách khai báo → đặt xe kèm pin → chỉ tài xế đủ điều kiện được ghép → tài xế quét túi → khách được báo.
 */
describe('Luồng gửi pin kèm chuyến xe (GĐ1–2)', () => {
  let h: Harness;
  const s: Record<string, any> = {};
  beforeAll(async () => { h = await setup(); });
  afterAll(async () => { await h.close(); });

  it('FR-04: chỉ hiện "Gửi pin cũ" trong khu vực có thùng', async () => {
    s.veo = await h.veoLogin(SEED.customer.phone);
    const inArea = await h.call('GET', `/veo/reloop/availability?lat=${pickup.lat}&lng=${pickup.lng}`, s.veo);
    expect(inArea.body.show).toBe(true);
    const outArea = await h.call('GET', `/veo/reloop/availability?lat=${outside.lat}&lng=${outside.lng}`, s.veo);
    expect(outArea.body.show).toBe(false);
  });

  it('FR-01: liên kết tài khoản TTAP, không tạo tài khoản mới; cần cấp quyền trước', async () => {
    const noGrant = await h.call('POST', '/veo/miniapps/reloop/link-token', s.veo);
    expect(noGrant.status).toBe(422);
    s.reloop = await h.reloopLink(s.veo);
    const again = await h.reloopLink(s.veo);       // liên kết lần hai vẫn ra cùng một khách
    const me1 = await h.call('GET', '/reloop/v1/me', s.reloop);
    const me2 = await h.call('GET', '/reloop/v1/me', again);
    expect(me1.body.customerId).toBe(me2.body.customerId);
    expect(me1.body.termsAccepted).toBe(false);
    const n = await h.db.query("SELECT count(*)::int AS n, max(customer_name) AS name FROM reloop.customer WHERE external_customer_id NOT LIKE 'monitor-%'");
    expect(n.rows[0]).toEqual({ n: 1, name: null });   // không lưu tên khách
  });

  it('FR-02: chưa đồng ý điều khoản thì không tạo được lượt gửi', async () => {
    const r = await h.call('POST', '/reloop/v1/submissions', s.reloop, declaration());
    expect(r.status).toBe(403);
    const c = await h.call('POST', '/reloop/v1/me/consent', s.reloop, { accepted: true });
    expect(c.body.termsAccepted).toBe(true);
  });

  it('FR-07, 08, 10: chặn pin nguy hiểm, chặn vượt ngưỡng, ước tính điểm', async () => {
    const hz = await h.call('POST', '/reloop/v1/estimate', s.reloop, { items: [{ batteryTypeId: 'AA', quantity: 2 }], hazards: ['swollen'] });
    expect(hz.body.blocked.code).toBe('hazardous_battery');
    const over = await h.call('POST', '/reloop/v1/estimate', s.reloop, { items: [{ batteryTypeId: 'AA', quantity: 21 }] });
    expect(over.body.blocked.code).toBe('over_safety_limit');
    const ok = await h.call('POST', '/reloop/v1/estimate', s.reloop, { items: [{ batteryTypeId: 'AA', quantity: 4 }, { batteryTypeId: 'AAA', quantity: 2 }] });
    expect(ok.body).toMatchObject({ totalCount: 6, estimatedGrams: 120, estimatedPoints: 240, blocked: null });
  });

  it('FR-09, 11: phải xác nhận an toàn; tạo lượt gửi ở trạng thái chờ gắn chuyến', async () => {
    const noSafety = await h.call('POST', '/reloop/v1/submissions', s.reloop, { ...declaration(), safety: { tapedTerminals: true, noSwellingOrLeak: false } });
    expect(noSafety.status).toBe(422);
    const r = await h.call('POST', '/reloop/v1/submissions', s.reloop, declaration());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'draft', totalCount: 6, estimatedGrams: 120, canEdit: true });
    expect(r.body.code).toMatch(/^S-\d{4}-\d{4}$/);
    s.sub = r.body;
  });

  it('Tài xế lên ca: Hùng đủ điều kiện, Mai tắt nhận pin, Phúc chưa tham gia', async () => {
    s.hung = await h.veoLogin(SEED.driverHung.phone);
    s.mai = await h.veoLogin(SEED.driverMai.phone);
    s.phuc = await h.veoLogin(SEED.driverPhuc.phone);
    // Phúc đứng gần điểm đón nhất
    await h.call('PATCH', '/veo/driver/status', s.phuc, { online: true, lat: pickup.lat, lng: pickup.lng });
    await h.call('PATCH', '/veo/driver/status', s.mai, { online: true, lat: pickup.lat + 0.001, lng: pickup.lng });
    await h.call('PATCH', '/veo/driver/status', s.hung, { online: true, lat: pickup.lat + 0.004, lng: pickup.lng });
  });

  it('FR-21, 22: đặt xe kèm pin → lượt gửi "Chờ tài xế nhận", chỉ Hùng nhận được lời mời', async () => {
    const t = await h.call('POST', '/veo/trips', s.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: s.sub.id });
    expect(t.status).toBe(201);
    expect(t.body.hasBattery).toBe(true);
    expect(t.body.battery.status).toBe('waiting_driver');
    s.trip = t.body;
    expect((await h.call('GET', '/veo/driver/offers', s.phuc)).body.offers).toHaveLength(0);
    expect((await h.call('GET', '/veo/driver/offers', s.mai)).body.offers).toHaveLength(0);
    const offers = (await h.call('GET', '/veo/driver/offers', s.hung)).body.offers;
    expect(offers).toHaveLength(1);
    // FR-23: đơn có "Có pin" và nội dung khai báo
    expect(offers[0].trip.hasBattery).toBe(true);
    expect(offers[0].trip.battery.items.map((i: any) => i.batteryTypeId)).toEqual(['AA', 'AAA']);
    s.offerId = offers[0].offerId;
  });

  it('Tài xế nhận chuyến → ReLoop ghi nhận tài xế được phân công', async () => {
    const r = await h.call('POST', `/veo/driver/offers/${s.offerId}/accept`, s.hung);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('assigned');
    s.hungReloop = await h.reloopLink(s.hung);
    const subs = await h.call('GET', '/reloop/v1/driver/submissions', s.hungReloop);
    expect(subs.body.submissions[0]).toMatchObject({ id: s.sub.id, status: 'waiting_driver' });
    s.version = subs.body.submissions[0].version;
  });

  it('Chưa quét túi thì chưa được bắt đầu chuyến', async () => {
    await h.call('POST', `/veo/driver/trips/${s.trip.id}/arrived`, s.hung);
    const start = await h.call('POST', `/veo/driver/trips/${s.trip.id}/start`, s.hung);
    expect(start.status).toBe(409);
    expect(start.body.code).toBe('battery_pending');
  });

  it('FR-24, 25, 27: quét tem túi hợp lệ → gắn túi, khách nhận thông báo', async () => {
    const body = scan('TAG-0040', s.sub.id, { basedOnVersion: s.version });
    const r = await h.call('POST', '/reloop/v1/driver/scans', s.hungReloop, body);
    expect(r.body).toMatchObject({ result: 'accepted', qrCode: 'TAG-0040' });
    // Gửi lại đúng lượt quét đó: cùng kết quả, không xử lý lần hai
    const again = await h.call('POST', '/reloop/v1/driver/scans', s.hungReloop, body);
    expect(again.body.result).toBe('accepted');
    const scans = await h.db.query('SELECT count(*)::int AS n FROM reloop.scan_event WHERE submission_id = $1', [s.sub.id]);
    expect(scans.rows[0].n).toBe(1);
    const notes = await h.call('GET', '/veo/notifications', s.veo);
    expect(notes.body.notifications.filter((n: any) => n.source === 'reloop' && n.title === 'Tài xế đã nhận pin')).toHaveLength(1);
    const mine = await h.call('GET', `/reloop/v1/submissions/${s.sub.id}`, s.reloop);
    expect(mine.body).toMatchObject({ status: 'picked_up', statusLabel: 'Tài xế đã nhận pin', qrCode: 'TAG-0040', canEdit: false });
    expect(mine.body.events.map((e: any) => e.action)).toEqual(['submission.created', 'submission.trip_linked', 'submission.driver_assigned', 'submission.picked_up']);
  });

  it('FR-12: sau khi tài xế quét túi, khách không sửa/hủy được nữa', async () => {
    const edit = await h.call('PATCH', `/reloop/v1/submissions/${s.sub.id}`, s.reloop, { ...declaration(1, 1), version: s.version });
    expect(edit.status).toBe(409);
    const cancel = await h.call('POST', `/reloop/v1/submissions/${s.sub.id}/cancel`, s.reloop);
    expect(cancel.status).toBe(409);
  });

  it('Chạy và hoàn tất chuyến; app khách thấy trạng thái pin', async () => {
    expect((await h.call('POST', `/veo/driver/trips/${s.trip.id}/start`, s.hung)).body.status).toBe('in_progress');
    expect((await h.call('POST', `/veo/driver/trips/${s.trip.id}/complete`, s.hung)).body.status).toBe('completed');
    const t = await h.call('GET', `/veo/trips/${s.trip.id}`, s.veo);
    expect(t.body.battery).toMatchObject({ status: 'picked_up', qrCode: 'TAG-0040' });
  });

  it('NFR-24: quản trị viên tra được toàn bộ lịch sử lượt gửi', async () => {
    const token = await h.adminLogin();
    const trace = await h.call('GET', `/reloop/v1/admin/submissions/${s.sub.code}/trace`, token);
    expect(trace.status).toBe(200);
    expect(trace.body.events.length).toBeGreaterThanOrEqual(4);
    expect(trace.body.scans[0]).toMatchObject({ qrCode: 'TAG-0040', result: 'accepted' });
  });
});
