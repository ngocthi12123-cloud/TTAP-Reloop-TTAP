import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nearestWithTie, planDispatch } from '../src/veo/dispatch.js';
import { declaration, dropoff, SEED, setup, type Harness } from './helpers.js';

/**
 * Luật ghép tài xế quanh thùng hẻm 107 Đào Duy Từ với 3 tài xế thử nghiệm:
 *   Phúc ~0,5 km (chưa tham gia ReLoop) · Mai ~1,2 km (tham gia, đang tắt nhận pin) · Hùng ~2,6 km (tham gia, bật nhận pin)
 */
const pickup = { name: SEED.place.dh01.name, lat: SEED.place.dh01.lat, lng: SEED.place.dh01.lng };

describe('Chọn tài xế (hàm thuần)', () => {
  it('Ngang nhau (lệch ≤ 100 m) thì bốc ngẫu nhiên, xa hơn thì không', () => {
    const c = [{ id: 'a', km: 1.0 }, { id: 'b', km: 1.06 }, { id: 'c', km: 1.5 }];
    expect(nearestWithTie(c, 0.1, () => 0)!.id).toBe('a');
    expect(nearestWithTie(c, 0.1, () => 0.99)!.id).toBe('b');
    const seen = new Set(Array.from({ length: 50 }, (_, i) => nearestWithTie(c, 0.1, () => (i % 10) / 10)!.id));
    expect([...seen].sort()).toEqual(['a', 'b']);
  });

  it('Ưu tiên 1 xét vòng 2 km trước rồi mới tới 3 km; ngoài 3 km rơi xuống ưu tiên 2', () => {
    const c = [{ id: 'thuong', km: 0.4 }, { id: 'reloop25', km: 2.5 }, { id: 'reloop18', km: 1.8 }, { id: 'reloop4', km: 4 }];
    expect(planDispatch(c, { eligible: new Set(['reloop25', 'reloop18']) })).toMatchObject({ driver: { id: 'reloop18' }, priority: 1, withBattery: true });
    expect(planDispatch(c, { eligible: new Set(['reloop25']) })).toMatchObject({ driver: { id: 'reloop25' }, priority: 1 });
    const p2 = planDispatch(c, { eligible: new Set(['reloop4']) })!;
    expect(p2).toMatchObject({ driver: { id: 'thuong' }, priority: 2, withBattery: false });
    expect(p2.holdReason).toContain('3 km');
    // Chuyến thường: luôn người gần nhất
    expect(planDispatch(c, null)).toMatchObject({ driver: { id: 'thuong' }, priority: 2, withBattery: false, holdReason: null });
  });
});

