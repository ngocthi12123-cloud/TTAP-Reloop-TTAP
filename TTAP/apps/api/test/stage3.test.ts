import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runHealthChecks } from '../src/reloop/jobs.js';
import { SEED, setup, type Harness } from './helpers.js';
import { binCall, BT03, depositAndWeigh, pickedUp } from './deposit-helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

describe('GĐ3 – thả pin vào thùng (FR-30 – 38)', () => {
  it('FR-30, 31: túi đang chở và gợi ý thùng gần lộ trình, đang mở, còn chỗ', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    await pickedUp(h, hung, 2);
    const c = await h.call('GET', '/reloop/v1/driver/carrying', hung);
    expect(c.body.bags).toHaveLength(2);
    expect(c.body.totalGrams).toBe(240);
    const s = await h.call('GET', `/reloop/v1/driver/bins/suggest?lat=10.7746&lng=106.702&destLat=${BT03.lat}&destLng=${BT03.lng}`, hung);
    const ids = s.body.bins.map((b: any) => b.binId);
    expect(ids).toContain('BIN-BT03');
    expect(ids).not.toContain('BIN-BT07');        // đã đầy → tạm ẩn (FR-49)
    expect(ids).not.toContain('BIN-MON');
    expect(s.body.bins[0].navigation.web).toContain('google.com/maps');
  });

  it('FR-33: quét QR thùng khi ở xa bị chặn, ở gần thì mở phiên', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const far = await h.call('POST', '/reloop/v1/driver/deposit-sessions', hung, { binQr: 'BIN-BT03', lat: 10.7745, lng: 106.7019 });
    expect(far.status).toBe(422);
    expect(far.body.code).toBe('too_far');
    const near = await h.call('POST', '/reloop/v1/driver/deposit-sessions', hung, { binQr: 'BIN-BT03', lat: 10.79502, lng: 106.72182 });
    expect(near.status).toBe(201);
    expect(near.body.compartments).toHaveLength(2);
  });

  it('FR-34 – 39, 42: mở đúng ngăn, cân khớp → đóng lượt, vô hiệu tem, có chứng từ, cộng điểm và thưởng, báo cả hai', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1, 120);
    const r = await depositAndWeigh(h, hung, bag, 118);
    expect(r.command.slot).toBe(1);                     // pin AA → ngăn kiềm
    expect(r.weight.result).toBe('applied');
    const st = await h.call('GET', `/reloop/v1/driver/commands/${r.command.code}`, hung);
    expect(st.body.result).toMatchObject({ measuredGrams: 118, reconcile: 'match', rewardVnd: 1180 });
    const sub = (await h.db.query('SELECT status, closed_at FROM reloop.battery_submission WHERE submission_id = $1', [bag.id])).rows[0];
    expect(sub.status).toBe('completed');
    const tag = (await h.db.query('SELECT status FROM reloop.qr_tag WHERE qr_code = $1', [bag.tag])).rows[0];
    expect(tag.status).toBe('used');
    const doc = await h.db.query('SELECT count(*)::int AS n FROM reloop.handover_doc WHERE submission_id = $1', [bag.id]);
    expect(doc.rows[0].n).toBe(1);
    const pts = await h.db.query(`SELECT sum(delta)::int AS p FROM reloop.point_entry WHERE customer_id = $1`, [bag.customerId]);
    expect(pts.rows[0].p).toBe(236);                     // 118 g × 2 điểm/g theo số cân thật
    const notes = await h.db.query(`SELECT title FROM veo.notifications WHERE user_id = $1 AND source = 'reloop' ORDER BY created_at DESC LIMIT 1`, [SEED.driverHung.id]);
    expect(notes.rows[0].title).toContain('1.180');
    const docs = await h.call('GET', '/reloop/v1/driver/documents', hung);
    expect(docs.body.documents[0].submissionCode).toBe(bag.code);
  });

  it('FR-36, 41: lệch 35% → "Chờ xem xét", điểm và thưởng bị tạm giữ, không làm tăng số dư', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1, 200);
    const r = await depositAndWeigh(h, hung, bag, 130);
    expect(r.weight.result).toBe('applied');
    const s = (await h.db.query('SELECT status, reconcile_result, deviation_pct FROM reloop.battery_submission WHERE submission_id = $1', [bag.id])).rows[0];
    expect(s).toMatchObject({ status: 'on_hold', reconcile_result: 'review', deviation_pct: 35 });
    const hold = (await h.db.query('SELECT customer_points, driver_reward, status FROM reloop.reward_hold WHERE submission_id = $1', [bag.id])).rows[0];
    expect(hold).toEqual({ customer_points: 260, driver_reward: 1300, status: 'held' });
    const pts = await h.db.query(`SELECT count(*)::int AS n FROM reloop.point_entry WHERE customer_id = $1`, [bag.customerId]);
    expect(pts.rows[0].n).toBe(0);
  });

  it('NFR-14: thùng chưa xác nhận → báo "Chưa xác nhận", gửi lại cùng yêu cầu không tạo lệnh mới', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1);
    const sess = await h.call('POST', '/reloop/v1/driver/deposit-sessions', hung, { binQr: 'BIN-BT03', ...BT03 });
    const reqId = randomUUID();
    const a = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, hung, { qrCode: bag.tag, clientRequestId: reqId });
    const b = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, hung, { qrCode: bag.tag, clientRequestId: reqId });
    expect(b.body.code).toBe(a.body.code);
    const c = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, hung, { qrCode: bag.tag, clientRequestId: randomUUID() });
    expect(c.body.code).toBe('command_pending');
    await h.db.query(`UPDATE reloop.bin_command SET sent_at = now() - interval '6 seconds' WHERE code = $1`, [a.body.code]);
    const st = await h.call('GET', `/reloop/v1/driver/commands/${a.body.code}`, hung);
    expect(st.body).toMatchObject({ status: 'sent', unconfirmed: true });
    expect(st.body.label).toContain('Chưa xác nhận');
    const n = await h.db.query('SELECT count(*)::int AS n FROM reloop.bin_command WHERE submission_id = $1', [bag.id]);
    expect(n.rows[0].n).toBe(1);
  });

  it('FR-49, 50: thùng gần đầy có cảnh báo; xác nhận đã dọn → mức đầy 0% và hiện lại trong gợi ý', async () => {
    const admin = await h.adminLogin();
    const bins = await h.call('GET', '/reloop/v1/admin/bins', admin);
    expect(bins.body.alerts.map((a: any) => a.binId)).toEqual(expect.arrayContaining(['BIN-Q101', 'BIN-BT07']));
    const clean = await h.call('POST', '/reloop/v1/admin/bins/BIN-BT07/cleanings', admin, { removedKg: 29.8, collector: 'URENCO' });
    expect(clean.status).toBe(201);
    const b = (await h.db.query(`SELECT fill_grams, hidden FROM reloop.bin WHERE bin_id = 'BIN-BT07'`)).rows[0];
    expect(b).toEqual({ fill_grams: 0, hidden: false });
  });

  it('FR-30, 32: túi giữ quá hạn được nhắc một lần', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1);
    await h.db.query(`UPDATE reloop.scan_event SET scanned_at = now() - interval '25 hours' WHERE submission_id = $1`, [bag.id]);
    const { remindOverdue } = await import('../src/reloop/deposit.js');
    const notify = async () => {};
    expect(await remindOverdue(h.db, notify)).toBe(1);
    expect(await remindOverdue(h.db, notify)).toBe(0);
    const c = await h.call('GET', '/reloop/v1/driver/carrying', hung);
    expect(c.body.bags[0].overdue).toBe(true);
  });
});

