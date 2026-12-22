import { afterEach, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { declaration, dropoff, pickup, SEED, setup, type Harness } from './helpers.js';
import { BT03 } from './deposit-helpers.js';
import { initialize } from '../src/seed.js';
import { DISPATCH } from '../src/veo/dispatch.js';
import { config } from '../src/config.js';

let h: Harness, client: string, driver: string;
const demo = config.demoBinLocation;
beforeEach(async () => {
  h = await setup();
  client = await h.veoLogin(SEED.customer.phone);
  driver = await h.veoLogin(SEED.driverHung.phone);
  config.demoBinLocation = true;
});
afterEach(async () => { config.demoBinLocation = demo; await h.close(); });

const online = (token = driver) => h.call('PATCH','/veo/driver/status',token,{online:true,lat:pickup.lat,lng:pickup.lng});
const book = (opts = {}, user = client) => h.call('POST','/veo/trips',user,{pickup,dropoff,vehicleType:'bike',...opts});
const offers = async () => (await h.call('GET','/veo/driver/offers',driver)).body.offers as {offerId:string}[];
const accept = (id:string) => h.call('POST',`/veo/driver/offers/${id}/accept`,driver);
const balance = async () => (await h.call('GET','/veo/driver/wallet',driver)).body.balance;
const codes = async () => (await h.call('GET','/veo/promos',client)).body.promos.map((v:{code:string})=>v.code);
async function addPromo() {
  await h.db.query(`INSERT INTO veo.promo_codes (code,user_id,title,discount_vnd,source,request_id,valid_to)
    VALUES ('DEMO10',$1,'Giảm 10.000đ',10000,'reloop','demo-test',current_date+30)`,[SEED.customer.id]);
}

it('Chỉ giữ mã lúc tìm xe, trả mã khi hủy hoặc không có xe, kể cả bấm đặt hai lần', async () => {
  await addPromo();
  const b = {promoCode:'DEMO10'};
  expect((await book(b)).body.status).toBe('no_driver');
  expect(await codes()).toContain('DEMO10');
  await online();
  const tries = await Promise.all([book(b),book(b)]);
  expect(tries.map(r=>r.status).sort()).toEqual([201,409]);
  expect(await codes()).not.toContain('DEMO10');
  const t = tries.find(r=>r.status===201)!.body;
  expect((await h.call('POST',`/veo/trips/${t.id}/cancel`,client)).status).toBe(200);
  expect(await codes()).toContain('DEMO10');
  await book(b);
  await h.db.query("UPDATE veo.trip_offers SET created_at=now()-interval '1 hour'");
  await offers();
  expect(await codes()).toContain('DEMO10');
});

it.each(['cash','transfer','switch'])('Chuyến dùng voucher quyết toán đúng một lần (%s)', async (mode) => {
  await online(); await addPromo();
  const before = await balance();
  const trip = (await book({promoCode:'DEMO10',paymentMethod:mode==='cash'?'cash':'transfer'})).body;
  expect((await accept((await offers())[0].offerId)).status).toBe(200);
  const step=(name:string)=>h.call('POST',`/veo/driver/trips/${trip.id}/${name}`,driver);
  expect((await step('arrived')).status).toBe(200);
  if (mode!=='cash') expect((await step('start')).body.code).toBe('payment_required');
  for (let i=0;i<2;i++) {
    if (mode==='transfer') expect((await h.call('POST',`/veo/trips/${trip.id}/payment/simulate`,client)).status).toBe(200);
    if (mode==='switch') expect((await h.call('PATCH',`/veo/trips/${trip.id}/payment-method`,client,{method:'cash'})).status).toBe(200);
  }
  expect(await balance()).toBe(before);
  expect((await step('start')).status).toBe(200);
  expect(await balance()).toBe(before);
  expect((await step('complete')).status).toBe(200);
  expect((await step('complete')).status).toBe(409);
  expect(await codes()).not.toContain('DEMO10');
  expect((await balance())-before+(mode==='transfer'?0:trip.total)).toBe(Math.round(trip.fare*0.8));
  expect((await h.db.query("SELECT used_at FROM veo.promo_codes WHERE code='DEMO10'")).rows[0].used_at).toBeTruthy();
});

it('Hai lời mời nhận đồng thời chỉ tạo một chuyến và chuyển đơn kia cho tài xế khác',async()=>{
  await online();
  await book(); await book({},await h.veoLogin(SEED.customer2.phone));
  const list=await offers();
  expect(list).toHaveLength(2);
  const mai=await h.veoLogin(SEED.driverMai.phone);
  await online(mai);
  const results=await Promise.all(list.map(o=>accept(o.offerId)));
  expect(results.map(x=>x.status).sort()).toEqual([200,409]);
  expect((await h.call('GET','/veo/driver/offers',mai)).body.offers).toHaveLength(1);
  expect((await h.db.query("SELECT 1 FROM veo.trips WHERE driver_id=$1 AND status='assigned'",[SEED.driverHung.id])).rowCount).toBe(1);
});

it('Đặt xe bảy chỗ không mời xe bốn chỗ và kiểm tra lại loại xe khi nhận',async()=>{
  const setCar = (type:string)=>h.db.query('UPDATE veo.drivers SET vehicle_type=$1 WHERE user_id=$2',[type,SEED.driverHung.id]);
  await online(); await setCar('car4');
  expect((await book({vehicleType:'car7'})).body.status).toBe('no_driver');
  expect(await offers()).toHaveLength(0);
  await setCar('car7');await book({vehicleType:'car7'});
  const o=(await offers())[0];
  await setCar('car4');
  expect((await accept(o.offerId)).status).toBe(409);
  await setCar('car7');await book({vehicleType:'car7'});
  expect((await accept((await offers())[0].offerId)).status).toBe(200);
});

it('Rút lặp cùng mã trả đúng số dư và không trừ hai lần, kể cả khi không đủ rút lần hai',async()=>{
  const before=await balance();
  const url='/veo/driver/wallet/withdraw';
  const body={amount:150000,requestId:randomUUID()};
  const calls=await Promise.all([h.call('POST',url,driver,body),h.call('POST',url,driver,body)]);
  for(const r of calls) expect(r.body.balance).toBe(before-body.amount);
  expect(await balance()).toBe(before-body.amount);
  expect((await h.call('POST',url,driver,{...body,amount:50000})).status).toBe(409);
});

it('Vị trí demo bắt buộc quét đúng thùng ở cả hai vai trò, vẫn kiểm tra khoảng cách',async()=>{
  const c=await h.customerReady();
  const d=await h.reloopLink(driver);
  const sub=(await h.call('POST','/reloop/v1/submissions',c.reloop,declaration())).body;
  const url='/reloop/v1/bins/demo-locations';
  for(const token of [c.reloop,d]){
    const locations=(await h.call('GET',url,token)).body.bins;
    expect(locations.some((b:any)=>b.binId==='BIN-BT03')).toBe(true);
    expect(locations.some((b:any)=>b.binId==='BIN-BT07'||b.binId==='BIN-MON')).toBe(false);
    const post=(opts:object)=>h.call('POST',token===d?'/reloop/v1/driver/deposit-sessions':`/reloop/v1/submissions/${sub.id}/self-drop`,token,{clientRequestId:randomUUID(),demoBinId:'BIN-BT03',...BT03,...opts});
    expect((await post({})).status).toBe(400);
    expect((await post({binQr:'BIN-DH01'})).body.code).toBe('wrong_demo_bin');
    expect((await post({binQr:'BIN-BT03',...pickup})).body.code).toBe('too_far');
    config.demoBinLocation=false;
    expect((await h.call('GET',url,token)).body.bins).toEqual([]);
    expect((await post({binQr:'BIN-BT03'})).status).toBe(403);
    config.demoBinLocation=true;
    const production = config.isProduction;
    try {
      config.isProduction = true;
      expect((await h.call('GET',url,token)).body.bins).toEqual([]);
      expect((await post({binQr:'BIN-BT03'})).status).toBe(403);
    } finally { config.isProduction = production; }
    expect((await post({binQr:'BIN-BT03'})).status).toBe(201);
  }
});

it('Khởi tạo lại không xóa dữ liệu hiện có',async()=>{
  await addPromo();
  expect(await initialize(h.db)).toBe(false);
  expect(await codes()).toContain('DEMO10');
});

it('Giữ nguyên hạn khi tải lại, không gửi lời mời đã quá hạn', async () => {
  await online();
  const t = (await book()).body;
  const get = async () => (await h.call('GET', '/veo/driver/offers', driver)).body;
  const r = await get();
  const item = r.offers[0];
  expect(item.trip.id).toBe(t.id);
  expect(r.ttlMs).toBe(DISPATCH.offerTtlSec * 1000);
  expect(item.expiresAtMs - r.serverNowMs).toBeGreaterThan(0);
  expect(item.expiresAtMs - r.serverNowMs).toBeLessThanOrEqual(r.ttlMs);
  expect((await get()).offers[0].expiresAtMs).toBe(item.expiresAtMs);
  await h.db.query("UPDATE veo.trip_offers SET created_at=now()-interval '1 hour' WHERE id=$1", [item.offerId]);
  expect((await get()).offers).toHaveLength(0);
  expect((await accept(item.offerId)).status).toBe(409);
});

it('Mất phản hồi khi nhận hoặc bấm hai lần vẫn tìm lại được đúng một chuyến', async () => {
  await online();
  const t = (await book()).body;
  const id = (await offers())[0].offerId;
  const result = await Promise.all([accept(id), accept(id)]);
  expect(result.map(r => r.status).sort()).toEqual([200, 409]);
  const current = (await h.call('GET', '/veo/driver/trips/current', driver)).body.trip;
  expect(current).toMatchObject({ id: t.id, status: 'assigned' });
  expect((await h.call('GET', '/veo/trips/current', client)).body.trip.id).toBe(t.id);
  expect(await offers()).toHaveLength(0);
});

it('Khách hủy trước khi tài xế xác nhận thì không còn đơn và không thể nhận lại', async () => {
  await online();
  const t = (await book()).body;
  const id = (await offers())[0].offerId;
  expect((await h.call('POST', `/veo/trips/${t.id}/cancel`, client)).status).toBe(200);
  expect(await offers()).toHaveLength(0);
  expect((await accept(id)).status).toBe(409);
  expect((await h.call('GET', '/veo/driver/trips/current', driver)).body.trip).toBeNull();
});
