import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { searchPlaces, reversePlace } from '../src/veo/places.js';
import { migrate } from '../src/migrate.js';
import { depositAndWeigh } from './deposit-helpers.js';
import { declaration, SEED, setup, scan, type Harness } from './helpers.js';

const pin = { lat: 10.86715, lng: 106.755 };
const pickup = { name: 'Him Lam Phú Đông', ...pin };
const dropoff = { name: 'Điểm đến', lat: 10.92905, lng: 106.78539 };
const center = { lat: 10.8673586, lng: 106.7547046 };
const bin = 'BIN-TD01';
const name = '47 Đường C, Him Lam Phú Đông, Dĩ An, Bình Dương';
let h: Harness;
const saved = config.demoBinLocation;
beforeEach(async () => { h = await setup(); config.demoBinLocation = true; });
afterEach(async () => { config.demoBinLocation = saved; await h.close(); });

it('Tìm được cả hai vị trí và không dời ghim. Chỉ đón trong vùng mới hiện Gửi pin cũ', async () => {
  expect((await searchPlaces('him lam phu dong'))[0]).toMatchObject(pickup);
  expect((await searchPlaces(name))[0]).toMatchObject({ id: 'td01', ...center });
  expect(await reversePlace(pin.lat, pin.lng)).toMatchObject(pickup);
  expect(await reversePlace(center.lat, center.lng)).toMatchObject({ id: 'td01', ...center });
  const c = await h.customerReady();
  const show = async (lat: number, lng: number) =>
    (await h.call('GET', '/veo/reloop/availability?lat='+lat+'&lng='+lng, c.veo)).body;
  expect(await show(pin.lat, pin.lng)).toMatchObject({show:true,linked:true,areaName:'Thủ Đức – Him Lam Phú Đông'});
  expect((await show(center.lat, center.lng)).show).toBe(true);
  expect((await show(pin.lat + 0.026, pin.lng)).show).toBe(true);
  expect((await show(pin.lat + 0.028, pin.lng)).show).toBe(false);
  const bins = (await h.call('GET', '/reloop/v1/bins/nearby?lat=10.86715&lng=106.755', c.reloop)).body.bins;
  expect(bins[0]).toMatchObject({binId:bin,name,openHours:'24/7'});
  expect(bins[0].distanceM).toBeGreaterThanOrEqual(39);
  expect(bins[0].distanceM).toBeLessThanOrEqual(41);
});

it('Đúng hành trình trong ảnh, ghép xe, nhận túi, quét tại điểm đón và cân. Khởi động lại giữ số cân', async () => {
  config.demoBinLocation = false;
  const c = await h.customerReady();
  const driver = await h.veoLogin(SEED.driverHung.phone);
  const d = await h.reloopLink(driver);
  await h.call('PATCH','/veo/driver/status',driver,{online:true,...pin});
  const sub = (await h.call('POST','/reloop/v1/submissions',c.reloop,declaration())).body;
  const trip = (await h.call('POST','/veo/trips',c.veo,{pickup,dropoff,vehicleType:'bike',reloopSubmissionId:sub.id})).body;
  expect(trip).toMatchObject({hasBattery:true,dispatchPriority:1,batteryHeld:null});
  const offer = (await h.call('GET','/veo/driver/offers',driver)).body.offers[0];
  expect((await h.call('POST','/veo/driver/offers/'+offer.offerId+'/accept',driver)).status).toBe(200);
  const step = (action:string)=>h.call('POST','/veo/driver/trips/'+trip.id+'/'+action,driver);
  expect((await step('arrived')).status).toBe(200);
  const tag = 'TAG-0040';
  const receipt = await h.call('POST','/reloop/v1/driver/scans',d,scan(tag,sub.id,pin));
  expect(receipt.body.result).toBe('accepted');
  for (const s of ['start','complete']) expect((await step(s)).status).toBe(200);
  const far = await h.call('POST','/reloop/v1/driver/deposit-sessions',d,{binQr:bin, ...center, lat:center.lat+0.0005});
  expect(far.body.code).toBe('too_far');
  const result = await depositAndWeigh(h,d,{tag},120,bin,pin);
  expect(result.weight.result).toBe('applied');
  await migrate(h.db);
  expect((await h.db.query('SELECT fill_grams FROM reloop.bin WHERE bin_id=$1',[bin])).rows).toEqual([{fill_grams:120}]);
});

it('Cả hai vai trò chọn được BIN-TD01. Bắt buộc đúng QR, kiểm tra GPS và có thể tự mang pin', async () => {
  const c = await h.customerReady();
  const d = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
  const sub = (await h.call('POST','/reloop/v1/submissions',c.reloop,declaration())).body;
  for (const token of [d,c.reloop]) {
    const list = (await h.call('GET','/reloop/v1/bins/demo-locations',token)).body.bins;
    expect(list).toContainEqual(expect.objectContaining({binId:bin,name,...center}));
    const path = token === d ? '/reloop/v1/driver/deposit-sessions' : '/reloop/v1/submissions/'+sub.id+'/self-drop';
    const submit = (extra:object) => h.call('POST',path,token,{clientRequestId:randomUUID(),demoBinId:bin,...center,...extra});
    expect((await submit({})).status).toBe(400);
    expect((await submit({binQr:'BIN-DH01'})).body.code).toBe('wrong_demo_bin');
    expect((await submit({binQr:bin,lat:10.87})).body.code).toBe('too_far');
    expect((await submit({binQr:bin})).status).toBe(201);
  }
});