describe('GĐ4 – điểm, voucher, khiếu nại, chi thưởng', () => {
  it('FR-43, 44: số dư, đổi voucher đối tác và mã giảm chuyến (TTAP cấp mã, tự áp khi đặt xe)', async () => {
    const c = await h.customerReady();
    const me = await h.call('GET', '/reloop/v1/me', c.reloop);
    await h.db.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key) VALUES ($1, 2500, 'adjust', 'test:topup')`, [me.body.customerId]);
    const list = await h.call('GET', '/reloop/v1/vouchers', c.reloop);
    expect(list.body.balance).toBe(2500);
    const bike = await h.call('POST', '/reloop/v1/vouchers/V-BIKE10/redeem', c.reloop);
    expect(bike.status).toBe(201);
    expect(bike.body.code).toMatch(/^VEO/);
    const promos = await h.call('GET', '/veo/promos', c.veo);
    expect(promos.body.promos[0]).toMatchObject({ code: bike.body.code, discountVnd: 10000 });
    const after = await h.call('GET', '/reloop/v1/me', c.reloop);
    expect(after.body.pointsBalance).toBe(1500);
    const hist = await h.call('GET', '/reloop/v1/points/history', c.reloop);
    expect(hist.body.entries[0]).toMatchObject({ delta: -1000, kind: 'redeem' });
  });

  it('FR-57, 58: khách khiếu nại lượt đang tạm giữ → quản trị chấp nhận → cộng 260 điểm đúng một lần', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const c = await h.customerReady();
    const me = await h.call('GET', '/reloop/v1/me', c.reloop);
    const [bag] = await pickedUp(h, hung, 1, 200);
    await h.db.query('UPDATE reloop.battery_submission SET customer_id = $1 WHERE submission_id = $2', [me.body.customerId, bag.id]);
    await depositAndWeigh(h, hung, bag, 130);
    const k = await h.call('POST', '/reloop/v1/complaints', c.reloop, { submissionId: bag.id, reason: 'wrong_weight', description: 'Tôi gửi 8 pin AA nhưng chỉ ghi nhận 130 g' });
    expect(k.status).toBe(201);
    const dup = await h.call('POST', '/reloop/v1/complaints', c.reloop, { submissionId: bag.id, reason: 'wrong_weight', description: 'Gửi lại lần nữa' });
    expect(dup.status).toBe(409);
    const admin = await h.adminLogin();
    const list = await h.call('GET', '/reloop/v1/admin/complaints?status=new', admin);
    const id = list.body.complaints[0].id;
    const r = await h.call('POST', `/reloop/v1/admin/complaints/${id}/resolve`, admin, { decision: 'accept', note: 'Đối chiếu số cân, cộng theo số cân thật' });
    expect(r.body).toMatchObject({ status: 'accepted', credited: 260 });
    const again = await h.call('POST', `/reloop/v1/admin/complaints/${id}/resolve`, admin, { decision: 'accept', note: 'lần 2' });
    expect(again.status).toBe(409);
    const bal = await h.call('GET', '/reloop/v1/me', c.reloop);
    expect(bal.body.pointsBalance).toBe(260);
    const mine = await h.call('GET', '/reloop/v1/complaints', c.reloop);
    expect(mine.body.complaints[0].statusLabel).toBe('Đã chấp nhận');
  });

  it('FR-55, 56: lệch cân lặp lại → cảnh báo gian lận; xác nhận → hủy khoản giữ, khóa EcoBattery nhưng TTAP vẫn dùng được', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const bags = await pickedUp(h, hung, 3, 200);
    for (const b of bags) await depositAndWeigh(h, hung, b, 120);    // lệch 40% ba lần trong 7 ngày
    const admin = await h.adminLogin();
    const al = await h.call('GET', '/reloop/v1/admin/fraud-alerts?status=open', admin);
    const a = al.body.alerts.find((x: any) => x.rule === 'weight_mismatch');
    expect(a).toBeTruthy();
    expect(a.submissionCodes).toHaveLength(3);
    const r = await h.call('POST', `/reloop/v1/admin/fraud-alerts/${a.id}/resolve`, admin, { decision: 'confirm', lockDays: 30, note: 'Xác minh qua ảnh và số cân' });
    expect(r.body).toMatchObject({ status: 'confirmed', affectedSubmissions: 3 });
    const blocked = await h.call('GET', '/reloop/v1/driver/carrying', hung);
    expect(blocked.status).toBe(403);
    const veo = await h.call('GET', '/veo/driver/trips/current', await h.veoLogin(SEED.driverHung.phone));
    expect(veo.status).toBe(200);
  });

  it('FR-47: tạo đợt chi, gửi TTAP, ví tài xế được cộng; gửi lại không chi hai lần', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1, 120);
    await depositAndWeigh(h, hung, bag, 120);
    const admin = await h.adminLogin();
    const p = await h.call('POST', '/reloop/v1/admin/payouts', admin);
    expect(p.body).toMatchObject({ totalAmount: 1200, driverCount: 1, status: 'ready' });
    const s = await h.call('POST', `/reloop/v1/admin/payouts/${p.body.payoutId}/send`, admin);
    expect(s.body.status).toBe('confirmed');
    const again = await h.call('POST', `/reloop/v1/admin/payouts/${p.body.payoutId}/send`, admin);
    expect(again.status).toBe(409);
    const wallet = await h.call('GET', '/veo/driver/wallet', await h.veoLogin(SEED.driverHung.phone));
    expect(wallet.body.entries.filter((e: any) => e.ref.startsWith('payout:'))).toHaveLength(1);
    expect(wallet.body.balance).toBe(200000 + 1200);
  });

  it('FR-46: giới hạn số lượt gửi mỗi tháng', async () => {
    const c = await h.customerReady();
    await h.db.query(`UPDATE reloop.config SET value = '1' WHERE key = 'max_submissions_per_month'`);
    const body = { items: [{ batteryTypeId: 'AA', quantity: 2 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } };
    const a = await h.call('POST', '/reloop/v1/submissions', c.reloop, body);
    expect(a.status).toBe(201);
    await h.db.query(`UPDATE reloop.battery_submission SET status = 'completed' WHERE submission_id = $1`, [a.body.id]);
    const b = await h.call('POST', '/reloop/v1/submissions', c.reloop, body);
    expect(b.body.code).toBe('monthly_limit');
  });
});

describe('Báo cáo khai báo, báo lỗi tem, quản trị', () => {
  it('Figma R1/R2: tài xế xác nhận khai báo đúng rồi quét; hoặc báo cáo sai khai báo kèm số pin thực tế', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const driver = (await h.db.query('SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [SEED.driverHung.id])).rows[0].driver_id;
    const c = await h.db.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at) VALUES ($1, now()) RETURNING customer_id`, [SEED.customer2.id]);
    const mk = async (code: string) => (await h.db.query(`INSERT INTO reloop.battery_submission (code, customer_id, status, safety_confirmed, estimated_grams, estimated_points, assigned_driver_id)
      VALUES ($1,$2,'waiting_driver',true,120,240,$3) RETURNING submission_id`, [code, c.rows[0].customer_id, driver])).rows[0].submission_id;
    const ok = await mk('S-R1');
    const v = await h.call('POST', `/reloop/v1/driver/submissions/${ok}/verify`, hung, { checks: { type: true, count: true, taped: true, safe: true } });
    expect(v.body).toEqual({ ok: true, next: 'scan_bag' });
    const bad = await mk('S-R2');
    const r = await h.call('POST', `/reloop/v1/driver/submissions/${bad}/reject`, hung, { reason: 'wrong_count', actual: [{ batteryTypeId: 'AA', quantity: 2 }], note: 'Khai 6 viên, thực tế 4' });
    expect(r.body).toMatchObject({ status: 'rejected', rejectReason: 'Sai số viên so với khai báo' });
  });

  it('Figma D4b: báo lỗi tem không quét được → tem tạm khóa, quét bị từ chối, quản trị mở khóa hoặc vô hiệu', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const noPhoto = await h.call('POST', '/reloop/v1/driver/tags/TAG-0041/report', hung, { kind: 'unreadable', reason: 'blurred' });
    expect(noPhoto.body.code).toBe('photo_required');
    const rep = await h.call('POST', '/reloop/v1/driver/tags/TAG-0041/report', hung, { kind: 'unreadable', reason: 'blurred', photoBase64: Buffer.from('anh-tem').toString('base64') });
    expect(rep.body.status).toBe('reported');
    const admin = await h.adminLogin();
    const tags = await h.call('GET', '/reloop/v1/admin/tags?status=reported', admin);
    expect(tags.body.tags[0]).toMatchObject({ qrCode: 'TAG-0041', statusLabel: 'Tài xế báo lỗi · chờ xem', hasPhoto: true });
    const photo = await h.app.inject({ method: 'GET', url: '/reloop/v1/admin/tags/TAG-0041/photo', headers: { authorization: `Bearer ${admin}` } });
    expect(photo.body).toBe('anh-tem');   // giải mã đúng; trên đĩa là dữ liệu đã mã hóa (NFR-17)
    const u = await h.call('POST', '/reloop/v1/admin/tags/TAG-0041/review', admin, { decision: 'unlock' });
    expect(u.body.status).toBe('empty');
  });

  it('FR-51, NFR-19: đăng nhập cần OTP; đăng xuất thì phiên cũ bị từ chối ngay; quên mật khẩu đổi được và thu hồi phiên', async () => {
    const wrong = await h.call('POST', '/reloop/v1/admin/login', undefined, { email: SEED.admin.email, password: 'sai-mat-khau' });
    expect(wrong.status).toBe(401);
    const step1 = await h.call('POST', '/reloop/v1/admin/login', undefined, SEED.admin);
    expect(step1.body.token).toBeUndefined();
    const badOtp = await h.call('POST', '/reloop/v1/admin/login/verify', undefined, { challengeId: step1.body.challengeId, code: step1.body.devCode === '000000' ? '111111' : '000000' });
    expect(badOtp.status).toBe(401);
    const token = await h.adminLogin();
    expect((await h.call('GET', '/reloop/v1/admin/me', token)).status).toBe(200);
    await h.call('POST', '/reloop/v1/admin/logout', token);
    expect((await h.call('GET', '/reloop/v1/admin/me', token)).status).toBe(401);
    const t2 = await h.adminLogin();
    const f = await h.call('POST', '/reloop/v1/admin/password/forgot', undefined, { email: SEED.admin.email });
    const r = await h.call('POST', '/reloop/v1/admin/password/reset', undefined, { token: f.body.devToken, newPassword: 'mat-khau-moi-123' });
    expect(r.body.reset).toBe(true);
    expect((await h.call('GET', '/reloop/v1/admin/me', t2)).status).toBe(401);
  });

  it('FR-52, NFR-25: đổi ngưỡng không cần sửa mã; lượt mới dùng cấu hình mới, lượt cũ giữ nguyên kết quả', async () => {
    const admin = await h.adminLogin();
    const c = await h.customerReady();
    const body = { items: [{ batteryTypeId: 'AA', quantity: 12 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } };
    const ok = await h.call('POST', '/reloop/v1/estimate', c.reloop, body);
    expect(ok.body.blocked).toBeNull();
    const save = await h.call('PUT', '/reloop/v1/admin/config', admin, { max_batteries_per_submission: 10 });
    expect(save.body.version).toBe(2);
    const blocked = await h.call('POST', '/reloop/v1/estimate', c.reloop, body);
    expect(blocked.body.blocked.code).toBe('over_safety_limit');
    const bad = await h.call('PUT', '/reloop/v1/admin/config', admin, { weigh_match_pct: 60, weigh_review_pct: 50 });
    expect(bad.status).toBe(422);
  });

  it('FR-54: tổng quan có kg, tỷ lệ tham gia, chi phí/kg, tỷ lệ khớp cân; FR-60: nhật ký lọc được và xuất CSV', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1, 120);
    await depositAndWeigh(h, hung, bag, 120);
    const admin = await h.adminLogin();
    const d = await h.call('GET', '/reloop/v1/admin/dashboard?days=30', admin);
    expect(d.body.kpi).toMatchObject({ collectedKg: 0.12, matchRate: 100, costPerKg: 10000 });
    expect(d.body.series).toHaveLength(7);
    const log = await h.call('GET', '/reloop/v1/admin/audit?action=submission.weighed', admin);
    expect(log.body.entries).toHaveLength(1);
    const csv = await h.app.inject({ method: 'GET', url: '/reloop/v1/admin/audit.csv', headers: { authorization: `Bearer ${admin}` } });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('submission.weighed');
  });

  it('FR-61, NFR-18: còn lượt đang xử lý thì chưa tắt được; tắt xong mới gửi yêu cầu xóa; quản trị ẩn danh hóa', async () => {
    const c = await h.customerReady();
    const s = await h.call('POST', '/reloop/v1/submissions', c.reloop, { items: [{ batteryTypeId: 'AA', quantity: 2 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } });
    await h.db.query(`UPDATE reloop.battery_submission SET status = 'picked_up' WHERE submission_id = $1`, [s.body.id]);
    expect((await h.call('POST', '/reloop/v1/me/disable', c.reloop)).body.code).toBe('open_submissions');
    await h.db.query(`UPDATE reloop.battery_submission SET status = 'completed' WHERE submission_id = $1`, [s.body.id]);
    expect((await h.call('POST', '/reloop/v1/me/disable', c.reloop)).body.status).toBe('disabled');
    expect((await h.call('GET', '/reloop/v1/battery-types', c.reloop)).status).toBe(200);
    expect((await h.call('POST', '/reloop/v1/estimate', c.reloop, { items: [], hazards: [] })).status).toBe(403);
    const del = await h.call('POST', '/reloop/v1/me/data-deletion', c.reloop);
    expect(del.status).toBe(201);
    const admin = await h.adminLogin();
    await h.call('POST', `/reloop/v1/admin/data-requests/${del.body.requestId}/process`, admin);
    const row = await h.db.query(`SELECT external_customer_id FROM reloop.customer WHERE customer_id = (SELECT customer_id FROM reloop.data_deletion_request WHERE request_id = $1)`, [del.body.requestId]);
    expect(row.rows[0].external_customer_id).toMatch(/^deleted:/);
  });

  it('NFR-04: tự kiểm tra 4 dịch vụ bằng dữ liệu tách biệt, quản trị xem tỷ lệ sẵn sàng', async () => {
    const r = await runHealthChecks(h.app, h.db);
    expect(r.map((x) => x.ok)).toEqual([true, true, true, true]);
    const admin = await h.adminLogin();
    const hl = await h.call('GET', '/reloop/v1/admin/health', admin);
    expect(hl.body.services).toHaveLength(4);
    const d = await h.call('GET', '/reloop/v1/admin/dashboard', admin);
    expect(d.body.kpi.submissions).toBe(0);                   // lượt thử của giám sát không vào số liệu
  });
});