describe('Ghép tài xế quanh thùng hẻm 107 Đào Duy Từ', () => {
  let h: Harness;
  let d: Record<'hung' | 'mai' | 'phuc', string>;
  beforeEach(async () => {
    h = await setup();
    d = { hung: await h.veoLogin(SEED.driverHung.phone), mai: await h.veoLogin(SEED.driverMai.phone), phuc: await h.veoLogin(SEED.driverPhuc.phone) };
    for (const k of ['hung', 'mai', 'phuc'] as const) await h.call('PATCH', '/veo/driver/status', d[k], { online: true, ...SEED.testDrivers[k] });
  });
  afterEach(async () => { await h.close(); });

  const offersOf = async (who: 'hung' | 'mai' | 'phuc') => (await h.call('GET', '/veo/driver/offers', d[who])).body.offers;

  it('Có thùng hẻm 107 Đào Duy Từ, khu vực hiện nút "Gửi pin cũ", thùng gần nhất là thùng này', async () => {
    const c = await h.customerReady();
    const a = await h.call('GET', `/veo/reloop/availability?lat=${pickup.lat}&lng=${pickup.lng}`, c.veo);
    expect(a.body).toMatchObject({ show: true, areaName: 'Diên Hồng (Quận 10)' });
    const bins = await h.call('GET', `/reloop/v1/bins/nearby?lat=${pickup.lat}&lng=${pickup.lng}`, c.reloop);
    expect(bins.body.bins[0]).toMatchObject({ binId: 'BIN-DH01', name: 'Hẻm 107 Đào Duy Từ, P. Diên Hồng', distanceM: 0, openHours: '24/7' });
  });

  it('Ưu tiên 1: chuyến kèm pin → Hùng (ReLoop, bật nhận pin, 2,6 km) dù Phúc và Mai gần hơn', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t = await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id });
    expect(t.body).toMatchObject({ hasBattery: true, dispatchPriority: 1, batteryHeld: null });
    expect(await offersOf('phuc')).toHaveLength(0);
    expect(await offersOf('mai')).toHaveLength(0);
    expect(await offersOf('hung')).toHaveLength(1);
  });

  it('Chuyến thường → Phúc (gần nhất)', async () => {
    const c = await h.customerReady();
    const t = await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike' });
    expect(t.body.hasBattery).toBe(false);
    expect(await offersOf('phuc')).toHaveLength(1);
  });

  it('Ưu tiên 2: Hùng tắt "Nhận pin trong ca này" → chuyến về Phúc, pin "Chờ ghép" và khách được báo rõ; lần đặt sau tự gắn cho Hùng', async () => {
    const c = await h.customerReady();
    // Hùng tắt nhận pin bằng công tắc trên trang chủ TTAP Driver
    const off = await h.call('PATCH', '/veo/driver/reloop-shift', d.hung, { acceptingPins: false });
    expect(off.body).toMatchObject({ available: true, enrolled: true, acceptingPins: false, eligible: false, reason: 'Tài xế đã tắt nhận pin trong ca' });

    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t1 = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    expect(t1).toMatchObject({ hasBattery: false, dispatchPriority: 2 });
    expect(t1.batteryHeld).toMatchObject({ code: sub.code });
    expect(t1.batteryHeld.reason).toContain('3 km');
    expect(await offersOf('phuc')).toHaveLength(1);
    expect(await offersOf('hung')).toHaveLength(0);

    const held = await h.call('GET', `/reloop/v1/submissions/${sub.id}`, c.reloop);
    expect(held.body).toMatchObject({ status: 'held', statusLabel: 'Chờ ghép', held: { tripId: t1.code, times: 1 } });
    const notes = (await h.call('GET', '/veo/notifications', c.veo)).body.notifications;
    expect(notes.find((n: any) => n.title === 'Tài xế không nhận pin chuyến này').body).toContain(sub.code);
    expect((await h.call('GET', '/veo/reloop/held', c.veo)).body.submission).toMatchObject({ submissionId: sub.id, code: sub.code });

    // Chuyến 1 xong; Hùng bật lại nhận pin; khách đặt chuyến mới KHÔNG chọn pin → tự gắn lượt đang Chờ ghép
    const offer = (await offersOf('phuc'))[0];
    await h.call('POST', `/veo/driver/offers/${offer.offerId}/accept`, d.phuc);
    for (const step of ['arrived', 'start', 'complete']) await h.call('POST', `/veo/driver/trips/${t1.id}/${step}`, d.phuc);
    expect((await h.call('PATCH', '/veo/driver/reloop-shift', d.hung, { acceptingPins: true })).body).toMatchObject({ acceptingPins: true, eligible: true });
    const t2 = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike' })).body;
    expect(t2).toMatchObject({ hasBattery: true, dispatchPriority: 1, batteryHeld: null });
    expect(t2.battery).toMatchObject({ submissionId: sub.id, status: 'waiting_driver' });
    expect(await offersOf('hung')).toHaveLength(1);
    expect((await h.call('GET', '/veo/reloop/held', c.veo)).body.submission).toBeNull();
  });

  it('Vòng 2 km trước: Mai bật nhận pin (1,2 km) thì được chọn trước Hùng (2,6 km)', async () => {
    const mai = await h.reloopLink(d.mai);
    await h.call('PATCH', '/reloop/v1/driver/availability', mai, { acceptingPins: true });
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id });
    expect(await offersOf('mai')).toHaveLength(1);
    expect(await offersOf('hung')).toHaveLength(0);
  });

  it('Hùng từ chối đơn → không còn ai ưu tiên 1 → Phúc nhận chuyến, pin Chờ ghép', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    const o = (await offersOf('hung'))[0];
    await h.call('POST', `/veo/driver/offers/${o.offerId}/decline`, d.hung);
    expect(await offersOf('phuc')).toHaveLength(1);
    const now = (await h.call('GET', `/veo/trips/${t.id}`, c.veo)).body;
    expect(now).toMatchObject({ hasBattery: false, dispatchPriority: 2 });
    expect(now.batteryHeld.code).toBe(sub.code);
  });

  it('Hùng tắt nhận pin SAU khi có đơn rồi mới bấm nhận → vẫn chạy chuyến, pin Chờ ghép với lý do rõ ràng', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    const o = (await offersOf('hung'))[0];
    await h.call('PATCH', '/veo/driver/reloop-shift', d.hung, { acceptingPins: false });
    const acc = await h.call('POST', `/veo/driver/offers/${o.offerId}/accept`, d.hung);
    expect(acc.status).toBe(200);
    expect(acc.body).toMatchObject({ status: 'assigned', hasBattery: false });
    const now = (await h.call('GET', `/veo/trips/${t.id}`, c.veo)).body;
    expect(now.batteryHeld).toMatchObject({ code: sub.code, reason: 'Tài xế đã tắt nhận pin trong ca' });
  });

  it('Tài xế hết túi khi đón khách → bấm "Hết túi" → pin Chờ ghép, tự tắt nhận pin, màn chuyến của khách hiện lý do', async () => {
    const c = await h.customerReady();
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    const o = (await offersOf('hung'))[0];
    await h.call('POST', `/veo/driver/offers/${o.offerId}/accept`, d.hung);
    const hung = await h.reloopLink(d.hung);
    const r = await h.call('POST', `/reloop/v1/driver/submissions/${sub.id}/release`, hung, { reason: 'no_bag' });
    expect(r.body).toMatchObject({ acceptingPins: false, submission: { status: 'held' } });
    const now = (await h.call('GET', `/veo/trips/${t.id}`, c.veo)).body;
    expect(now.batteryHeld).toMatchObject({ code: sub.code, reason: 'Tài xế đã hết túi thu gom' });
    expect(now.hasBattery).toBe(false);
    // Không bị chặn bắt đầu chuyến vì pin
    await h.call('POST', `/veo/driver/trips/${t.id}/arrived`, d.hung);
    expect((await h.call('POST', `/veo/driver/trips/${t.id}/start`, d.hung)).status).toBe(200);
    expect((await h.call('GET', '/veo/driver/reloop-shift', d.hung)).body).toMatchObject({ acceptingPins: false });
  });

  it('Khách chọn "Tự mang đến thùng" → về "Đã lưu", không tự gắn chuyến sau; tắt gửi kèm cho một chuyến cũng được', async () => {
    const c = await h.customerReady();
    await h.call('PATCH', '/veo/driver/reloop-shift', d.hung, { acceptingPins: false });
    const sub = (await h.call('POST', '/reloop/v1/submissions', c.reloop, declaration())).body;
    const t1 = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', reloopSubmissionId: sub.id })).body;
    await h.call('POST', `/veo/trips/${t1.id}/cancel`, c.veo);
    // Đặt lại nhưng tắt "gửi kèm" lần này
    const t2 = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike', skipHeldBattery: true })).body;
    expect(t2.hasBattery).toBe(false);
    await h.call('POST', `/veo/trips/${t2.id}/cancel`, c.veo);
    const self = await h.call('POST', `/reloop/v1/submissions/${sub.id}/hold-choice`, c.reloop, { choice: 'self_drop' });
    expect(self.body).toMatchObject({ status: 'draft', held: null });
    const t3 = (await h.call('POST', '/veo/trips', c.veo, { pickup, dropoff, vehicleType: 'bike' })).body;
    expect(t3.hasBattery).toBe(false);
  });
});
