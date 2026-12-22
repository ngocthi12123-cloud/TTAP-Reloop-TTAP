import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { faults, resetFaults } from '../src/lib/faults.js';
import { scan, SEED, setup, type Harness } from './helpers.js';
import { binCall, BT03, depositAndWeigh, pickedUp } from './deposit-helpers.js';

/**
 * NFR-26: sáu tình huống kiểm thử tích hợp trong tài liệu NFR.
 * Mỗi tình huống chạy 3 lần, mỗi lần từ cùng trạng thái ban đầu (xóa và nạp lại dữ liệu mẫu),
 * dùng thùng và TTAP mô phỏng, không mở thùng thật hay chuyển tiền thật. Kết quả 3 lần phải giống nhau.
 */
async function threeRuns<T>(fn: (h: Harness) => Promise<T>) {
  const results: T[] = [];
  for (let i = 0; i < 3; i++) {
    const h = await setup();
    resetFaults();
    try { results.push(await fn(h)); } finally { await h.close(); }
  }
  expect(results[1]).toEqual(results[0]);
  expect(results[2]).toEqual(results[0]);
  return results[0];
}

async function hungDriver(h: Harness) {
  const token = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
  const id = (await h.db.query('SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1', [SEED.driverHung.id])).rows[0].driver_id;
  return { token, id };
}

/** n lượt gửi đang chờ Hùng nhận, mỗi lượt có một túi trống riêng */
async function waiting(h: Harness, driverId: string, n: number) {
  const out: { id: string; tag: string }[] = [];
  for (let i = 0; i < n; i++) {
    const tag = `TAG-W${String(i).padStart(2, '0')}${randomUUID().slice(0, 3).toUpperCase()}`;
    await h.db.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, activated_at) VALUES ($1,$2,'empty',now())`, [driverId, tag]);
    const c = await h.db.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at) VALUES ($1, now()) RETURNING customer_id`, [`ext-${randomUUID()}`]);
    const s = await h.db.query(`INSERT INTO reloop.battery_submission (code, customer_id, status, safety_confirmed, estimated_grams, estimated_points, assigned_driver_id)
      VALUES ($1,$2,'waiting_driver',true,20,40,$3) RETURNING submission_id`, [`S-W${i}-${randomUUID().slice(0, 4)}`, c.rows[0].customer_id, driverId]);
    await h.db.query(`INSERT INTO reloop.submission_detail VALUES ($1,'AAA',2)`, [s.rows[0].submission_id]);
    out.push({ id: s.rows[0].submission_id, tag });
  }
  return out;
}