describe('TTAP: thanh toán chuyển khoản VietQR', () => {
  it('Chọn chuyển khoản → có mã VietQR (minh họa khi chưa cấu hình tài khoản) → ngân hàng báo đã nhận → ví tài xế được cộng', async () => {
    const veo = await h.veoLogin(SEED.customer.phone);
    const drv = await h.veoLogin(SEED.driverHung.phone);
    await h.call('PATCH', '/veo/driver/status', drv, { online: true, lat: 10.7749, lng: 106.6989 });
    const t = await h.call('POST', '/veo/trips', veo, { pickup: { name: '12 Lê Lợi', lat: 10.7745, lng: 106.7019 }, dropoff: { name: 'Landmark 81', lat: 10.795, lng: 106.7218 }, vehicleType: 'bike', paymentMethod: 'transfer' });
    expect(t.body.paymentMethod).toBe('transfer');
    const offers = await h.call('GET', '/veo/driver/offers', drv);
    await h.call('POST', `/veo/driver/offers/${offers.body.offers[0].offerId}/accept`, drv);
    const stage=(key:string)=>h.call('POST',`/veo/driver/trips/${t.body.id}/${key}`,drv);
    expect((await stage('arrived')).status).toBe(200);
    expect((await stage('start')).status).toBe(409);
    const p = await h.call('GET', `/veo/trips/${t.body.id}/payment`, veo);
    expect(p.body.vietqr).toMatchObject({ demo: true, memo: `VEO V${t.body.code.slice(2)}` });
    const { createHmac } = await import('node:crypto');
    const body = JSON.stringify({ txnId: 'FT2612190001', amount: p.body.amount, memo: `Chuyen tien ${p.body.vietqr.memo}` });
    const sig = createHmac('sha256', 'test-only-ttap-bank-webhook').update(body).digest('hex');
    const wh = await h.app.inject({ method: 'POST', url: '/veo/payments/bank-webhook', payload: body, headers: { 'content-type': 'application/json', 'x-bank-signature': sig } });
    expect(JSON.parse(wh.body)).toEqual({ matched: true, duplicate: false });
    const wh2 = await h.app.inject({ method: 'POST', url: '/veo/payments/bank-webhook', payload: body, headers: { 'content-type': 'application/json', 'x-bank-signature': sig } });
    expect(JSON.parse(wh2.body).duplicate).toBe(true);
    const paid = await h.call('GET', `/veo/trips/${t.body.id}/payment`, veo);
    expect(paid.body.paid).toBe(true);
    expect((await h.call('GET', '/veo/driver/wallet', drv)).body.balance).toBe(200000);
    expect((await stage('start')).status).toBe(200);
    expect((await stage('complete')).status).toBe(200);
    const w = await h.call('GET', '/veo/driver/wallet', drv);
    expect(w.body.entries[0].note).toContain('chuyển khoản');
  });

  it('Mã VietQR thật đúng chuẩn EMV (CRC16) khi đã cấu hình tài khoản', async () => {
    const { crc16 } = await import('../src/lib/vietqr.js');
    expect(crc16('123456789')).toBe('29B1');                   // giá trị kiểm chuẩn CRC-16/CCITT-FALSE
  });
});

