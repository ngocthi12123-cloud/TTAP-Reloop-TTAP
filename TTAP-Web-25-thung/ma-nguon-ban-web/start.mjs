import pg from 'pg';
import {randomBytes, hkdfSync} from 'node:crypto';
import history from './src/history.cjs';
const env=process.env;
const stop=msg=>{console.error(msg);process.exit(1)};
const valid=(s,n)=>s && s.length>=n && s.length<=128 && s.trim()===s && new Set(s).size>=6;
if(!valid(env.CLASS_CODE,12)||!valid(env.ADMIN_CODE,16)||env.ADMIN_CODE===env.CLASS_CODE)
  stop('Cần CLASS_CODE từ 12 ký tự và ADMIN_CODE từ 16 ký tự. Dùng hai mã khác nhau, mỗi mã có ít nhất 6 ký tự khác nhau, không có khoảng trắng ở hai đầu.');
let url;
try{url=new URL(env.DATABASE_URL)}catch{stop('Thiếu DATABASE_URL hoặc đường dẫn không hợp lệ.')}
const local=['localhost','127.0.0.1'].includes(url.hostname) && !env.RENDER;
if(!['postgres:','postgresql:'].includes(url.protocol)||!url.username||url.pathname.length<2||(!local && (!url.hostname.endsWith('.neon.tech')||!url.password)))stop('Chọn kết nối trực tiếp của một dự án Neon riêng.');
if(url.hostname.includes('-pooler.'))stop('Hãy tắt Connection pooling trong Connect trên Neon và dùng lại DATABASE_URL.');
const channel=url.searchParams.get('channel_binding');
url.search='';
if(!local)url.searchParams.set('sslmode','verify-full');
env.DATABASE_URL=url.href;
Object.assign(env,{NODE_ENV:'demo',DEMO_BIN_LOCATION:'1',MONITOR:'0',VEO_BANK_BIN:'',VEO_BANK_ACCOUNT:'',VEO_BASE_URL:'',RELOOP_BASE_URL:'',MINIAPP_URL:'/pin/',TZ:'Asia/Ho_Chi_Minh'});
const db=new pg.Pool({connectionString:url.href,enableChannelBinding:channel==='require',connectionTimeoutMillis:20000,max:6,idleTimeoutMillis:20000});
db.on('error',()=>console.warn('Đã đóng một kết nối cơ sở dữ liệu.'));
let svc,phase='kết nối đến Neon';
async function init(){
  const c=await db.connect();
  try{
    await c.query('BEGIN');
    await c.query("SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'");
    await c.query('SELECT pg_advisory_xact_lock(321,25021)');
    phase='kiểm tra cơ sở dữ liệu';
    const fresh=!(await c.query("SELECT to_regclass('public.ttap_web_class_v1') AS t")).rows[0].t;
    if(fresh){
      const busy=await c.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname NOT IN ('information_schema','neon','neon_utils','neon_auth') AND c.relkind IN ('r','p','f','v','m','S') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e') UNION ALL SELECT 1 FROM pg_namespace WHERE nspname IN ('veo','reloop','neon_auth') LIMIT 1");
      if(busy.rowCount){phase='cơ sở dữ liệu đã có đối tượng khác. Hãy chọn dự án Neon mới, trống';throw Error();}
      await c.query('CREATE TABLE public.ttap_web_class_v1 (id int primary key check(id=1), installed_at timestamptz default now(), secret bytea not null)');
      await c.query('INSERT INTO public.ttap_web_class_v1(id,secret) VALUES(1,$1)',[randomBytes(32)]);
    }
    const key=(await c.query('SELECT secret FROM public.ttap_web_class_v1 WHERE id=1')).rows[0].secret;
    for(const name of ['VEO_JWT_SECRET','MINIAPP_LINK_SECRET','RELOOP_JWT_SECRET','PARTNER_SECRET','BANK_WEBHOOK_SECRET','DATA_KEY','COOKIE_KEY']){
      const salt=name==='DATA_KEY'?'data':JSON.stringify([env.CLASS_CODE,env.ADMIN_CODE]);
      env[name]=Buffer.from(hkdfSync('sha256',key,salt,name,32)).toString('base64');
    }
    svc=await import('./src/service.mjs');
    const tx={query:(sql,...rest)=>['BEGIN','COMMIT','ROLLBACK'].includes(sql)?Promise.resolve({rows:[]}):c.query(sql,...rest),release(){}};
    if(fresh){
      phase='khởi tạo bảng và dữ liệu gốc';
      // One transaction for migrations, demo history and the install marker.
      await svc.initialize({query:tx.query,connect:async()=>tx});
      phase='tạo 21 ngày dữ liệu';
      await history(async(sql,params)=>(await c.query(sql,params)).rows);
    } else {
      phase='cập nhật cấu trúc dữ liệu TTAP Web';
      await svc.migrate({query:tx.query,connect:async()=>tx});
      console.log('Đã cập nhật TTAP Web. Giữ dữ liệu hiện có.');
    }
    phase='bổ sung bảng tài khoản và ảnh';
    await c.query(`ALTER TABLE veo.users ADD COLUMN IF NOT EXISTS web_version integer NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS veo.web_files(ref text PRIMARY KEY,blob bytea NOT NULL);
      CREATE TABLE IF NOT EXISTS veo.web_challenges(
        phone text NOT NULL,role text NOT NULL,purpose text NOT NULL,digest text,expires_at timestamptz NOT NULL,
        attempts smallint NOT NULL DEFAULT 0,PRIMARY KEY(phone,role,purpose));
      DELETE FROM veo.web_challenges WHERE expires_at<now();`);
    await c.query('COMMIT');
  }catch(err){await c.query('ROLLBACK').catch(()=>{});throw err}finally{c.release()}
}
try{
  await init();
  phase='khởi động dịch vụ web';
  const service=await svc.create(db);
  const {serve}=await import('./src/http.mjs');
  await serve(service,local);
}catch(e){
  console.error('Lỗi khi '+phase+'.',/^[A-Z0-9_]{4,28}$/.test(e.code||'')?e.code:'');
  if(local && env.LOCAL_TRACE==='1')console.error(e);
  await db.end().catch(()=>{});
  process.exit(1);
}