describe('NFR-26: sáu tình huống kiểm thử tích hợp (mỗi tình huống 3 lần)', () => {
  it('1. Quét khi mất mạng (NFR-06, 07): 20 lượt lưu máy, 1 lượt bị hủy trên máy chủ → trong 60 giây 19 xác nhận, 1 từ chối', async () => {
    const r = await threeRuns(async (h) => {
      const d = await hungDriver(h);
      const subs = await waiting(h, d.id, 20);
      // Tài xế lưu 20 lượt quét khi mất mạng (app lưu từng lượt riêng, đóng mở app vẫn còn)
      const offline = subs.map((s) => scan(s.tag, s.id, { basedOnVersion: 1, offline: true }));
      // Trong lúc đó khách của lượt thứ 8 hủy trên máy chủ
      await h.db.query(`UPDATE reloop.battery_submission SET status = 'cancelled', version = version + 1 WHERE submission_id = $1`, [subs[7].id]);
      const t0 = Date.now();
      const res = await h.call('POST', '/reloop/v1/driver/scans/sync', d.token, { scans: offline });
      const ms = Date.now() - t0;
      const tag = (await h.db.query('SELECT status, submission_id FROM reloop.qr_tag WHERE qr_code = $1', [subs[7].tag])).rows[0];
      const picked = (await h.db.query(`SELECT count(*)::int AS n FROM reloop.audit_log WHERE action = 'submission.picked_up'`)).rows[0].n;
      return {
        accepted: res.body.results.filter((x: any) => x.result === 'accepted').length,
        rejected: res.body.results.filter((x: any) => x.result === 'rejected').map((x: any) => x.reason),
        within60s: ms < 60_000, cancelledTag: tag, pickedNotices: picked
      };
    });
    expect(r).toEqual({ accepted: 19, rejected: ['stale_declaration'], within60s: true, cancelledTag: { status: 'empty', submission_id: null }, pickedNotices: 19 });
  });

  it('2. Quét trùng mã QR (NFR-08, 10): 20 yêu cầu cùng một túi → 1 liên kết; đóng lượt rồi quét lại → không có liên kết mới, đúng 1 chứng từ', async () => {
    const r = await threeRuns(async (h) => {
      const d = await hungDriver(h);
      const subs = await waiting(h, d.id, 20);
      const bag = 'TAG-0041';
      const res = await Promise.all(subs.map((s) => h.call('POST', '/reloop/v1/driver/scans', d.token, scan(bag, s.id))));
      const won = res.findIndex((x) => x.body.result === 'accepted');
      await depositAndWeigh(h, d.token, { tag: bag }, 20);
      const more = await waiting(h, d.id, 1);
      const again = await h.call('POST', '/reloop/v1/driver/scans', d.token, scan(bag, more[0].id));
      const links = (await h.db.query(`SELECT count(*)::int AS n FROM reloop.scan_event WHERE qr_code = $1 AND result = 'accepted'`, [bag])).rows[0].n;
      const docs = (await h.db.query(`SELECT count(*)::int AS n FROM reloop.handover_doc WHERE submission_id = $1`, [subs[won].id])).rows[0].n;
      return { accepted: res.filter((x) => x.body.result === 'accepted').length, rescan: again.body.reason, links, docs };
    });
    expect(r).toEqual({ accepted: 1, rescan: 'tag_not_empty', links: 1, docs: 1 });
  });

  it('3. Kết quả cân gửi lại (NFR-09, 13): thùng 20 kg, 10 lần cùng bản tin 0,4 kg → 2%; dọn thùng rồi gửi lại bản tin cũ và bản tin sai túi → vẫn 0%', async () => {
    const r = await threeRuns(async (h) => {
      const d = await hungDriver(h);
      await h.db.query(`UPDATE reloop.bin SET capacity_grams = 20000, fill_grams = 0, hidden = false WHERE bin_id = 'BIN-BT03'`);
      const [bag] = await pickedUp(h, d.token, 1, 400);
      const sess = await h.call('POST', '/reloop/v1/driver/deposit-sessions', d.token, { binQr: 'BIN-BT03', ...BT03 });
      const cmd = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, d.token, { qrCode: bag.tag, clientRequestId: randomUUID() });
      const msg = { messageId: 'W-BT03-000001', commandCode: cmd.body.code, qrCode: bag.tag, grams: 400, measuredAt: new Date().toISOString() };
      const results = [];
      for (let i = 0; i < 10; i++) results.push((await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/weights', msg)).body.result);
      const before = (await h.db.query(`SELECT fill_grams, capacity_grams FROM reloop.bin WHERE bin_id = 'BIN-BT03'`)).rows[0];
      const admin = await h.adminLogin();
      await h.call('POST', '/reloop/v1/admin/bins/BIN-BT03/cleanings', admin, { removedKg: 0.4 });
      const replay = (await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/weights', msg)).body.result;
      const wrongTag = (await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/weights', { ...msg, messageId: 'W-BT03-000002', qrCode: 'TAG-KHAC', measuredAt: new Date().toISOString() })).body;
      const oldNewId = (await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/weights', { ...msg, messageId: 'W-BT03-000003' })).body;
      const after = (await h.db.query(`SELECT fill_grams FROM reloop.bin WHERE bin_id = 'BIN-BT03'`)).rows[0];
      const unsigned = await h.app.inject({ method: 'POST', url: '/bins/v1/weights', payload: JSON.stringify(msg), headers: { 'content-type': 'application/json', 'x-bin-id': 'BIN-BT03' } });
      return {
        applied: results.filter((x) => x === 'applied').length, duplicates: results.filter((x) => x === 'duplicate').length,
        fillPctBefore: Math.round(before.fill_grams / before.capacity_grams * 100), replay, wrongTag: wrongTag.reason, oldMessage: oldNewId.reason,
        fillPctAfter: after.fill_grams, unsignedStatus: unsigned.statusCode
      };
    });
    expect(r).toEqual({ applied: 1, duplicates: 9, fillPctBefore: 2, replay: 'duplicate', wrongTag: 'already_weighed', oldMessage: 'stale_after_clean', fillPctAfter: 0, unsignedStatus: 401 });
  });

  it('4. Thùng mất kết nối (NFR-10, 14): gửi lệnh, thùng không xác nhận, không có số cân → sau 5 giây báo chưa xác nhận, không mở lần hai, không đóng lượt, không cộng điểm', async () => {
    const r = await threeRuns(async (h) => {
      const d = await hungDriver(h);
      const [bag] = await pickedUp(h, d.token, 1, 120);
      const sess = await h.call('POST', '/reloop/v1/driver/deposit-sessions', d.token, { binQr: 'BIN-BT03', ...BT03 });
      const cmd = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, d.token, { qrCode: bag.tag, clientRequestId: randomUUID() });
      // Thùng mất kết nối: không lấy lệnh, không xác nhận, không gửi số cân. Giả lập 5 giây trôi qua.
      await h.db.query(`UPDATE reloop.bin_command SET sent_at = sent_at - interval '5 seconds' WHERE code = $1`, [cmd.body.code]);
      const st = await h.call('GET', `/reloop/v1/driver/commands/${cmd.body.code}`, d.token);
      const second = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, d.token, { qrCode: bag.tag, clientRequestId: randomUUID() });
      const cmds = (await h.db.query('SELECT count(*)::int AS n FROM reloop.bin_command WHERE submission_id = $1', [bag.id])).rows[0].n;
      const sub = (await h.db.query('SELECT status, closed_at FROM reloop.battery_submission WHERE submission_id = $1', [bag.id])).rows[0];
      const pts = (await h.db.query('SELECT count(*)::int AS n FROM reloop.point_entry WHERE customer_id = $1', [bag.customerId])).rows[0].n;
      return { unconfirmed: st.body.unconfirmed, second: second.body.code, commands: cmds, status: sub.status, closed: !!sub.closed_at, points: pts };
    });
    expect(r).toEqual({ unconfirmed: true, second: 'command_pending', commands: 1, status: 'picked_up', closed: false, points: 0 });
  });

  it('5. Đổi voucher cuối (NFR-12): hai khách 150 điểm cùng đổi voucher 100 điểm còn 1 mã → một người nhận, người kia giữ nguyên 150', async () => {
    const r = await threeRuns(async (h) => {
      const a = await h.customerReady(SEED.customer.phone);
      const b = await h.customerReady(SEED.customer2.phone);
      for (const t of [a, b]) {
        const me = await h.call('GET', '/reloop/v1/me', t.reloop);
        await h.db.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key) VALUES ($1,150,'adjust',$2)`, [me.body.customerId, `test:${me.body.customerId}`]);
      }
      await h.db.query(`INSERT INTO reloop.voucher (voucher_id, name, sponsor, kind, points_cost, quantity_total, quantity_left, valid_to) VALUES ('V-LAST','Voucher cuối','Test','partner',100,1,1,'2099-01-01')`);
      const res = await Promise.all([a, b].map((t) => h.call('POST', '/reloop/v1/vouchers/V-LAST/redeem', t.reloop)));
      const bal = await Promise.all([a, b].map(async (t) => (await h.call('GET', '/reloop/v1/me', t.reloop)).body.pointsBalance));
      const left = (await h.db.query(`SELECT quantity_left FROM reloop.voucher WHERE voucher_id = 'V-LAST'`)).rows[0].quantity_left;
      const neg = (await h.db.query(`SELECT count(*)::int AS n FROM (SELECT customer_id, sum(delta) s FROM reloop.point_entry GROUP BY customer_id) x WHERE s < 0`)).rows[0].n;
      // Thêm: cấp mã thất bại thì số dư và kho giữ nguyên
      await h.db.query(`UPDATE reloop.voucher SET quantity_left = 5 WHERE voucher_id = 'V-CAR20'`);
      await h.db.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key) SELECT customer_id, 2000, 'adjust', 'test:more' FROM reloop.customer WHERE external_customer_id = $1`, [SEED.customer.id]);
      const beforeFail = (await h.call('GET', '/reloop/v1/me', a.reloop)).body.pointsBalance;
      faults.promoIssueFail = 1;
      const fail = await h.call('POST', '/reloop/v1/vouchers/V-CAR20/redeem', a.reloop);
      const afterFail = (await h.call('GET', '/reloop/v1/me', a.reloop)).body.pointsBalance;
      const car = (await h.db.query(`SELECT quantity_left FROM reloop.voucher WHERE voucher_id = 'V-CAR20'`)).rows[0].quantity_left;
      return { statuses: res.map((x) => x.status).sort((x, y) => x - y), balances: [...bal].sort((x, y) => x - y), left, negative: neg, failStatus: fail.status, balanceKept: afterFail === beforeFail, carLeft: car };
    });
    expect(r).toEqual({ statuses: [201, 409], balances: [50, 150], left: 0, negative: 0, failStatus: 502, balanceKept: true, carLeft: 5 });
  });

  it('6. Thưởng bị giữ và mất phản hồi (NFR-11, 15): 10 lần kết quả chờ xem xét → không cộng; duyệt → cộng một lần; mất phản hồi khi chi → không tạo lệnh chi thứ hai, không báo đã chi', async () => {
    const r = await threeRuns(async (h) => {
      const d = await hungDriver(h);
      const [bag] = await pickedUp(h, d.token, 1, 200);
      const sess = await h.call('POST', '/reloop/v1/driver/deposit-sessions', d.token, { binQr: 'BIN-BT03', ...BT03 });
      const cmd = await h.call('POST', `/reloop/v1/driver/deposit-sessions/${sess.body.sessionId}/bags`, d.token, { qrCode: bag.tag, clientRequestId: randomUUID() });
      const msg = { messageId: 'W-HOLD-000001', commandCode: cmd.body.code, qrCode: bag.tag, grams: 130, measuredAt: new Date().toISOString() };
      for (let i = 0; i < 10; i++) await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/weights', msg);
      const heldRewards = (await h.db.query('SELECT count(*)::int AS n FROM reloop.reward_entry')).rows[0].n;
      const holds = (await h.db.query('SELECT count(*)::int AS n FROM reloop.reward_hold')).rows[0].n;
      const admin = await h.adminLogin();
      const ok1 = (await h.call('POST', `/reloop/v1/admin/holds/${bag.id}/resolve`, admin, { decision: 'release', note: 'Đã xác minh' })).status;
      const ok2 = (await h.call('POST', `/reloop/v1/admin/holds/${bag.id}/resolve`, admin, { decision: 'release', note: 'Bấm lại' })).status;
      const rewards = (await h.db.query('SELECT coalesce(sum(amount),0)::int AS s FROM reloop.reward_entry')).rows[0].s;
      const p = await h.call('POST', '/reloop/v1/admin/payouts', admin);
      faults.payoutResponseLost = 1;
      const send1 = await h.call('POST', `/reloop/v1/admin/payouts/${p.body.payoutId}/send`, admin);
      const send2 = await h.call('POST', `/reloop/v1/admin/payouts/${p.body.payoutId}/send`, admin);
      const veoPayouts = (await h.db.query('SELECT count(*)::int AS n FROM veo.driver_payouts')).rows[0].n;
      const rec = await h.call('POST', `/reloop/v1/admin/payouts/${p.body.payoutId}/reconcile`, admin);
      const wallet = (await h.db.query(`SELECT count(*)::int AS n FROM veo.wallet_entries WHERE ref LIKE 'payout:%'`)).rows[0].n;
      return { rewardsWhileHeld: heldRewards, holds, release: [ok1, ok2], rewardOnce: rewards, afterLost: send1.body.status, resend: send2.body.code, veoPayouts, reconciled: rec.body.status, walletCredits: wallet };
    });
    expect(r).toEqual({ rewardsWhileHeld: 0, holds: 1, release: [200, 409], rewardOnce: 1300, afterLost: 'unknown', resend: 'needs_reconcile', veoPayouts: 1, reconciled: 'confirmed', walletCredits: 1 });
  });
});
