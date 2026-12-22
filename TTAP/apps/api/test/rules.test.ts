import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declaration, dropoff, pickup, scan, SEED, setup, type Harness } from './helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

const hungId = async () => (await h.db.query('SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [SEED.driverHung.id])).rows[0].driver_id;

/** Tạo nhanh n lượt gửi đang chờ Hùng nhận (mỗi lượt thuộc một khách riêng). */
async function waitingSubmissions(n: number, grams = 10) {
  const driver = await hungId();
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = await h.db.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at) VALUES ($1, now()) RETURNING customer_id`, [`ext-${randomUUID()}`]);
    const t = await h.db.query(`INSERT INTO reloop.trip (external_trip_id, customer_id, driver_id, trip_status) VALUES ($1,$2,$3,'assigned') RETURNING trip_id`, [`V-T${i}-${randomUUID().slice(0, 6)}`, c.rows[0].customer_id, driver]);
    const s = await h.db.query(`INSERT INTO reloop.battery_submission (code, customer_id, trip_id, status, safety_confirmed, estimated_grams, estimated_points, assigned_driver_id)
      VALUES ($1,$2,$3,'waiting_driver',true,$4,$5,$6) RETURNING submission_id`, [`S-TEST-${i}-${randomUUID().slice(0, 4)}`, c.rows[0].customer_id, t.rows[0].trip_id, grams, grams * 2, driver]);
    await h.db.query(`INSERT INTO reloop.submission_detail VALUES ($1,'AAA',1)`, [s.rows[0].submission_id]);
    ids.push(s.rows[0].submission_id);
  }
  return ids;
}

describe('NFR-08: tính duy nhất của tem QR', () => {
  it('20 yêu cầu cùng lúc gắn một túi trống cho 20 lượt khác nhau → chỉ 1 liên kết', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const subs = await waitingSubmissions(20);
    const results = await Promise.all(subs.map((id) => h.call('POST', '/reloop/v1/driver/scans', hung, scan('TAG-0041', id))));
    const accepted = results.filter((r) => r.body.result === 'accepted');
    expect(accepted).toHaveLength(1);
    expect(results.filter((r) => r.body.reason === 'tag_not_empty')).toHaveLength(19);
    const links = await h.db.query(`SELECT count(*)::int AS n FROM reloop.battery_submission WHERE status = 'picked_up'`);
    expect(links.rows[0].n).toBe(1);
  });

  it('Tem đã báo mất không tạo được liên kết mới', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [sub] = await waitingSubmissions(1);
    expect((await h.call('POST', '/reloop/v1/driver/tags/TAG-0043/report', hung, { kind: 'lost' })).body.status).toBe('disabled');
    const r = await h.call('POST', '/reloop/v1/driver/scans', hung, scan('TAG-0043', sub));
    expect(r.body).toMatchObject({ result: 'rejected', reason: 'tag_disabled' });
  });
});

describe('NFR-06, 07: quét khi mất mạng rồi đồng bộ', () => {
  it('3 lượt quét lưu ngoại tuyến, khách hủy 1 lượt trên máy chủ → 2 chấp nhận, 1 bị từ chối', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const subs = await waitingSubmissions(3);
    // Khách của lượt thứ 3 hủy trên máy chủ (mô phỏng bằng cập nhật trực tiếp, version tăng)
    await h.db.query(`UPDATE reloop.battery_submission SET status = 'cancelled', version = version + 1 WHERE submission_id = $1`, [subs[2]]);
    const tags = ['TAG-0040', 'TAG-0041', 'TAG-0043'];
    const offline = subs.map((id, i) => scan(tags[i], id, { basedOnVersion: 1, offline: true }));
    const r = await h.call('POST', '/reloop/v1/driver/scans/sync', hung, { scans: offline });
    expect(r.body.results.map((x: any) => x.result)).toEqual(['accepted', 'accepted', 'rejected']);
    expect(r.body.results[2].reason).toBe('stale_declaration');
    // Túi của lượt bị hủy vẫn trống, không gắn
    const t = await h.db.query(`SELECT status, submission_id FROM reloop.qr_tag WHERE qr_code = 'TAG-0043'`);
    expect(t.rows[0]).toEqual({ status: 'empty', submission_id: null });
    // Gửi lại cả lô: kết quả giữ nguyên, không xử lý trùng
    const again = await h.call('POST', '/reloop/v1/driver/scans/sync', hung, { scans: offline });
    expect(again.body.results.map((x: any) => x.result)).toEqual(['accepted', 'accepted', 'rejected']);
  });

  it('Khách sửa khai báo sau khi tài xế đã lưu dữ liệu cũ → lượt quét cũ bị từ chối, không ghi đè', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const hungVeo = await h.veoLogin(SEED.driverHung.phone);
    await h.call('PATCH', '/veo/driver/status', hungVeo, { online: true, ...pickup });
    await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id });
    const offer = (await h.call('GET', '/veo/driver/offers', hungVeo)).body.offers[0];
    await h.call('POST', `/veo/driver/offers/${offer.offerId}/accept`, hungVeo);
    const edited = await h.call('PATCH', `/reloop/v1/submissions/${sub.id}`, c.reloop, { ...declaration(2, 0), version: sub.version });
    expect(edited.body.version).toBe(sub.version + 1);
    // Tài xế nhận thông báo khách đã sửa
    const dn = await h.call('GET', '/veo/notifications', hungVeo);
    expect(dn.body.notifications.some((n: any) => n.title === 'Khách vừa sửa khai báo pin')).toBe(true);
    const hung = await h.reloopLink(hungVeo);
    const stale = await h.call('POST', '/reloop/v1/driver/scans', hung, scan('TAG-0040', sub.id, { basedOnVersion: sub.version, offline: true }));
    expect(stale.body).toMatchObject({ result: 'rejected', reason: 'stale_declaration' });
    const notes = await h.call('GET', '/veo/notifications', c.veo);
    expect(notes.body.notifications.some((n: any) => n.title === 'Tài xế đã nhận pin')).toBe(false);
  });
});

describe('FR-12: sửa, hủy trước khi quét', () => {
  it('Sửa sai phiên bản bị từ chối; hủy được khi còn chờ', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const dup = await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration());
    expect(dup.body.code).toBe('open_submission_exists');
    const conflictEdit = await h.call('PATCH', `/reloop/v1/submissions/${sub.id}`, c.reloop, { ...declaration(1, 0), version: 99 });
    expect(conflictEdit.body.code).toBe('version_conflict');
    const ok = await h.call('PATCH', `/reloop/v1/submissions/${sub.id}`, c.reloop, { ...declaration(1, 0), version: sub.version });
    expect(ok.body).toMatchObject({ totalCount: 1, estimatedGrams: 25, estimatedPoints: 50 });
    const cancel = await h.call('POST', `/reloop/v1/submissions/${sub.id}/cancel`, c.reloop);
    expect(cancel.body.status).toBe('cancelled');
  });
});

describe('FR-13: không có tài xế đủ điều kiện', () => {
  it('Khai báo về "Chờ ghép" cho chuyến sau, chuyến xe vẫn ghép tài xế thường', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const phuc = await h.veoLogin(SEED.driverPhuc.phone);       // chưa tham gia ReLoop
    await h.call('PATCH', '/veo/driver/status', phuc, { online: true, ...pickup });
    const t = await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id });
    expect(t.body.hasBattery).toBe(false);
    expect((await h.call('GET', '/veo/driver/offers', phuc)).body.offers).toHaveLength(1);
    const after = await h.call('GET', `/reloop/v1/submissions/${sub.id}`, c.reloop);
    expect(after.body).toMatchObject({ status: 'held', statusLabel: 'Chờ ghép', externalTripId: null, canEdit: true });
    expect(after.body.held.tripId).toBe(t.body.code);
    expect(t.body.batteryHeld).toMatchObject({ code: sub.code });
    const notes = await h.call('GET', '/veo/notifications', c.veo);
    expect(notes.body.notifications.some((n: any) => n.title === 'Tài xế không nhận pin chuyến này')).toBe(true);
  });
});

describe('FR-26: tài xế từ chối nhận pin', () => {
  it('Ghi lý do, báo khách, chuyến vẫn bắt đầu được', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const hungVeo = await h.veoLogin(SEED.driverHung.phone);
    await h.call('PATCH', '/veo/driver/status', hungVeo, { online: true, ...pickup });
    const trip = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    const offer = (await h.call('GET', '/veo/driver/offers', hungVeo)).body.offers[0];
    await h.call('POST', `/veo/driver/offers/${offer.offerId}/accept`, hungVeo);
    const hung = await h.reloopLink(hungVeo);
    const r = await h.call('POST', `/reloop/v1/driver/submissions/${sub.id}/reject`, hung, { reason: 'swollen_or_leaking' });
    expect(r.body).toMatchObject({ status: 'rejected', rejectReason: 'Pin phồng hoặc rò rỉ' });
    await h.call('POST', `/veo/driver/trips/${trip.id}/arrived`, hungVeo);
    expect((await h.call('POST', `/veo/driver/trips/${trip.id}/start`, hungVeo)).status).toBe(200);
    const notes = await h.call('GET', '/veo/notifications', c.veo);
    expect(notes.body.notifications.some((n: any) => n.title === 'Tài xế không nhận pin')).toBe(true);
  });
});

describe('FR-14–19: tài xế đăng ký, kiểm tra, được duyệt, nhận túi', () => {
  it('Phúc đi hết quy trình tới khi có túi trống', async () => {
    const phuc = await h.reloopLink(await h.veoLogin(SEED.driverPhuc.phone));
    expect((await h.call('GET', '/reloop/v1/driver/eligibility', phuc)).body.eligible).toBe(false);
    expect((await h.call('POST', '/reloop/v1/driver/enrollment', phuc, { vehicleType: 'bike', areas: ['Q1'] })).status).toBe(201);
    const quiz = await h.call('GET', '/reloop/v1/driver/safety-quiz', phuc);
    expect(quiz.body.questions).toHaveLength(10);
    expect(JSON.stringify(quiz.body)).not.toMatch(/answer|correct/);
    const RIGHT = [1, 1, 0, 1, 0, 2, 1, 0, 2, 2];

    // Đúng 6/10: bài vẫn gửi quản trị, nhưng quản trị không duyệt được, phải từ chối kèm lý do
    const six = await h.call('POST', '/reloop/v1/driver/safety-quiz', phuc, { answers: RIGHT.map((x, i) => (i < 4 ? (x + 1) % 3 : x)) });
    expect(six.body).toMatchObject({ score: 6, total: 10, passScore: 8, passed: false, status: 'pending_review' });
    const admin = await h.adminLogin();
    const pending = (await h.call('GET', '/reloop/v1/admin/drivers?status=pending_review', admin)).body;
    expect(pending.quizPassScore).toBe(8);
    expect(pending.drivers).toHaveLength(1);
    const id = pending.drivers[0].driverId;
    expect(pending.drivers[0]).toMatchObject({ quizScore: 6, quizTotal: 10 });
    const sheet = (await h.call('GET', `/reloop/v1/admin/drivers/${id}/quiz`, admin)).body;
    expect(sheet.items.filter((x: any) => !x.isCorrect).map((x: any) => x.index)).toEqual([0, 1, 2, 3]);
    expect((await h.call('POST', `/reloop/v1/admin/drivers/${id}/review`, admin, { decision: 'approve' })).body.code).toBe('quiz_below_pass');
    expect((await h.call('POST', `/reloop/v1/admin/drivers/${id}/review`, admin, { decision: 'reject' })).body.code).toBe('note_required');
    expect((await h.call('POST', `/reloop/v1/admin/drivers/${id}/review`, admin, { decision: 'reject', note: 'Đọc lại phần pin phồng và túi nóng.' })).body.status).toBe('rejected');
    const rej = (await h.call('GET', '/reloop/v1/driver/eligibility', phuc)).body;
    expect(rej).toMatchObject({ programStatus: 'rejected', quiz: { score: 6, total: 10, passScore: 8, wrong: [1, 2, 3, 4], reviewNote: 'Đọc lại phần pin phồng và túi nóng.' } });

    // Làm lại: đúng 9/10 → quản trị duyệt
    expect((await h.call('POST', '/reloop/v1/driver/safety-quiz/retake', phuc)).body.status).toBe('enrolled');
    expect((await h.call('POST', '/reloop/v1/driver/safety-quiz', phuc, { answers: RIGHT.map((x, i) => (i === 9 ? 0 : x)) })).body).toMatchObject({ score: 9, passed: true });
    expect((await h.call('POST', `/reloop/v1/admin/drivers/${id}/review`, admin, { decision: 'approve' })).body.status).toBe('active');
    const batch = await h.call('POST', '/reloop/v1/admin/tag-batches', admin, { driverId: id, count: 3, issuePoint: 'Quận 1' });
    expect(batch.body.qrCodes).toHaveLength(3);

    // Túi của tài xế khác thì không kích hoạt được
    expect((await h.call('POST', '/reloop/v1/driver/tags/activate', phuc, { qrCode: 'TAG-0044' })).status).toBe(403);
    expect((await h.call('POST', '/reloop/v1/driver/tags/activate', phuc, { qrCode: batch.body.qrCodes[0] })).body.status).toBe('empty');
    await h.call('PATCH', '/reloop/v1/driver/availability', phuc, { acceptingPins: true });
    const el = await h.call('GET', '/reloop/v1/driver/eligibility', phuc);
    expect(el.body).toMatchObject({ eligible: true, emptyTags: 1 });
  });
});

describe('FR-29: báo sự cố pin', () => {
  it('Trả hướng dẫn ngay trong phản hồi và ghi nhận', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const r = await h.call('POST', '/reloop/v1/driver/incidents', hung, { type: 'hot', lat: 10.77, lng: 106.7 });
    expect(r.status).toBe(201);
    expect(r.body.guide.steps.length).toBeGreaterThan(2);
  });
});

describe('Bảo mật', () => {
  it('NFR-16: khách không xem được lượt gửi của người khác; khách không gọi được API tài xế', async () => {
    const a = await h.customerReady(SEED.customer.phone);
    const b = await h.customerReady(SEED.customer2.phone);
    const sub = (await h.call('POST', '/reloop/v1/submissions', a.reloop, declaration())).body;
    expect((await h.call('GET', `/reloop/v1/submissions/${sub.id}`, b.reloop)).status).toBe(404);
    expect((await h.call('POST', `/reloop/v1/submissions/${sub.id}/cancel`, b.reloop)).status).toBe(404);
    expect((await h.call('GET', '/reloop/v1/driver/tags', a.reloop)).status).toBe(403);
    expect((await h.call('GET', '/reloop/v1/submissions', a.veo)).status).toBe(401);   // token TTAP không dùng được cho ReLoop
  });

  it('NFR-16: tài xế không được phân công thì quét bị từ chối', async () => {
    const mai = await h.reloopLink(await h.veoLogin(SEED.driverMai.phone));
    const [sub] = await waitingSubmissions(1);
    const r = await h.call('POST', '/reloop/v1/driver/scans', mai, scan('TAG-0090', sub));
    expect(r.body).toMatchObject({ result: 'rejected', reason: 'not_assigned_driver' });
  });

  it('NFR-13: API tích hợp từ chối bản tin không ký hoặc ký sai', async () => {
    const none = await h.app.inject({ method: 'GET', url: '/integration/v1/areas/check?lat=10.77&lng=106.7' });
    expect(none.statusCode).toBe(401);
    const bad = await h.app.inject({ method: 'GET', url: '/integration/v1/areas/check?lat=10.77&lng=106.7',
      headers: { 'x-partner-id': 'veo', 'x-timestamp': String(Date.now()), 'x-signature': 'ab'.repeat(32) } });
    expect(bad.statusCode).toBe(401);
  });

  it('NFR-19: khóa quyền ReLoop chặn ngay phiên cũ nhưng app gọi xe vẫn dùng được', async () => {
    const c = await h.customerReady();
    const me = await h.call('GET', '/reloop/v1/me', c.reloop);
    const admin = await h.adminLogin();
    await h.call('POST', `/reloop/v1/admin/customers/${me.body.customerId}/lock`, admin, { locked: true });
    expect((await h.call('GET', '/reloop/v1/me', c.reloop)).status).toBe(403);
    expect((await h.call('POST', '/veo/fare-estimate', c.veo, { pickup, dropoff })).status).toBe(200);
  });

  it('Nhật ký không chứa tọa độ quét (NFR-18)', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [sub] = await waitingSubmissions(1);
    await h.call('POST', '/reloop/v1/driver/scans', hung, scan('TAG-0040', sub));
    const logs = await h.db.query(`SELECT detail::text AS d FROM reloop.audit_log`);
    expect(logs.rows.some((r) => r.d.includes('10.77') || r.d.includes('lat'))).toBe(false);
  });
});