describe('Miniapp tài xế – các API bổ sung cho giao diện', () => {
  it('R0/R1: khu vực đăng ký, chi tiết lượt được phân công; tài xế khác không xem được', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const mai = await h.reloopLink(await h.veoLogin(SEED.driverMai.phone));
    const areas = await h.call('GET', '/reloop/v1/driver/areas', hung);
    expect(areas.body.areas.map((a: any) => a.id)).toEqual(expect.arrayContaining(['Q1', 'BT', 'PN']));
    const [bag] = await pickedUp(h, hung, 1);
    const own = await h.call('GET', `/reloop/v1/driver/submissions/${bag.id}`, hung);
    expect(own.status).toBe(200);
    expect(own.body.qrCode).toBe(bag.tag);
    const other = await h.call('GET', `/reloop/v1/driver/submissions/${bag.id}`, mai);
    expect(other.status).toBe(404);
  });

  it('D17/D18: chứng từ của tài xế có mã lượt gửi để khiếu nại', async () => {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const [bag] = await pickedUp(h, hung, 1);
    await depositAndWeigh(h, hung, bag, 120);
    const docs = await h.call('GET', '/reloop/v1/driver/documents', hung);
    expect(docs.body.documents[0].submissionId).toBe(bag.id);
    const d = await h.call('GET', `/reloop/v1/driver/documents/${docs.body.documents[0].code}`, hung);
    expect(d.body.submissionId).toBe(bag.id);
    const k = await h.call('POST', '/reloop/v1/driver/complaints', hung, { submissionId: d.body.submissionId, reason: 'wrong_weight', description: 'Thùng cân thiếu so với túi' });
    expect(k.status).toBe(201);
  });
});
