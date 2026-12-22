import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { declaration, SEED, setup, type Harness } from './helpers.js';
import { binCall, BT03, pickedUp } from './deposit-helpers.js';

let h: Harness;
const bin = 'BIN-BT03';
const location = { ...BT03, binQr: bin };
const sessions = '/reloop/v1/driver/deposit-sessions';
const pull = (simulator = false) => binCall(h, bin, 'POST', '/bins/v1/commands/pull', simulator ? { simulator } : {});
const ack = (code: string, opened: boolean) => binCall(h, bin, 'POST', `/bins/v1/commands/${code}/ack`, { opened });
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

async function customer(phone?: string) {
  const { reloop } = await h.customerReady(phone);
  const { body: sub } = await h.call('POST', '/reloop/v1/submissions', reloop, declaration());
  const path = `/reloop/v1/submissions/${sub.id}`;
  return {
    sub,
    read: () => h.call('GET', path, reloop),
    cancel: (code: string) => h.call('POST', `/reloop/v1/self-drop/${code}/cancel`, reloop),
    open: (opts = {}) => h.call('POST', path + '/self-drop', reloop, { ...location, clientRequestId: randomUUID(), ...opts })
  };
}

async function driver() {
  const token = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
  const [bag] = await pickedUp(h, token, 1);
  const session = async () => (await h.call('POST', sessions, token, location)).body.sessionId;
  const id = await session();
  return {
    token, session, id,
    open: (sid = id, opts = {}) => h.call('POST', `${sessions}/${sid}/bags`, token, {
      qrCode: bag.tag, clientRequestId: randomUUID(), ...opts
    })
  };
}

it('Hủy lệnh hoặc mở ngăn thất bại trả về khai báo thường, có thể ghép chuyến sau', async () => {
  const c = await customer();
  const a = await c.open();
  await c.cancel(a.body.code);
  const cancelled = (await c.read()).body;
  const b = await c.open();
  await pull();
  await ack(b.body.code, false);
  const failed = (await c.read()).body;
  for (const s of [cancelled, failed]) expect(s).toMatchObject({ status: 'draft', selfDrop: false, pendingCommand: null });
});

it('Đổi thùng sau khi mất phản hồi không được nhận nhầm kết quả của QR cũ', async () => {
  const c = await customer();
  const clientRequestId = randomUUID();
  const cmd = await c.open({ clientRequestId });
  expect((await c.open({ clientRequestId })).body.code).toBe(cmd.body.code);
  const other = await c.open({ clientRequestId, binQr: 'BIN-DH01', lat: 10.76012, lng: 106.66625 });
  expect(other.status).toBe(409);
  expect(other.body.code).toBe('request_mismatch');
});

it('Tài xế quét lại thùng sau khi đóng app không bị kẹt với lệnh chưa giao của phiên trước', async () => {
  const d = await driver();
  const old = await d.open();
  const newSession = await d.session();
  const result = await d.open(newSession);
  expect(result.status).toBe(200);
  expect(result.body.code).not.toBe(old.body.code);
  expect((await pull()).body.commands.map((x: any) => x.code)).toEqual([result.body.code]);
});

it('Hai khách cùng quét khi thùng chỉ còn chỗ cho một lượt, hủy sẽ trả chỗ', async () => {
  const a = await customer();
  const b = await customer(SEED.customer2.phone);
  await h.db.query('UPDATE reloop.bin SET fill_grams = capacity_grams - 150 WHERE bin_id=$1', [bin]);
  const results = await Promise.all([a.open(), b.open()]);
  expect(results.map(x => x.status).sort()).toEqual([201, 422]);
  const idx = results.findIndex(x => x.status === 201);
  await [a,b][idx].cancel(results[idx].body.code);
  expect((await [a,b][1-idx].open()).status).toBe(201);
});

it('Thùng bị gỡ sau lúc quét QR phải chặn mở ngăn khi quét túi', async () => {
  const d = await driver();
  await h.db.query("UPDATE reloop.bin SET status='removed', hidden=true WHERE bin_id=$1", [bin]);
  expect((await d.open()).status).toBe(404);
  expect((await h.db.query('SELECT count(*)::int AS n FROM reloop.bin_command')).rows[0].n).toBe(0);
});

it('Trình mô phỏng khởi động lại sau khi nhận lệnh hoặc mở ngăn chỉ cân một lần', async () => {
  const c = await customer();
  const { code } = (await c.open()).body;
  expect((await pull(true)).body.commands[0].code).toBe(code);
  expect((await pull(true)).body.commands).toHaveLength(0);
  const expire = () => h.db.query("UPDATE reloop.bin_command SET sim_claimed_at = now() - interval '30 seconds' WHERE code=$1", [code]);
  await expire();
  expect((await pull()).body.commands).toHaveLength(0);
  expect((await pull(true)).body.commands[0]).toMatchObject({ code, resumeStatus: 'sent' });
  await ack(code, true);
  await expire();
  const [a,b] = await Promise.all([pull(true),pull(true)]);
  expect([...a.body.commands, ...b.body.commands]).toMatchObject([{ code, resumeStatus: 'opened' }]);
  const weigh = () => binCall(h, bin, 'POST', '/bins/v1/weights', {
    messageId: 'W-' + randomUUID(), commandCode: code, qrCode: c.sub.code, grams: 120, measuredAt: new Date().toISOString()
  });
  expect((await weigh()).body.result).toBe('applied');
  expect((await weigh()).body.result).not.toBe('applied');
  await expire();
  expect((await pull(true)).body.commands).toHaveLength(0);
  expect((await c.read()).body.pointsCredited).toBe(240);
});

it('Không khôi phục lệnh của thiết bị thật và từ chối chế độ mô phỏng ở production', async () => {
  const c = await customer();
  const { code } = (await c.open()).body;
  await pull();
  await ack(code, true);
  expect((await pull(true)).body.commands).toHaveLength(0);
  const production = config.isProduction;
  try {
    config.isProduction = true;
    expect((await pull(true)).status).toBe(403);
  } finally { config.isProduction = production; }
});

it('Hai lần gửi cùng yêu cầu trả về đúng một lệnh, thùng nhận rồi thì không còn nút hủy', async () => {
  const c = await customer();
  const opts = { clientRequestId: randomUUID() };
  const replies = await Promise.all([c.open(opts), c.open(opts)]);
  expect(replies.map(r => r.status)).toEqual([201,201]);
  expect(replies[0].body.code).toBe(replies[1].body.code);
  expect(replies[0].body.canCancel).toBe(true);
  expect((await pull()).body.commands).toHaveLength(1);
  expect((await c.open(opts)).body.canCancel).toBe(false);
});

it('Kết thúc phiên sau khi rời màn cân vẫn tổng hợp đúng số túi và thưởng', async () => {
  const d = await driver();
  const { code, qrCode } = (await d.open()).body;
  await pull();
  await ack(code, true);
  const w = await binCall(h, bin, 'POST', '/bins/v1/weights', {
    messageId: 'W-' + randomUUID(), commandCode: code, qrCode, grams: 120, measuredAt: new Date().toISOString()
  });
  expect(w.body.result).toBe('applied');
  const summary = (await h.call('POST', sessions + '/' + d.id + '/close', d.token)).body;
  expect(summary).toMatchObject({ weighedCount: 1, rewardVnd: 1200, waitingWeight: [] });
});
