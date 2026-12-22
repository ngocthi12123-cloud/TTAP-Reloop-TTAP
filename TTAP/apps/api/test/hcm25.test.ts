import { afterEach, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { declaration, scan, SEED, setup, type Harness } from './helpers.js';
import { depositAndWeigh } from './deposit-helpers.js';
import { NETWORK_BINS } from '../src/reloop/bin-network.js';
import { migrate } from '../src/migrate.js';
import { suggestBins } from '../src/reloop/deposit.js';
import { distanceKm } from '../src/lib/geo.js';

let h: Harness;
beforeEach(async () => {h=await setup();});
afterEach(async () => {await h.close();});
const pin = {lat:10.787271,lng:106.663856};
const pickup={...pin,name:'Bưu điện Hòa Hưng'};
const dropoff=SEED.place.dropoff;
const next=(t:string)=>h.call('POST','/reloop/v1/submissions',t,declaration());
const me=async(t:string)=>(await h.call('GET','/reloop/v1/me',t)).body;

it('25 mã cố định, không nhân đôi khi khởi động. Xếp khoảng cách GPS trước điểm đến cũ, lọc thùng không dùng được',async()=>{
  await migrate(h.db);
  const d=await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
  const active=(await h.db.query("SELECT * FROM reloop.bin WHERE status='active' AND bin_id <> 'BIN-MON'")).rows;
  expect(new Set(active.map(b=>b.bin_id))).toEqual(new Set(NETWORK_BINS));
  expect(new Set(active.map(b=>b.qr_code)).size).toBe(25);
  expect(new Set(active.map(b=>b.lat+','+b.lng)).size).toBe(25);
  const customer=await h.customerReady();
  for(const b of active){
    const av=await h.call('GET','/veo/reloop/availability?lat='+b.lat+'&lng='+b.lng,customer.veo);
    expect(av.body.show,b.bin_id).toBe(true);
    const response=await h.call('GET','/reloop/v1/driver/bins/suggest?lat='+b.lat+'&lng='+b.lng+'&destLat=10.775&destLng=106.702',d);
    const list=response.body.bins;
    expect(response.status).toBe(200);
    expect(list).toHaveLength(5);
    if(!b.hidden&&!b.open_from) expect(list[0]).toMatchObject({binId:b.bin_id,distanceM:0});
    expect(list.some((v:any)=>v.binId==='BIN-BT07'||v.binId==='BIN-MON')).toBe(false);
    for(let j=1;j<list.length;j++) expect(distanceKm(b,list[j-1])).toBeLessThanOrEqual(distanceKm(b,list[j]));
    const url=new URL(list[0].navigation.web);
    expect(url.searchParams.get('origin')).toEqual(b.lat+','+b.lng);
    expect(url.searchParams.get('destination')).toEqual(list[0].lat+','+list[0].lng);
  }
  expect((await h.call('GET','/reloop/v1/driver/bins/suggest?lat=91&lng=0',d)).status).toBe(400);
  const find=async()=> (await h.call('GET','/reloop/v1/driver/bins/suggest?lat='+pin.lat+'&lng='+pin.lng,d)).body.bins;
  const alt=(await find())[1].binId;
  await h.db.query("UPDATE reloop.bin SET open_from='00:00',open_to='00:00' WHERE bin_id='BIN-HC07'");
  expect((await find())[0].binId).toBe(alt);
  await h.db.query("UPDATE reloop.bin SET open_from=null,open_to=null,fill_grams=capacity_grams WHERE bin_id='BIN-HC07'");
  expect((await find())[0].binId).toBe(alt);
  await h.db.query("UPDATE reloop.bin SET hidden=true,fill_grams=0 WHERE bin_id='BIN-HC07'");
  expect((await find())[0].binId).toBe(alt);
});

it('Khách gửi lần hai ngay sau quét, hai chuyến và hai tem riêng, cân ngược thứ tự, không mất điểm',async()=>{
  const c=await h.customerReady();
  const driver=await h.veoLogin(SEED.driverHung.phone);
  const d=await h.reloopLink(driver);
  const take=async(id:string,tag:string)=>{
    await h.call('PATCH','/veo/driver/status',driver,{online:true,...pin});
    const trip=(await h.call('POST','/veo/trips',c.veo,{pickup,dropoff,vehicleType:'bike',reloopSubmissionId:id})).body;
    expect(trip.hasBattery).toBe(true);
    const offer=(await h.call('GET','/veo/driver/offers',driver)).body.offers[0];
    expect((await h.call('POST','/veo/driver/offers/'+offer.offerId+'/accept',driver)).status).toBe(200);
    const step=(action:string)=>h.call('POST','/veo/driver/trips/'+trip.id+'/'+action,driver);
    await step('arrived');
    expect((await me(c.reloop)).openSubmissionId).toBe(id);
    expect((await next(c.reloop)).status).toBe(409);
    expect((await h.call('POST','/reloop/v1/driver/scans',d,scan(tag,id,pin))).body.result).toBe('accepted');
    expect((await me(c.reloop)).openSubmissionId).toBeNull();
    return async()=>{for(const action of ['start','complete'])expect((await step(action)).status).toBe(200);};
  };
  const first=(await next(c.reloop)).body;
  const endOne=await take(first.id,'TAG-0040');
  const submissions=await Promise.all([next(c.reloop),next(c.reloop)]);
  expect(submissions.map(x=>x.status).sort()).toEqual([201,409]);
  const second=submissions.find(x=>x.status===201)!.body;
  expect(second.id).not.toBe(first.id);
  expect((await me(c.reloop)).openSubmissionId).toBe(second.id);
  expect((await h.call('POST','/reloop/v1/submissions/'+first.id+'/cancel',c.reloop)).status).toBe(409);
  await endOne();
  const endTwo=await take(second.id,'TAG-0041');await endTwo();
  const bags=async()=> (await h.call('GET','/reloop/v1/driver/carrying',d)).body.bags;
  expect(await bags()).toHaveLength(2);
  const suggest=async()=> (await h.call('GET','/reloop/v1/driver/bins/suggest?lat='+pin.lat+'&lng='+pin.lng,d)).body.bins;
  await h.db.query("UPDATE reloop.bin SET fill_grams=capacity_grams-200 WHERE bin_id='BIN-HC07'");
  expect((await suggest())[0].binId).not.toBe('BIN-HC07');
  await h.db.query("UPDATE reloop.bin SET fill_grams=0 WHERE bin_id='BIN-HC07'");
  expect((await suggest())[0].binId).toBe('BIN-HC07');
  const initial=(await me(c.reloop)).pointsBalance;
  for (const [i,tag] of ['TAG-0041','TAG-0040'].entries()){
    const result=await depositAndWeigh(h,d,{tag},120,'BIN-HC07',pin);
    expect(result.weight.result).toBe('applied');
    expect(await bags()).toHaveLength(1-i);
    expect((await me(c.reloop)).pointsBalance).toBe(initial+240*(i+1));
  }
  expect((await h.db.query("SELECT fill_grams FROM reloop.bin WHERE bin_id='BIN-HC07'")).rows[0].fill_grams).toBe(240);
});

it('Không chọn thùng thiếu ngăn lithium hoặc đã giữ chỗ cho lượt tự thả khác', async()=>{
  const c=await h.customerReady();
  const driver=await h.veoLogin(SEED.driverHung.phone);
  const d=await h.reloopLink(driver);
  await h.call('PATCH','/veo/driver/status',driver,{online:true,...pin});
  const sub=(await h.call('POST','/reloop/v1/submissions',c.reloop,{...declaration(),items:[{batteryTypeId:'LI_SMALL',quantity:2}]})).body;
  await h.call('POST','/veo/trips',c.veo,{pickup,dropoff,vehicleType:'bike',reloopSubmissionId:sub.id});
  const offer=(await h.call('GET','/veo/driver/offers',driver)).body.offers[0];
  await h.call('POST','/veo/driver/offers/'+offer.offerId+'/accept',driver);
  expect((await h.call('POST','/reloop/v1/driver/scans',d,scan('TAG-0040',sub.id,pin))).body.result).toBe('accepted');
  const id=(await h.db.query('SELECT assigned_driver_id FROM reloop.battery_submission WHERE submission_id=$1',[sub.id])).rows[0].assigned_driver_id;
  const best=async()=> (await suggestBins(h.db,id,pin))[0].binId;
  expect(await best()).toBe('BIN-HC07');
  await h.db.query("DELETE FROM reloop.bin_compartment WHERE bin_id='BIN-HC07' AND bin_group='G2'");
  expect(await best()).not.toBe('BIN-HC07');
  await h.db.query("INSERT INTO reloop.bin_compartment VALUES('BIN-HC07',2,'G2')");
  await h.db.query("UPDATE reloop.bin SET fill_grams=capacity_grams-150 WHERE bin_id='BIN-HC07'");
  const other=await h.customerReady(SEED.customer2.phone);
  const self=(await next(other.reloop)).body;
  const r=await h.call('POST','/reloop/v1/submissions/'+self.id+'/self-drop',other.reloop,{binQr:'BIN-HC07',...pin,clientRequestId:randomUUID()});
  expect(r.status).toBe(201);
  expect(await best()).not.toBe('BIN-HC07');
});
