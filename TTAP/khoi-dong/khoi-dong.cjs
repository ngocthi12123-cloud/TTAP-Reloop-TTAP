'use strict';
// TTAP 3.2.1 chỉ mở bản nằm cạnh bộ khởi động. Không cài gói, không sửa .env hay chạy setup/seed.
const fs = require('node:fs');
const { join, dirname } = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { spawn, spawnSync, exec } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const readline = require('node:readline');
const { setTimeout: sleep } = require('node:timers/promises');
const WIN = process.platform === 'win32';
const LOOP = '127.0.0.1', PORT = 46920, PAGE = 'http://'+LOOP+':'+PORT+'/';
const local = p => 'http://'+LOOP+':'+p;
const roles = [['customer',8081,'Khách hàng'],['driver',8082,'Tài xế']];
const webs = [['miniapp',5173,'ReLoop Battery'],['admin',5174,'ReLoop · Quản trị'],['veo-admin',5175,'TTAP · Quản trị vận hành']];
const VERSION='3.2.1', APP='ttap-start-321';
const instance=createHash('sha256').update(fs.realpathSync(dirname(__dirname))).digest('hex').slice(0,20);
const state = {app:APP, version:VERSION, instance, phase:'starting', text:'Đang kiểm tra cấu hình', steps:0, customer:null, driver:null, web:false, bin:''};
let root, qrCode, server, closing = false, terminal, watching, running = new Set(), cloud;
const read = f=>fs.readFileSync(f,'utf8');
const exists = fs.existsSync;
function project() {
  const dir=dirname(__dirname);
  try {
    const pkg=JSON.parse(read(join(dir,'package.json')));
    if (pkg.name==='reloop-veo' && pkg.version===VERSION && roles.every(([role])=>{
      const app=JSON.parse(read(join(dir,'apps',role,'app.json'))).expo;
      return app.version===VERSION && app.name===(role==='customer'?'TTAP':'TTAP Driver');
    }) && exists(join(dir,'apps/api/migrations/015_driver_wallet.sql'))) return dir;
  } catch {}
  throw Error('Thiếu tệp của TTAP '+VERSION+'. Giải nén trọn bộ vào thư mục riêng, giữ nguyên cấu trúc.');
}
function preflight() {
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(major<22 || (major===22 && minor<12)) throw Error('Cần dùng Node.js 22.12+ hoặc 24 LTS.');
  root=project();
  console.log('Dự án đang dùng  '+root);
  if(!exists(join(root,'.env'))) throw Error('Chạy CAI-MOI.cmd một lần trước khi mở TTAP.');
  if(process.env.DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.NODE_ENV==='production')
    throw Error('Đang có cấu hình CSDL hoặc môi trường sản xuất bên ngoài TTAP. Đã dừng để tránh dùng sai dữ liệu.');
  if(exists(join(root,'apps/api/.env')) || exists(join(root,'apps/.env')))
    throw Error('Có tệp .env thứ hai trong apps hoặc apps/api. Đã dừng để tránh dùng sai dữ liệu.');
  for(const [role] of roles) if(!exists(join(root,'apps',role,'node_modules/expo/bin/cli'))) throw Error('Thiếu thư viện Expo của '+role+'. Hãy dùng đúng thư mục dự án đã cài đặt.');
  try {
    qrCode=createRequire(join(root,'apps/customer/package.json'))('qrcode');
    for(const [app] of webs) vitePath(app);
    const apiRequire=createRequire(join(root,'apps/api/package.json'));
    for (const id of ['tsx','pg','qrcode']) apiRequire.resolve(id);
  } catch { throw Error('Dự án thiếu thư viện. Kiểm tra các bước cài đặt TTAP trong DOC-TRUOC.txt.'); }
  const candidates=[process.env.CLOUDFLARED, 'cloudflared',
    ...[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean).map(p=>join(p,'cloudflared','cloudflared.exe'))];
  cloud=candidates.filter(Boolean).find(p=>spawnSync(p,['--version'],{windowsHide:true,stdio:'ignore',timeout:6000}).status===0);
  if(!cloud) throw Error('Không tìm thấy cloudflared. Kiểm tra lệnh cloudflared --version trong PowerShell.');
}
function vitePath(name) {
  const pkg = createRequire(join(root,'apps',name,'package.json')).resolve('vite/package.json');
  return join(dirname(pkg),'bin','vite.js');
}
function progress(n,txt) {
  state.steps=n; state.text=txt;
  console.log('['+n+'/5] '+txt);
}
function openPage() {
  console.log('Trang mã QR     '+PAGE);
  if (WIN) exec('start "" '+PAGE, {windowsHide:true},err=>{if(err) console.log('Hãy mở '+PAGE+' trong trình duyệt.');});
}
async function get(url,ms=4000) {
  try {
    const r=await fetch(url,{signal:AbortSignal.timeout(ms),redirect:'error',credentials:'omit',cache:'no-store'});
    if(r.status===200) return await r.text();
    await r.body?.cancel();
  } catch {}
  return '';
}
async function json(url,ms) {try{return JSON.parse(await get(url,ms));}catch{return null;}}
async function healthy(url) {const j=await json(url+'/health',5500); return j?.ok===true && j.service==='veo+reloop';}
async function until(test,ms,message,delay=1200) {
  const deadline=Date.now()+ms;
  while(!closing && Date.now()<deadline) {
    const result=await test();
    if(result)return result;
    await sleep(delay);
  }
  throw Error(message);
}
function dashboard() {
  const html=read(join(__dirname,'bang-dieu-khien.html'));
  server=http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'");
    if(req.headers.host!==LOOP+':'+PORT || req.method!=='GET') {res.writeHead(403);res.end();return;}
    if(req.url==='/') {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);}
    else if(req.url==='/trang-thai') {res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(state));}
    else {res.writeHead(404);res.end();}
  });
  return new Promise((ok,no)=>{
    server.once('error',()=>no(Error('Cổng '+PORT+' đang bận. Kiểm tra xem đã mở TTAP chưa.')));
    server.listen(PORT,LOOP,ok);
  });
}
async function ensureFree(port) {
  return new Promise((ok,no)=>{
    const s=net.createServer();
    s.once('error',()=>no(Error('Cổng '+port+' đang bận. Dừng đúng cửa sổ đang chạy bản cũ rồi mở MO-TTAP.cmd.')));
    s.listen(port,'0.0.0.0',()=>s.close(ok));
  });
}
function stop(code,msg) {
  if(closing)return;
  closing=true;
  clearInterval(watching);
  state.phase=code?'error':'stopped';state.customer=state.driver=null;state.web=false;
  state.text=msg;
  console.log('\n'+(code?'[CẦN KIỂM TRA] ':'')+msg);
  terminal?.close();
  for(const c of [...running].reverse()) {
    if(!c.pid || c.exitCode!==null || c.signalCode!==null)continue;
    try {
      if(WIN) {
        // Chỉ dừng đúng cây tiến trình mà lần mở này đã tạo.
        const k=spawnSync(join(process.env.SystemRoot || 'C:\\Windows','System32','taskkill.exe'),['/PID',String(c.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:3500});
        if(k.status!==0) c.kill();
      } else process.kill(-c.pid,'SIGTERM');
    } catch {}
  }
  setTimeout(()=>{server?.close();process.exit(code);},code?2000:400);
}
function fail(err){stop(1,err?.message||'Không khởi động được. Hãy kiểm tra kết nối.');}
function child(name,exe,args,folder,env={},onLine=()=>{}) {
  if(closing)throw Error('Đã dừng.');
  const c=spawn(exe,args,{cwd:folder,env:{...process.env,...env},stdio:['ignore','pipe','pipe'],detached:!WIN});
  running.add(c);
  let reason='';
  for(const stream of [c.stdout,c.stderr]) {
    readline.createInterface({input:stream,crlfDelay:Infinity}).on('line',line=>{
      if(closing)return;
      const s=line.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g,'');
      if(name==='API' && /ECONNREFUSED|password authentication failed|does not exist|28P01/i.test(s))
        reason='Kiểm tra dịch vụ PostgreSQL trong services.msc và cấu hình cơ sở dữ liệu hiện có.';
      else if(/EADDRINUSE|Port .* is being used/.test(s)) reason='Cổng đang được một ứng dụng khác sử dụng.';
      else if(/tunnel.*(error|failed|time|closed)|ngrok|CommandError|ENOTFOUND/i.test(s)) reason='Kiểm tra Internet và kết nối Expo. Hãy thử lại sau ít phút.';
      else if(/Cannot find module|ERR_MODULE_NOT_FOUND/i.test(s)) reason='Thiếu thư viện trong thư mục dự án.';
      onLine(s);
    });
  }
  c.on('error',()=>fail(Error('Không thể chạy '+name+'. Kiểm tra chương trình đã cài.')));
  c.on('exit',code=>{
    running.delete(c);
    if(!closing)fail(Error(name+' đã dừng'+(code!=null?' (mã '+code+')':'')+'. '+(reason||'Kiểm tra kết nối và thử mở lại.')));
  });
  return c;
}
const node=(name,args,app,env,hook)=>child(name,process.execPath,args,join(root,'apps',app),env,hook);
const pulls=new Set(), sessions=new Set();
let binsReady=false, lastPull=0;
function apiLine(s) {
  if(!s.startsWith('{'))return;
  try {
    const r=JSON.parse(s);
    if(r.req?.url==='/bins/v1/commands/pull') pulls.add(r.reqId);
    if(r.res && pulls.delete(r.reqId) && r.res.statusCode===200) {lastPull=Date.now();}
    if(r.req?.url==='/veo/me') sessions.add(r.reqId);
    if(r.res && sessions.delete(r.reqId))console.log('Kiểm tra phiên /veo/me  •  HTTP '+r.res.statusCode);
    if(sessions.size>100)sessions.clear();
    if(r.res?.statusCode>=500)console.log('API trả HTTP '+r.res.statusCode+' ('+r.reqId+').');
    if(pulls.size>150)pulls.clear();
  }catch{}
}
function binLine(s) {
  if(s.startsWith('BINS_READY ') && new Set(s.slice(11).split(',')).size === 25) binsReady=true;
  if(s.includes('⚠') || /fetch failed|commands\/pull.*[45]\d\d/.test(s)){
    state.bin='Thùng chưa kết nối được. Đang thử lại.';return;
  }
  if(s.includes('cân ') && s.includes(' g')) state.bin='Đã nhận kết quả cân từ thùng.';
  else if(s.includes('đã mở ngăn'))state.bin='Ngăn đã mở, đang chờ cân.';
}
function tunnel(port) {
  let addr;
  child('Cloudflare '+port,cloud,['tunnel','--no-autoupdate','--url',local(port)],root,{},line=>{
    const match=line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i);
    if(match && !addr)addr=match[0];
  });
  return until(()=>addr,80000,'Cloudflare chưa tạo được địa chỉ cho cổng '+port+'. Kiểm tra Internet rồi mở lại.',400);
}
async function expo(role,port,label,api,mini) {
  const dir=join(root,'apps',role);
  const env={EXPO_PUBLIC_API_URL:api,EXPO_PUBLIC_MINIAPP_URL:mini,EXPO_NO_DOTENV:'1',EXPO_NO_TELEMETRY:'1',EXPO_OFFLINE:'0'};
  node('Expo '+label,[join(dir,'node_modules/expo/bin/cli'),'start','--go','--tunnel','-c','--port',String(port),'--max-workers','2'],role,env);
  const url=await until(async()=>{
    const x=await json(local(port)+'/_expo/open?platform=ios&runtime=expo',7000);
    if(x?.runtime!=='expo'||!x.url)return false;
    try {
      const u=new URL(x.url);
      if(!['exps:','exp:'].includes(u.protocol)||!u.hostname.includes('.')||u.username||u.password||/^[\d.]+$/.test(u.hostname))return false;
      return x.url;
    } catch {return false;}
  },150000,'Chưa lấy được mã Expo Go của '+label+'. Kiểm tra Internet và đăng nhập Expo như lần chạy thủ công.');
  state[role]=await qrCode.toDataURL(url,{errorCorrectionLevel:'M',margin:4,scale:10,color:{dark:'#092d24',light:'#ffffff'}});
  console.log('  Đã có mã QR của '+label+'.');
}
async function start() {
  console.log('\n  TTAP 3.2.1  +  RELOOP     |     EXPO GO\n');
  if (Number(process.versions.node.split('.')[0])<20)throw Error('Cần Node.js phiên bản 22.12+ hoặc 24 LTS.');
  const existing=await json(PAGE+'trang-thai',1500);
  if(existing?.app===APP && existing.instance===instance && existing.version===VERSION) {
    console.log('Bản TTAP này đang chạy. Mở lại trang mã QR.');
    openPage();return;
  }
  if(existing?.app)throw Error('Một bản khác đang chạy. Hoàn tất chuyến, nhập Q rồi Enter ở cửa sổ cũ. Sau đó mở MO-TTAP.cmd của bản 3.2.1.');
  preflight();
  await Promise.all([4000,5173,5174,5175,8081,8082].map(ensureFree));
  await dashboard();
  console.log('Giữ cửa sổ này mở. Nhập Q rồi Enter để dừng. Nhập M rồi Enter để xem lại hai mã QR.');
  console.log('Chỉ chia sẻ QR trong nhóm. API và miniapp sẽ dùng đường hầm Internet tạm thời.\n');
  terminal=readline.createInterface({input:process.stdin});
  terminal.on('line',s=>{
    if(s.trim().toLowerCase()==='q')stop(0,'Đã yêu cầu dừng TTAP.');
    if(s.trim().toLowerCase()==='m')openPage();
  });
  terminal.on('SIGINT',()=>stop(0,'Đang dừng TTAP.'));
  openPage();
  progress(1,'Đang mở API, ReLoop và hai trang quản trị');
  node('API',['--import','tsx','src/server.ts'],'api',{PORT:'4000'},apiLine);
  for(const [app,p] of webs)node(app,[vitePath(app),'--host',LOOP,'--port',String(p),'--strictPort'],app);
  await Promise.all([
    until(()=>healthy(local(4000)),70000,'API chưa sẵn sàng. Kiểm tra dịch vụ PostgreSQL trên Windows.'),
    ...webs.map(([,p,title])=>until(async()=>(await get(local(p))).includes('<title>'+title+'</title>'),90000,'Chưa mở được '+title+' ở cổng '+p+'.'))
  ]);
  state.web=true;
  progress(2,'Đang kết nối thùng và kiểm tra phản hồi từ API');
  node('Thùng',['--import','tsx','scripts/sim-bin.ts','--grams','120'],'api',{API_URL:local(4000)},binLine);
  await until(()=>binsReady && lastPull>0,45000,'Chưa nhận đủ phản hồi từ thùng. Kiểm tra dữ liệu thùng và kết nối API.');
  state.bin='Đã kết nối 25 thùng · 120 g';
  progress(3,'Đang mở và kiểm tra hai đường hầm Cloudflare');
  const [api,mini]=await Promise.all([tunnel(4000),tunnel(5173)]);
  if(api===mini)throw Error('Cloudflare trả cùng địa chỉ cho hai dịch vụ. Vui lòng chạy lại.');
  await Promise.all([
    until(()=>healthy(api),115000,'Không xác nhận được API qua Cloudflare. Kiểm tra Internet hoặc đổi mạng rồi mở lại.',2200),
    until(async()=>(await get(mini+'/',5500)).includes('<title>ReLoop Battery</title>'),115000,'Miniapp chưa trả lời qua Cloudflare. Kiểm tra mạng rồi mở lại.',2200)
  ]);
  progress(4,'Đang lấy mã QR mới từ Expo Go');
  await Promise.all(roles.map(([r,p,t])=>expo(r,p,t,api,mini)));
  state.phase='ready';progress(5,'Đã có hai mã QR. Mở Expo Go để quét.');
  console.log('Trang quản trị  '+local(5174)+'  |  '+local(5175));
  console.log('Mã QR           '+PAGE+'\nNhập Q rồi Enter để dừng sau khi đã hoàn tất chuyến và cân pin.');
  let checking=false;
  watching=setInterval(async()=>{
    if(checking||closing)return;
    checking=true;
    const [a,b]=await Promise.all([healthy(api),(async()=>(await get(mini+'/',6000)).includes('<title>ReLoop Battery</title>'))()]);
    if(!closing){
      if(Date.now()-lastPull>12000)state.bin='Thùng chưa phản hồi. Hãy kiểm tra kết nối.';
      else if(state.bin.startsWith('Thùng chưa'))state.bin='Đã kết nối 25 thùng · 120 g';
      state.phase=a&&b?'ready':'warning';
      state.text=!a?'Tạm thời chưa liên lạc được với API qua Cloudflare.':!b?'Tạm thời chưa liên lạc được với miniapp.':'Đã có hai mã QR. Mở Expo Go để quét.';
    }
    checking=false;
  },30000);
}
if(require.main===module) {
  for(const sig of ['SIGINT','SIGTERM','SIGHUP','SIGBREAK'])process.on(sig,()=>stop(0,'Đang dừng TTAP.'));
  start().catch(fail);
}
