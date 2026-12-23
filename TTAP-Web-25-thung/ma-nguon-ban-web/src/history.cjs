const {randomUUID:uid}=require('node:crypto');
const days=[14,16,15,18,19,21,17,15,17,16,19,20,22,18,16,19,18,20,21,23,20];
const pins=[3,4,3,4,5,5,4,4,4,3,5,5,6,4,4,5,4,5,5,6,5];
const sum=a=>a.reduce((t,n)=>t+n,0), pad=(n,k=4)=>String(n).padStart(k,'0');
const NC=sum(days), NP=sum(pins);
const A='11111111-1111-4111-8111-111111111111', B='11111111-1111-4111-8111-222222222222';
const H='22222222-2222-4222-8222-000000000001', M='22222222-2222-4222-8222-000000000002', P='22222222-2222-4222-8222-000000000003';
const money=n=>Number(n).toLocaleString('vi-VN')+' đ';
class InputError extends Error {}
function need(v,msg){ if(!v)throw new InputError(msg); }
const pt=b=>({name:b.name,lat:+b.lat,lng:+b.lng});
function km(a,b){
  const rad=x=>x*Math.PI/180;
  const z=Math.sin(rad(a.lat-b.lat)/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(rad(a.lng-b.lng)/2)**2;
  return Math.round(2*6371*Math.asin(Math.sqrt(z))*13)/10;
}
const price={bike:[12000,4000],car4:[25000,11000],car7:[30000,14000]};
const priceFor=(v,d)=>Math.round((price[v][0]+price[v][1]*d)/1000)*1000;
const plus=(x,minutes)=>new Date(x.getTime()+Math.round(minutes*60000));
const tables=['veo.users','veo.drivers','reloop.customer','reloop.driver','reloop.driver_program','reloop.tag_batch',
  'reloop.trip','reloop.battery_submission','reloop.submission_detail','veo.trips','veo.trip_offers','veo.wallet_entries',
  'reloop.qr_tag','reloop.scan_event','reloop.deposit_session','reloop.bin_command','reloop.weigh_message',
  'reloop.handover_doc','reloop.point_entry','reloop.reward_entry'];
async function flush(query,data){
  for(const t of tables){
    const rows=data[t];
    if(!rows.length)continue;
    const keys=Object.keys(rows[0]);
    for(let start=0;start<rows.length;start+=150){
      const params=[],batch=rows.slice(start,start+150);
      const values=batch.map(o=>'('+keys.map(k=>{
        need(o[k]!==undefined,'Thiếu trường nội bộ '+t+'.'+k);
        return '$'+params.push(o[k]);
      }).join(',')+')').join(',');
      await query('INSERT INTO '+t+' ('+keys.join(',')+') VALUES '+values,params);
    }
  }
}
async function build(query){
  const first=(await query("select (current_date-21)::text as d"))[0].d;
  const start=new Date(first+'T00:00:00+07:00'), before=plus(start,-1440*3+480);
  const live=await query("select 1 from veo.trips where status in ('searching','assigned','arrived','in_progress') limit 1");
  need(!live.length,'Có chuyến đang mở. Hãy hoàn tất chuyến rồi thử lại.');
  const cfg=Object.fromEntries((await query('select key,value from reloop.config')).map(o=>[o.key,o.value]));
  need(!cfg.ledger_frozen && cfg.max_points_per_month>=1600 && cfg.max_submissions_per_month>=4 && cfg.max_batteries_per_submission>=6 && cfg.max_vehicle_grams>=200 && cfg.weigh_match_pct>=5 && cfg.bin_near_full_pct>=50,
    'Chính sách điểm, cân hoặc hạn mức đã thay đổi. Không tự điều chỉnh cấu hình.');
  const cv=(await query('select max(version) as v from reloop.config_version'))[0].v;
  const types=Object.fromEntries((await query("select * from reloop.battery_type where accepted")).map(b=>[b.battery_type_id,b]));
  need(['AA','AAA','BUTTON','LI_SMALL'].every((k,i)=>types[k] && +types[k].unit_weight===[25,10,3,45][i]),'Danh mục pin khác bản 3.2.1.');
  const rules=await query("select d::date::text as day,r.points_per_gram as p,r.reward_per_gram as r from generate_series(current_date-21,current_date-1,'1 day') d left join lateral (select * from reloop.point_rule where d::date between effective_from and effective_to order by effective_from desc limit 1) r on true order by d");
  need(rules.length===21&&rules.every(z=>+z.p===2&&+z.r===10),'Cần quy tắc còn hiệu lực trong cả 21 ngày, 2 Eco/g và 10 đ/g. Chưa sửa dữ liệu.');
  const bins=await query("select b.bin_id,b.name,b.lat,b.lng,b.fill_grams,b.capacity_grams,b.last_cleaned_at,b.hidden,b.status,b.open_from,b.open_to, (select min(slot) from reloop.bin_compartment c where c.bin_id=b.bin_id and c.bin_group='G1') g1, (select min(slot) from reloop.bin_compartment c where c.bin_id=b.bin_id and c.bin_group='G2') g2 from reloop.bin b where b.bin_id<>'BIN-MON' and b.status='active' order by b.bin_id for update of b");
  const locations=bins.map(pt);
  locations.push({name:'Chợ Bến Thành, Quận 1',lat:10.7725,lng:106.698},{name:'Thư viện Khoa học Tổng hợp, Quận 1',lat:10.7748,lng:106.6992},
    {name:'Chợ An Bình, Dĩ An',lat:10.8724735,lng:106.7572494},{name:'Ngã tư Thủ Đức',lat:10.84914,lng:106.77127});
  const areas=await query('select center_lat as lat,center_lng as lng,radius_km from reloop.service_area where active');
  const open=bins.filter(b=>!b.hidden && b.g1 && +b.fill_grams+200 < +b.capacity_grams*cfg.bin_near_full_pct/100 && areas.some(a=>km(pt(b),pt(a))<+a.radius_km*1.27));
  need(open.length>=2,'Cần ít nhất hai thùng còn nhận được pin trong vùng phục vụ.');
  console.log('Mạng lưới có '+bins.length+' thùng, '+open.length+' thùng phù hợp để bổ sung lịch sử cân.');
  const old=await query("select u.id,u.role,d.vehicle_type,r.driver_id as rid,c.customer_id as cid,c.terms_accepted_at,c.status as cs from veo.users u left join veo.drivers d on d.user_id=u.id left join reloop.driver r on r.external_driver_id=u.id::text left join reloop.customer c on c.external_customer_id=u.id::text where u.id=any($1::uuid[])",[[A,B,H,M,P]]);
  const existing=id=>old.find(u=>u.id===id);
  need([A,B].every(k=>existing(k)?.role==='customer') && [H,M,P].every(k=>existing(k)?.vehicle_type==='bike') && existing(H).rid && existing(M).rid,'Thiếu tài khoản mẫu gốc của TTAP 3.2.1 hoặc loại xe đã thay đổi.');
  const users=Object.fromEntries(tables.map(t=>[t,[]])), add=(t,o)=>users[t].push(o);
  let seed=218883;
  function random(n){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return Math.floor(n*(seed/4294967296))}
  const pick=ar=>ar[random(ar.length)];
  const customers=[],drivers=[existing(H),existing(M),existing(P)];
  const names=['An','Minh','Tuấn','Thảo','Bình','Trang','Duy','Nhi','Hiếu','Yến','Linh','Khôi','Trí','Quỳnh','Sơn','Như','Phát','Hân','Quân','Ngân','Lộc','Diễm','Bách','Loan','Tâm','Ngọc','Long','Khoa','Chi','Bảo','Nam','Uyên','Trung','Thư','Thiên','Xuân','Đạt','Trinh','Hoàng','Vy','Tú','Vân'];
  const family=['Nguyễn','Trần','Lê','Võ','Phạm','Lý','Hoàng','Bùi','Đặng','Đỗ','Huỳnh','Phan'];
  for(let i=0;i<42;i++){
    const id=uid(),name=family[(i*7)%12]+' '+names[i],isCust=i<36;
    add('veo.users',{id,phone:'00021'+pad(i+1,5),name,role:isCust?'customer':'driver',created_at:plus(before,i-1440)});
    if(isCust){
      const cid=uid();
      add('reloop.customer',{customer_id:cid,external_customer_id:id,customer_name:name,status:'active',terms_accepted_at:plus(before,i),terms_version:cfg.terms_version,created_at:plus(before,i)});
      customers.push({id,cid});
    }else{
      const j=i-36, vehicle_type=['bike','bike','car4','car4','car4','car7'][j];
      const home=locations[j%locations.length];
      add('veo.drivers',{user_id:id,vehicle_type,vehicle_name:['Honda Vision','Yamaha Janus','VinFast VF 5','VinFast VF e34','VinFast VF 5','VinFast VF 9'][j],plate:'TTAP-21-'+pad(j+1,2),rating:(47+j%4)/10,online:false,lat:home.lat,lng:home.lng,updated_at:before,status:'active'});
      const driver={id,vehicle_type};drivers.push(driver);
      if(j<2){
        const driver_id=driver.rid=uid();
        add('reloop.driver',{driver_id,external_driver_id:id,driver_name:name,status:'active'});
        add('reloop.driver_program',{driver_id,vehicle_type,areas:(await query('select area_id from reloop.service_area where active order by area_id')).map(a=>a.area_id),status:'active',quiz_score:10,quiz_total:10,quiz_answers:[1,1,0,1,0,2,1,0,2,2],quiz_submitted_at:before,quiz_passed_at:plus(before,20),cert_expires_at:plus(before,365*1440),accepting_pins:false,reviewed_at:plus(before,20),updated_at:before});
      }
    }
  }
  const term=existing(A);
  let useA=false;
  if(term.cid && term.cs==='active' && term.terms_accepted_at){
    const check=(await query("select count(*)::int n,coalesce((select sum(greatest(delta,0)) from reloop.point_entry where customer_id=$1 and created_at>=current_date-31),0)::int p from reloop.battery_submission where customer_id=$1 and created_at>=current_date-31 and status not in ('cancelled','draft','held','rejected')",[term.cid]))[0];
    useA=check.n<=1 && check.p+256<=cfg.max_points_per_month-500;
  }
  const busy=new Map();
  function block(id,from,to){if(!busy.has(id))busy.set(id,[]);busy.get(id).push([+from,+to])}
  function free(x,t){return !(busy.get(x.id)||[]).some(([a,b])=>+t<b && +t+65*60000>a)}
  for(const t of await query("select customer_id,driver_id,created_at,updated_at from veo.trips where updated_at>=$1 and status='completed'",[start])){
    for(const id of [t.customer_id,t.driver_id])block(id,plus(t.created_at,-3),plus(t.updated_at,5));
  }
  let tripNo=0,pinNo=0;
  const batches=new Map(),delta=new Map();
  const bundles=[{AA:4},{AAA:6},{AA:2,AAA:3},{BUTTON:4},{AA:3,BUTTON:2},{AA:6},{AAA:4,BUTTON:2},{AA:2},{AA:1,AAA:2},{LI_SMALL:2},{LI_SMALL:1}];
  const bagPoints=(await query('select * from reloop.issue_point where active order by point_id'));
  need(bagPoints.length,'Thiếu điểm cấp túi.');
  for(let d=0;d<21;d++){
    const size=days[d],day0=plus(start,1440*d);
    const reserved=new Set(Array.from({length:pins[d]},(_,j)=>customers[((pinNo+j)*13+3)%36].id));
    const slots=new Set(Array.from({length:pins[d]},(_,i)=>Math.floor((i+0.5)*size/pins[d])));
    const plain=Array.from({length:size},(_,i)=>i).filter(i=>!slots.has(i));
    const failures=new Set([plain[(d*3+1)%plain.length]]);
    if(d%4===1)failures.add(plain[(d*3+4)%plain.length]);
    for(let i=0;i<size;i++){
      const n=++tripNo,code='V-21D'+pad(n),id=uid();
      const t=plus(day0,383+Math.round(i*853/(size-1))+random(8));
      const withPin=slots.has(i), failed=failures.has(i);
      const special=d===20 && i===[...slots][2];
      const options=open.filter(b=>+b.fill_grams+(delta.get(b.bin_id)||0)+160 < +b.capacity_grams*cfg.bin_near_full_pct/100 &&
        (!b.open_from || +b.open_from.slice(0,2)*60+ +b.open_from.slice(3,5)<=385+Math.round(i*853/(size-1))) &&
        (!b.open_to || +b.open_to.slice(0,2)*60+ +b.open_to.slice(3,5)>450+Math.round(i*853/(size-1))));
      need(!withPin||options.length,'Không đủ chỗ mà vẫn giữ các thùng dưới ngưỡng thu gom.');
      const bin=withPin?((special&&options.find(b=>b.bin_id==='BIN-TD01'))||options[(pinNo*7+d*3+random(5))%options.length]):null;
      const hl=special&&bin.bin_id==='BIN-TD01';
      let pickup,dropoff;
      if(hl){pickup={name:'Khu căn hộ Him Lam Phú Đông',lat:10.86715,lng:106.755};dropoff=locations.at(-2)}
      else if(withPin){
        const local=locations.filter(a=>km(pt(bin),a)>=0.8 && km(pt(bin),a)<=6.5 && areas.some(x=>km(a,pt(x))<=x.radius_km*1.26));
        dropoff=pt(bin);
        if(local.length)pickup=pick(local);
        else {pickup=pt(bin);dropoff=locations.filter(a=>km(pickup,a)>0.8).sort((a,b)=>km(pickup,a)-km(pickup,b))[0]}
      }else{
        pickup=pick(locations);
        const near=locations.filter(o=>km(pickup,o)>=1 && km(pickup,o)<=11);
        dropoff=near.length?pick(near):locations.filter(a=>km(pickup,a)>0.8).sort((a,b)=>km(pickup,a)-km(pickup,b))[0];
      }
      const distance_km=km(pickup,dropoff), vehicle=withPin?'bike':pick(['bike','bike','bike','bike','car4','car4','car7'].filter(v=>drivers.some(x=>x.vehicle_type===v&&free(x,t))));
      const fare=priceFor(vehicle,distance_km);
      const method=(!failed && (special||random(100)<43))?'transfer':'cash';
      const paid_at=method==='transfer'?plus(t,2):null;
      const finished=plus(t,failed?2:9+Math.round(distance_km*3)+random(3));
      const cust=withPin?(special&&useA&&free(term,t)?term:customers[(pinNo*13+3)%36]):
        ((n%12===1 && free(term,t))?term:(n%14===3 && free(existing(B),t))?existing(B):pick(customers.filter(o=>!reserved.has(o.id)&&free(o,t))));
      const pool=drivers.filter(o=>o.vehicle_type===vehicle&&(!withPin||o.rid)&&free(o,t));
      const driver=failed?null:((special&&pool.find(o=>o.id===H))||pick(pool));
      need(failed||driver,'Không xếp được lịch xe. Toàn bộ lượt mới sẽ được hủy.');
      need(cust&&free(cust,t),'Không xếp được lịch khách. Toàn bộ lượt mới sẽ được hủy.');
      block(cust.id,t,finished);
      const sid=withPin?uid():null;
      add('veo.trips',{id,code,customer_id:cust.id,driver_id:driver?.id||null,vehicle_type:vehicle,pickup,dropoff,distance_km,fare,status:failed?(d%3===0?'no_driver':'cancelled'):'completed',reloop_submission_id:sid,created_at:t,updated_at:finished,payment_method:method,paid_at,payment_ref:paid_at?'SIM-21D-'+pad(n):null,payment_simulated:!!paid_at,legacy_payment:false});
      if(failed)continue;
      block(driver.id,t,plus(finished,withPin?12:3));
      add('veo.trip_offers',{trip_id:id,driver_id:driver.id,status:'accepted',created_at:plus(t,0.5)});
      const cash=method==='cash';
      add('veo.wallet_entries',{user_id:driver.id,amount:Math.round(fare*0.8)-(cash?fare:0),note:cash?'Phí nền tảng chuyến '+code+' (tiền mặt)':'Thu nhập chuyến '+code+' (chuyển khoản)',ref:(cash?'fee:':'trip:')+id,created_at:finished});
      if(!withPin)continue;

      const num=pad(++pinNo), driver_id=driver.rid,customer_id=cust.cid,trip_id=uid(),bin_id=bin.bin_id;
      const subCode='RL-21D-'+num, qr_code='TAG-21D-'+num,qr_tag_id=uid(),session_id=uid(),command='CMD-21D-'+num;
      const items=special?{AA:5,BUTTON:1}:pick(bin.g2?bundles:bundles.slice(0,-2));
      const estimated_grams=sum(Object.entries(items).map(([k,q])=>q*types[k].unit_weight));
      const grams=estimated_grams+((special||estimated_grams<25)?0:random(3)-1);
      const dev=Math.round(Math.abs(grams-estimated_grams)/estimated_grams*10000)/100;
      const points=grams*2,reward=grams*10;
      const at=plus(t,5),opened=plus(finished,hl?6:3),sent=plus(opened,0.4),ack=plus(sent,0.05),weigh=plus(sent,0.25);
      const slot=items.LI_SMALL?bin.g2:bin.g1;
      const week=Math.floor(d/7),key=week+':'+driver_id;
      if(!batches.has(key)){
        const issued_at=plus(start,week*7*1440-510),batch_id=uid();
        const location=bagPoints.slice().sort((a,b)=>km(pt(bin),pt(a))-km(pt(bin),pt(b)))[0];
        add('reloop.tag_batch',{batch_id,code:'L-21D-'+num,driver_id,issue_point:location.name,issued_at});
        batches.set(key,{batch_id,issued_at});
      }
      const batch=batches.get(key);
      add('reloop.trip',{trip_id,external_trip_id:code,customer_id,driver_id,trip_status:'assigned'});
      add('reloop.battery_submission',{submission_id:sid,code:subCode,customer_id,trip_id,created_at:plus(t,-2),status:'completed',safety_confirmed:true,safety_confirmed_at:plus(t,-2),estimated_grams,estimated_points:estimated_grams*2,assigned_driver_id:driver_id,version:5,updated_at:weigh,measured_grams:grams,reconcile_result:'match',deviation_pct:dev,bin_id,deposited_at:ack,closed_at:weigh,config_version:cv,declaration_checked_at:at,flagged:false,self_drop:false});
      for(const [battery_type_id,quantity] of Object.entries(items))add('reloop.submission_detail',{submission_id:sid,battery_type_id,quantity});
      add('reloop.qr_tag',{qr_tag_id,submission_id:sid,driver_id,qr_code,status:'used',received_at:batch.issued_at,batch_id:batch.batch_id,activated_at:plus(batch.issued_at,10)});
      add('reloop.scan_event',{client_scan_id:'SCAN-21D-'+num,driver_id,qr_code,submission_id:sid,scanned_at:at,received_at:at,lat:pickup.lat,lng:pickup.lng,offline:false,result:'accepted',manual:false});
      add('reloop.deposit_session',{session_id,driver_id,bin_id,opened_at:opened,distance_m:0,lat:bin.lat,lng:bin.lng,status:'closed',closed_at:weigh});
      add('reloop.bin_command',{code:command,client_request_id:'REQ-21D-'+num,session_id,bin_id,slot,submission_id:sid,qr_tag_id,status:'weighed',sent_at:sent,delivered_at:plus(sent,0.02),acked_at:ack,weighed_at:weigh});
      add('reloop.weigh_message',{message_id:'MSG-21D-'+num,bin_id,command_code:command,qr_code,grams,measured_at:weigh,received_at:weigh,result:'applied'});
      add('reloop.handover_doc',{code:'CT-21D-'+num,submission_id:sid,created_at:weigh,payload:{submissionCode:subCode,items:Object.entries(items).map(([k,q])=>({type:types[k].type_name,quantity:q})),estimatedGrams:estimated_grams,customerToDriver:{at,qrCode:qr_code,offlineScan:false},driverToBin:{at:weigh,binId:bin_id,binName:bin.name,slot,command},measuredGrams:grams,reconcile:'match',deviationPct:dev}});
      add('reloop.point_entry',{customer_id,delta:points,kind:'earn',ref_key:'earn:'+sid,submission_id:sid,created_at:weigh});
      add('reloop.reward_entry',{driver_id,amount:reward,kind:'reward',ref_key:'reward:'+sid,submission_id:sid,created_at:weigh});
      if(!bin.last_cleaned_at||weigh>bin.last_cleaned_at)delta.set(bin_id,(delta.get(bin_id)||0)+grams);
      if(special)console.log('Chuyến '+code+' • '+subCode+' • '+bin_id+' • 5 AA + 1 pin nút áo • '+grams+' g.');
    }
  }
  await flush(query,users);
  for(const [id,g] of delta){
    const result=await query('update reloop.bin set fill_grams=fill_grams+$1,updated_at=now() where bin_id=$2 and not hidden and (fill_grams+$1)*100 < capacity_grams*$3 returning bin_id',[g,id,cfg.bin_near_full_pct]);
    need(result.length===1,'Thùng '+id+' đã thay đổi, chưa ghi dữ liệu mới.');
  }
  console.log('Khối lượng cộng vào thùng sau lần thu gom gần nhất là '+sum([...delta.values()])+' g.');
}
const details="select t.code,t.created_at::date::text as day,t.status,t.fare,t.vehicle_type,t.payment_method,t.distance_km,t.pickup->>'name' as pickup,t.dropoff->>'name' as dropoff, t.paid_at, t.created_at,t.updated_at,w.amount as wallet,b.code as sub,b.measured_grams as grams,b.bin_id,p.delta as points,r.amount as reward,doc.code as doc from veo.trips t left join veo.wallet_entries w on w.ref=(case when t.payment_method='cash' then 'fee:' else 'trip:' end)||t.id::text and w.user_id=t.driver_id left join reloop.battery_submission b on b.submission_id=t.reloop_submission_id left join reloop.point_entry p on p.ref_key='earn:'||b.submission_id::text left join reloop.reward_entry r on r.ref_key='reward:'||b.submission_id::text left join reloop.handover_doc doc on doc.submission_id=b.submission_id where t.code like 'V-21D%' order by t.code";
async function verify(query){
  const rows=await query(details);
  const nd=new Set(rows.map(r=>r.day)).size,ok=rows.filter(r=>r.status==='completed'),withPin=rows.filter(r=>r.sub);
  need(rows.length===NC&&nd===21&&withPin.length===NP&&ok.length===NC-26&&rows.every((x,i)=>x.code==='V-21D'+pad(i+1)),'Bộ 21 ngày thiếu bản ghi hoặc đã thay đổi. Dừng để không tạo trùng.');
  need(rows.every(t=>t.fare===priceFor(t.vehicle_type,Number(t.distance_km))&&
    (t.status!=='completed'?t.wallet===null&&!t.paid_at: t.payment_method==='cash'?t.wallet===-t.fare/5:t.wallet===t.fare*4/5&&t.paid_at>t.created_at&&t.paid_at<t.updated_at)), 'Đối chiếu cước hoặc ví không khớp.');
  need(withPin.every(t=>t.doc&&t.points===t.grams*2&&t.reward===t.grams*10&&t.status==='completed'),'Đối chiếu điểm, chứng từ, thưởng không khớp.');
  const chain=(await query("select count(distinct b.submission_id)::int n from reloop.battery_submission b join reloop.trip rt on rt.trip_id=b.trip_id join veo.trips t on t.code=rt.external_trip_id and t.reloop_submission_id=b.submission_id join reloop.customer u on u.customer_id=b.customer_id and u.external_customer_id=t.customer_id::text join reloop.driver dr on dr.driver_id=b.assigned_driver_id and dr.external_driver_id=t.driver_id::text join reloop.qr_tag q on q.submission_id=b.submission_id and q.status='used' join reloop.scan_event s on s.submission_id=b.submission_id and s.qr_code=q.qr_code and s.result='accepted' join reloop.bin_command c on c.qr_tag_id=q.qr_tag_id and c.status='weighed' and c.bin_id=b.bin_id join reloop.deposit_session z on z.session_id=c.session_id and z.status='closed' join reloop.weigh_message m on m.command_code=c.code and m.grams=b.measured_grams and m.result='applied' where t.code like 'V-21D%' and b.status='completed' and s.scanned_at<t.updated_at and t.updated_at<z.opened_at and z.opened_at<b.closed_at and b.estimated_grams=(select sum(i.quantity*y.unit_weight) from reloop.submission_detail i join reloop.battery_type y using(battery_type_id) where i.submission_id=b.submission_id)"))[0];
  need(chain.n===NP,'Thiếu liên kết giao nhận, quét hoặc cân.');
  console.log('Đã đối chiếu '+nd+' ngày từ '+rows[0].day+' đến '+rows.at(-1).day+' theo giờ Việt Nam.');
  console.log(NC+' yêu cầu • '+ok.length+' hoàn tất • '+rows.filter(t=>t.status==='cancelled').length+' đã hủy • '+rows.filter(t=>t.status==='no_driver').length+' không có xe.');
  console.log('Tổng cước hoàn tất '+money(sum(ok.map(t=>t.fare)))+' • '+ok.filter(t=>t.payment_method==='transfer').length+' chuyến trả trước.');
  console.log(NP+' lượt gửi • '+sum(withPin.map(t=>t.grams))+' g • '+sum(withPin.map(t=>t.points))+' Eco • thưởng '+money(sum(withPin.map(t=>t.reward)))+'.');
}
module.exports=async function(query){await build(query);await verify(query);};
