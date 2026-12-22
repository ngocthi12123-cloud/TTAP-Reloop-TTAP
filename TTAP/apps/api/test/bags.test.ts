import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED, setup, type Harness } from './helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

describe('Tài xế yêu cầu cấp túi tem → quản trị duyệt, cấp lô → đến điểm cấp lấy và kích hoạt', () => {
  it('Trọn vòng: yêu cầu → duyệt (cấp lô) → kích hoạt túi đầu tiên là "Đã nhận túi"', async () => {
    const mai = await h.reloopLink(await h.veoLogin(SEED.driverMai.phone));
    const pts = (await h.call('GET', `/reloop/v1/driver/issue-points?lat=${SEED.place.dh01.lat}&lng=${SEED.place.dh01.lng}`, mai)).body.points;
    expect(pts[0]).toMatchObject({ id: 'IP-DH', name: 'Điểm cấp túi Diên Hồng' });
    expect(pts[0].distanceM).toBeLessThan(20);

    const r = await h.call('POST', '/reloop/v1/driver/bag-requests', mai, { quantity: 10, pointId: 'IP-DH', note: 'Túi cũ đã đầy' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'pending', statusLabel: 'Chờ duyệt', quantity: 10, point: { id: 'IP-DH' } });
    expect(r.body.code).toMatch(/^YC-\d{4}$/);
    expect((await h.call('POST', '/reloop/v1/driver/bag-requests', mai, { quantity: 5, pointId: 'IP-Q1' })).body.code).toBe('open_request_exists');

    const admin = await h.adminLogin();
    expect((await h.call('GET', '/reloop/v1/admin/dashboard?days=30', admin)).body.kpi.pendingBagRequests).toBe(1);
    const list = (await h.call('GET', '/reloop/v1/admin/bag-requests?status=pending', admin)).body;
    expect(list.requests).toHaveLength(1);
    expect(list.requests[0]).toMatchObject({ code: r.body.code, emptyTags: 1, note: 'Túi cũ đã đầy' });

    const ok = await h.call('POST', `/reloop/v1/admin/bag-requests/${r.body.id}/approve`, admin, { quantity: 8 });
    expect(ok.body.request).toMatchObject({ status: 'ready', approvedQty: 8 });
    const batch = ok.body.batchCode;
    const notes = (await h.call('GET', '/veo/notifications', await h.veoLogin(SEED.driverMai.phone))).body.notifications;
    expect(notes[0]).toMatchObject({ title: 'Túi tem đã sẵn sàng' });
    expect(notes[0].body).toContain('Điểm cấp túi Diên Hồng');

    const mine = (await h.call('GET', '/reloop/v1/driver/bag-requests', mai)).body;
    expect(mine.open).toMatchObject({ status: 'ready', batchCode: batch, activated: 0 });
    const tags = (await h.call('GET', '/reloop/v1/driver/tags', mai)).body.tags.filter((t: any) => t.batchCode === batch);
    expect(tags).toHaveLength(8);
    expect(tags.every((t: any) => t.status === 'issued')).toBe(true);
    await h.call('POST', '/reloop/v1/driver/tags/activate', mai, { qrCode: tags[0].qrCode });
    const after = (await h.call('GET', '/reloop/v1/driver/bag-requests', mai)).body;
    expect(after.open).toBeNull();
    expect(after.history[0]).toMatchObject({ status: 'collected', statusLabel: 'Đã nhận túi', activated: 1 });
    // Xong thì yêu cầu lần mới được
    expect((await h.call('POST', '/reloop/v1/driver/bag-requests', mai, { quantity: 5, pointId: 'IP-Q1' })).status).toBe(201);
  });

  it('Từ chối phải có lý do, tài xế được báo; hủy khi còn chờ duyệt; tài xế chưa tham gia không yêu cầu được', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const r = (await h.call('POST', '/reloop/v1/driver/bag-requests', hung, { quantity: 5, pointId: 'IP-BT' })).body;
    const admin = await h.adminLogin();
    expect((await h.call('POST', `/reloop/v1/admin/bag-requests/${r.id}/reject`, admin, { reason: '' })).status).toBe(400);
    expect((await h.call('POST', `/reloop/v1/admin/bag-requests/${r.id}/reject`, admin, { reason: 'Anh còn 3 túi trống, dùng hết rồi yêu cầu' })).body)
      .toMatchObject({ status: 'rejected', rejectReason: 'Anh còn 3 túi trống, dùng hết rồi yêu cầu' });
    const r2 = (await h.call('POST', '/reloop/v1/driver/bag-requests', hung, { quantity: 5, pointId: 'IP-BT' })).body;
    expect((await h.call('POST', `/reloop/v1/driver/bag-requests/${r2.id}/cancel`, hung)).body.status).toBe('cancelled');

    const phuc = await h.reloopLink(await h.veoLogin(SEED.driverPhuc.phone)).catch(() => null);
    if (phuc) expect((await h.call('POST', '/reloop/v1/driver/bag-requests', phuc, { quantity: 5, pointId: 'IP-DH' })).status).toBe(403);
  });
});
