import Fastify from 'fastify';
import { it, expect } from 'vitest';
import { addSamples } from '../src/seed.js';
import { makeVeoCtx } from '../src/veo/context.js';
import { veoCustomerRoutes } from '../src/veo/customer.routes.js';
import { depositAndWeigh, pickedUp } from './deposit-helpers.js';
import { setup, SEED } from './helpers.js';

it('V3.1 · Nạp bổ sung không hồi sinh tem, không cộng phí lần hai hoặc thêm lịch sử cho Minh Anh', async () => {
  const h = await setup();
  try {
    expect(await addSamples(h.db)).toEqual({ trips: 3, tags: 8 });
    await h.db.query("UPDATE reloop.qr_tag SET status='disabled' WHERE qr_code='TAG-0045'");
    expect(await addSamples(h.db)).toEqual({ trips: 0, tags: 0 });
    expect((await h.db.query("SELECT status FROM reloop.qr_tag WHERE qr_code='TAG-0045'")).rows[0].status).toBe('disabled');
    const history = await h.db.query("SELECT customer_id, driver_id FROM veo.trips WHERE status='completed'");
    expect(history.rows).toHaveLength(3);
    for (const row of history.rows) expect(row).toEqual({customer_id: SEED.customer2.id,driver_id: SEED.driverMai.id});
    expect((await h.db.query("SELECT 1 FROM veo.wallet_entries WHERE ref LIKE 'fee:%'")).rowCount).toBe(3);
  } finally { await h.close(); }
});

it('V3.1 · Trả trạng thái gián đoạn khác với ngoài vùng hoặc không có lượt chờ', async () => {
  const h = await setup();
  const app = Fastify();
  try {
    const headers = {authorization: 'Bearer ' + await h.veoLogin(SEED.customer.phone)};
    const ctx = makeVeoCtx(h.app, h.db);
    await veoCustomerRoutes(app,ctx);
    const read = async (url: string) => (await app.inject({ url, headers })).json();
    const area = '/reloop/availability?lat=10.8411&lng=106.81';
    expect(await read(area)).toMatchObject({show: false, areaName: null});
    expect((await read(area)).unavailable).toBeUndefined();
    expect(await read('/reloop/held')).toEqual({submission: null});
    ctx.reloop = async () => { throw new Error('offline'); };
    expect(await read(area)).toMatchObject({show: false, unavailable: true});
    expect(await read('/reloop/held')).toEqual({submission: null, unavailable: true});
    ctx.reloop = async <T>() => ({status: 503, body: {} as T});
    expect((await read(area)).unavailable).toBe(true);
    expect((await read('/reloop/held')).unavailable).toBe(true);
  } finally { await app.close(); await h.close(); }
});

it('V3.1 · Thông báo tạm giữ phân biệt cân lệch và cân khớp, không lộ mã cảnh báo', async () => {
  const h = await setup();
  try {
    const hung = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const bags = await pickedUp(h,hung,2,120);
    const weigh = async (index: number, grams: number) => {
      const { command } = await depositAndWeigh(h,hung,bags[index],grams);
      return (await h.call('GET','/reloop/v1/driver/commands/'+command.code,hung)).body.result;
    };
    const mismatch = await weigh(0,80);
    expect(mismatch.holdMessage).toContain('chênh lệch');
    await h.db.query(`UPDATE reloop.config SET value=jsonb_set(value,'{burst_submissions,minCount}','1') WHERE key='fraud_rules'`);
    const held = await weigh(1,120);
    expect(held).toMatchObject({reconcile: 'match', heldRewardVnd: 1200, rewardVnd: 0});
    expect(held.holdMessage).toContain('xem xét');
    expect(held.holdMessage).not.toMatch(/lệch|burst_submissions/);
  } finally { await h.close(); }
});
