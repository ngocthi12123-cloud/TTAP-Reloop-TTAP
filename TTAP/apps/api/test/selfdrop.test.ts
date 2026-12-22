import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declaration, SEED, setup, type Harness } from './helpers.js';
import { binCall, BT03 } from './deposit-helpers.js';

let h: Harness;
beforeEach(async () => { h = await setup(); });
afterEach(async () => { await h.close(); });

describe('Khách tự mang pin đến thùng', () => {
  it('Quét mã thùng ở xa bị chặn; ở sát thùng → mở ngăn → cân khớp → cộng điểm khách, không có thưởng tài xế, có chứng từ', async () => {
    const s = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', s.reloop, declaration(4, 2))).body;   // 4 AA + 2 AAA ≈ 120 g
    expect(sub.status).toBe('draft');

    const far = await h.call('POST', `/reloop/v1/submissions/${sub.id}/self-drop`, s.reloop, { binQr: 'BIN-BT03', lat: 10.7745, lng: 106.7019, clientRequestId: randomUUID() });
    expect(far.body.code).toBe('too_far');

    const req = randomUUID();
    const open = await h.call('POST', `/reloop/v1/submissions/${sub.id}/self-drop`, s.reloop, { binQr: 'bin-bt03', ...BT03, clientRequestId: req });
    expect(open.status).toBe(201);
    expect(open.body).toMatchObject({ status: 'sent', binId: 'BIN-BT03', submissionCode: sub.code });
    const again = await h.call('POST', `/reloop/v1/submissions/${sub.id}/self-drop`, s.reloop, { binQr: 'BIN-BT03', ...BT03, clientRequestId: req });
    expect(again.body.code).toBe(open.body.code);                        // gửi lại cùng yêu cầu: không mở ngăn lần hai
    expect((await h.call('GET', `/reloop/v1/submissions/${sub.id}`, s.reloop)).body.statusLabel).toBe('Đang bỏ vào thùng');

    const pulled = await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/commands/pull');
    const cmd = pulled.body.commands.find((c: any) => c.code === open.body.code);
    expect(cmd.qrCode).toBe(sub.code);                                   // không có tem: thùng nhận mã lượt gửi
    expect((await h.call('POST', `/reloop/v1/self-drop/${open.body.code}/cancel`, s.reloop)).body.code).toBe('command_delivered');
    await binCall(h, 'BIN-BT03', 'POST', `/bins/v1/commands/${cmd.code}/ack`, { opened: true });
    expect((await h.call('GET', `/reloop/v1/self-drop/${cmd.code}`, s.reloop)).body.label).toContain('Ngăn đã mở');
    const w = await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/weights', { messageId: `W-${randomUUID()}`, commandCode: cmd.code, qrCode: sub.code, grams: 118, measuredAt: new Date().toISOString() });
    expect(w.body.result).toBe('applied');

    const st = await h.call('GET', `/reloop/v1/self-drop/${cmd.code}`, s.reloop);
    expect(st.body.result).toMatchObject({ measuredGrams: 118, reconcile: 'match', points: 236, submissionStatus: 'completed' });
    const rewards = await h.db.query('SELECT count(*)::int AS n FROM reloop.reward_entry WHERE submission_id = $1', [sub.id]);
    expect(rewards.rows[0].n).toBe(0);
    const doc = await h.call('GET', `/reloop/v1/submissions/${sub.id}/document`, s.reloop);
    expect(doc.body).toMatchObject({ selfDrop: true, customerToBin: { binId: 'BIN-BT03' } });
    const note = await h.db.query(`SELECT title FROM veo.notifications WHERE user_id = $1 AND source = 'reloop' ORDER BY created_at DESC LIMIT 1`, [SEED.customer.id]);
    expect(note.rows[0].title).toBe('+236 điểm Eco');
  });

  it('Thùng chưa nhận lệnh → khách hủy, lượt về "Đã lưu"; thùng không mở được ngăn cũng trả lượt về "Đã lưu"', async () => {
    const s = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', s.reloop, declaration(2, 0))).body;
    const a = await h.call('POST', `/reloop/v1/submissions/${sub.id}/self-drop`, s.reloop, { binQr: 'BIN-BT03', ...BT03, clientRequestId: randomUUID() });
    expect((await h.call('POST', `/reloop/v1/self-drop/${a.body.code}/cancel`, s.reloop)).body.status).toBe('abandoned');
    expect((await h.call('GET', `/reloop/v1/submissions/${sub.id}`, s.reloop)).body.status).toBe('draft');

    const b = await h.call('POST', `/reloop/v1/submissions/${sub.id}/self-drop`, s.reloop, { binQr: 'BIN-BT03', ...BT03, clientRequestId: randomUUID() });
    await binCall(h, 'BIN-BT03', 'POST', '/bins/v1/commands/pull');
    await binCall(h, 'BIN-BT03', 'POST', `/bins/v1/commands/${b.body.code}/ack`, { opened: false, error: 'jam' });
    expect((await h.call('GET', `/reloop/v1/self-drop/${b.body.code}`, s.reloop)).body.status).toBe('failed');
    expect((await h.call('GET', `/reloop/v1/submissions/${sub.id}`, s.reloop)).body.status).toBe('draft');
  });
});
