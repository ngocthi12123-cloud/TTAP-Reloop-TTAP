import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED, setup, type Harness } from './helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

async function collectorLogin() {
  const a = await h.call('POST', '/reloop/v1/admin/login', undefined, SEED.collector);
  const v = await h.call('POST', '/reloop/v1/admin/login/verify', undefined, { challengeId: a.body.challengeId, code: a.body.devCode });
  return v.body.token as string;
}

describe('Lệnh thu gom thùng đầy', () => {
  it('Quản trị báo thu gom → đơn vị nhận lệnh → quét đúng mã thùng, nhập kg → thùng về 0%, lệnh đóng', async () => {
    const admin = await h.adminLogin();
    const bins = (await h.call('GET', '/reloop/v1/admin/bins', admin)).body;
    const q101 = bins.alerts.find((a: any) => a.binId === 'BIN-Q101');
    expect(q101).toMatchObject({ hasOrder: false });
    expect(q101.message).toContain('Báo thu gom');
    expect(bins.bins.find((b: any) => b.binId === 'BIN-BT07').openOrder).toMatchObject({ trigger: 'auto', status: 'sent' });

    const o = await h.call('POST', '/reloop/v1/admin/bins/BIN-Q101/collection-orders', admin, { note: 'Lấy trước 17h' });
    expect(o.status).toBe(201);
    expect(o.body).toMatchObject({ status: 'sent', trigger: 'admin', fillPctAt: 92, collector: { id: 'DV-01' } });
    expect((await h.call('POST', '/reloop/v1/admin/bins/BIN-Q101/collection-orders', admin, {})).body.code).toBe('order_open');

    const col = await collectorLogin();
    expect((await h.call('GET', '/reloop/v1/admin/me', col)).body).toMatchObject({ role: 'collector', collectorId: 'DV-01' });
    expect((await h.call('GET', '/reloop/v1/admin/bins', col)).status).toBe(403);          // không vào được trang quản trị khác
    expect((await h.call('GET', '/reloop/v1/admin/collector/orders', admin)).status).toBe(403);
    const mine = (await h.call('GET', '/reloop/v1/admin/collector/orders', col)).body;
    expect(mine.open.map((x: any) => x.bin.id).sort()).toEqual(['BIN-BT07', 'BIN-Q101']);
    expect((await h.call('POST', `/reloop/v1/admin/collector/orders/${o.body.id}/accept`, col)).body.status).toBe('accepted');
    expect((await h.call('POST', `/reloop/v1/admin/collector/orders/${o.body.id}/collect`, col, { binQr: 'BIN-BT03', removedKg: 33 })).body.code).toBe('wrong_bin');
    const done = await h.call('POST', `/reloop/v1/admin/collector/orders/${o.body.id}/collect`, col, { binQr: 'bin-q101', removedKg: 33.1 });
    expect(done.body).toMatchObject({ status: 'collected', collectedGrams: 33100 });
    const after = (await h.call('GET', '/reloop/v1/admin/bins', admin)).body.bins.find((b: any) => b.binId === 'BIN-Q101');
    expect(after).toMatchObject({ fillPct: 0, openOrder: null, lastCleaning: { removedGrams: 33100, collector: 'Công ty Môi trường Xanh' } });
  });

  it('Thùng vượt 80% sau khi cân → tự tạo lệnh; quản trị bấm "Đã dọn" thì lệnh đang mở cũng đóng', async () => {
    const admin = await h.adminLogin();
    await h.db.query(`UPDATE reloop.bin SET fill_grams = 31000 WHERE bin_id = 'BIN-BT03'`);   // 77,5%
    const { autoOrderIfNearFull } = await import('../src/reloop/collection.js');
    expect(await autoOrderIfNearFull(h.db, 'BIN-BT03', 31000, 40000)).toBeNull();
    const r = await autoOrderIfNearFull(h.db, 'BIN-BT03', 33000, 40000);
    expect(r).toMatchObject({ created: true });
    expect(await autoOrderIfNearFull(h.db, 'BIN-BT03', 34000, 40000)).toMatchObject({ created: false });   // không tạo trùng
    await h.call('POST', '/reloop/v1/admin/bins/BIN-BT03/cleanings', admin, { removedKg: 33 });
    const o = (await h.call('GET', '/reloop/v1/admin/collection-orders?status=collected', admin)).body.orders;
    expect(o.find((x: any) => x.bin.id === 'BIN-BT03')).toMatchObject({ status: 'collected', trigger: 'auto', collectedGrams: 33000 });
  });
});
