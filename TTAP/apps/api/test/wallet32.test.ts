import { it, beforeEach, afterEach, expect } from 'vitest';
import { SEED, setup, pickup, dropoff, type Harness } from './helpers.js';
import { openingBalance } from '../src/veo/wallet.js';
import { config } from '../src/config.js';
let h: Harness, driver:string, customer:string;
const root='/veo/driver/wallet';
const wallet=async()=> (await h.call('GET',root,driver)).body;
const send=(url:string,data?:any,who=driver)=>h.call('POST',url,who,data);
const init=async()=>{
  await h.call('PATCH','/veo/driver/status',driver,{online:true,...pickup});
  const t=(await send('/veo/trips',{pickup,dropoff,vehicleType:'bike',paymentMethod:'transfer'},customer)).body;
  const o=(await h.call('GET','/veo/driver/offers',driver)).body.offers[0];
  return {id:t.id,code:t.code,amount:t.total,offer:o.offerId,accept:()=>send('/veo/driver/offers/'+o.offerId+'/accept'),url:'/veo/trips/'+t.id};
};
beforeEach(async()=>{h=await setup();driver=await h.veoLogin(SEED.driverHung.phone);customer=await h.veoLogin(SEED.customer.phone);});
afterEach(async()=>{await h.close();});

it('Ví cũ, phí, ngân hàng và chi tiết không để lộ số tài khoản',async()=>{
  const id=SEED.driverHung.id;
  await h.db.query("UPDATE veo.wallet_entries SET amount=1286500,ref='seed:opening:hung' WHERE user_id=$1",[id]);
  await openingBalance(h.db);
  expect((await wallet()).balance).toBe(1286500);
  await h.db.query("DELETE FROM veo.wallet_entries WHERE user_id=$1",[id]);
  await h.db.query("INSERT INTO veo.wallet_entries(user_id,amount,ref,note) VALUES($1,-6800,'fee:old','Phí cũ')",[id]);
  expect(await wallet()).toMatchObject({available:0,debt:6800,balance:-6800});
  await Promise.all([openingBalance(h.db),openingBalance(h.db)]);
  const w=await wallet();
  expect(w).toMatchObject({available:193200,debt:0,balance:193200,count:2});
  expect(w.entries[0].balanceAfter).toBe(193200);
  const bank=(body:any,t=driver)=>h.call('PATCH',root+'/bank',t,body);
  const b={bank:'BIDV',suffix:'0284'};
  expect((await bank(b,customer)).status).toBe(403);
  expect((await bank({...b,suffix:'123456789'})).status).toBe(400);
  expect((await bank(b)).status).toBe(200);
  expect((await wallet()).bank).toEqual({name:'BIDV',accountMasked:'•••• 0284'});
  expect((await send(root+'/withdraw',{amount:50000,requestId:'request-123'})).status).toBe(200);
  expect((await wallet()).available).toBe(143200);
});
it('Nạp QR có hạn, ràng buộc chủ ví, bấm đôi và gửi lại không cộng trùng',async()=>{
  const path=root+'/topups', b={amount:50000,requestId:'request-456'};
  expect((await send(path,b,customer)).status).toBe(403);
  expect((await send(path,{...b,amount:-1})).status).toBe(400);
  const q=(await send(path,b)).body;
  expect(q.image).toMatch(/^data:image\/png/);
  expect((await send(path,b)).body.id).toBe(q.id);
  expect((await send(path,{...b,amount:60000})).status).toBe(409);
  const confirm=path+'/'+q.id+'/confirm';
  expect((await send(confirm,undefined,await h.veoLogin(SEED.driverMai.phone))).status).toBe(404);
  expect((await wallet()).balance).toBe(200000);
  const r=await Promise.all([send(confirm),send(confirm)]);
  expect(r.map(x=>x.body.duplicate).sort()).toEqual([false,true]);
  expect((await wallet()).balance).toBe(250000);
  const other=(await send(path,{...b,requestId:'request-789'})).body;
  await h.db.query("UPDATE veo.wallet_topups SET expires_at=now()-interval '1 hour'");
  expect((await send(path+'/'+other.id+'/confirm')).status).toBe(409);
  expect((await send(confirm)).body.duplicate).toBe(true);
  expect((await wallet()).balance).toBe(250000);
});
it('Thanh toán trước, hủy trước khi khởi hành, không ghi có tài xế',async()=>{
  const t=await init();
  const pay=()=>send(t.url+'/payment/simulate',undefined,customer);
  expect((await pay()).status).toBe(409);
  expect((await t.accept()).status).toBe(200);
  expect((await pay()).status).toBe(200);
  expect((await h.call('PATCH',t.url+'/payment-method',customer,{method:'cash'})).status).toBe(409);
  expect((await send(t.url+'/cancel',undefined,customer)).body.refundStatus).toBe('reversed');
  expect((await pay()).status).toBe(409);
  expect((await wallet()).balance).toBe(200000);
  expect((await h.call('GET',t.url+'/payment',customer)).body.vietqr).toBeNull();
});
it('Không thể giả lập thanh toán nếu cấu hình ngân hàng thật',async()=>{
  const t=await init();await t.accept();
  const old={...config.bank};
  try {
    Object.assign(config.bank,{bin:'970436',account:'0123456789'});
    expect((await send(root+'/topups',{amount:50000,requestId:'request-123'})).status).toBe(404);
    expect((await send(t.url+'/payment/simulate',undefined,customer)).status).toBe(404);
    const read=async()=>(await h.call('GET',t.url+'/payment',customer)).body;
    expect(await read()).toMatchObject({canSimulate:false,unavailable:false,vietqr:{demo:false}});
    expect((await send(root+'/withdraw',{amount:50000,requestId:'request-777'})).status).toBe(404);
    config.bank.webhookSecret='doi-thanh-chuoi-ngau-nhien-dai';
    expect(await read()).toMatchObject({canSimulate:false,unavailable:true,vietqr:null});
    expect((await send('/veo/payments/bank-webhook',{})).status).toBe(404);
  } finally { Object.assign(config.bank,old); }
});
it('Hai xác nhận đồng thời không cộng sớm, chỉ quyết toán đúng một lần',async()=>{
  const t=await init();expect((await t.accept()).status).toBe(200);
  const pay=()=>send(t.url+'/payment/simulate',undefined,customer);
  const step=(s:string)=>send('/veo/driver/trips/'+t.id+'/'+s);
  expect((await h.call('GET',t.url+'/payment',customer)).body.vietqr.payload).toBeTruthy();
  expect((await Promise.all([pay(),pay()])).map(r=>r.status)).toEqual([200,200]);
  expect((await step('arrived')).status).toBe(200);
  expect((await step('start')).status).toBe(200);
  expect((await send(t.url+'/cancel',undefined,customer)).status).toBe(409);
  expect((await wallet()).balance).toBe(200000);
  const done=await Promise.all([step('complete'),step('complete')]);
  expect(done.map(r=>r.status).sort()).toEqual([200,409]);
  const w=await wallet();
  expect(w.totals).toMatchObject({cash:0,fees:t.amount*0.2,transfers:t.amount*0.8,rewards:0});
  expect(w.entries[0]).toMatchObject({code:t.code,amount:t.amount*0.8,method:'transfer'});
});
it('Không xác nhận sai số tiền, hủy sau đối soát thật chỉ ghi nhận yêu cầu hoàn',async()=>{
  const t=await init();await t.accept();
  const p=(await h.call('GET',t.url+'/payment',customer)).body;
  const {createHmac}=await import('node:crypto');
  const post=async(txnId:string,amount:number)=>{
    const body=JSON.stringify({txnId,amount,memo:p.vietqr.memo});
    const sig=createHmac('sha256',config.bank.webhookSecret).update(body).digest('hex');
    const r=await h.app.inject({method:'POST',url:'/veo/payments/bank-webhook',payload:body,headers:{'content-type':'application/json','x-bank-signature':sig}});
    return r.json();
  };
  expect((await post('wrong-amount',p.amount+1000)).matched).toBe(false);
  const both=await Promise.all([post('unique-ttap',p.amount),post('unique-ttap',p.amount)]);
  expect(both.map(r=>r.duplicate).sort()).toEqual([false,true]);
  expect((await send(t.url+'/cancel',undefined,customer)).body.refundStatus).toBe('pending');
  expect((await post('late-ttap',p.amount)).matched).toBe(false);
  expect((await wallet()).balance).toBe(200000);
});
