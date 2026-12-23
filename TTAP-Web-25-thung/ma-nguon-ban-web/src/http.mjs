import {jwtVerify} from 'jose';
import {createServer} from 'node:http';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {extname,join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {roles,gate} from './gate.mjs';
const env=process.env;
const types={'.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.ico':'image/x-icon','.json':'application/json','.ttf':'font/ttf','.html':'text/html; charset=utf-8'};
const assets=new Map();
for(const name of readdirSync('public',{recursive:true})){
  const type=types[extname(name)];
  if(!type)continue;
  const data=readFileSync(join('public',name));
  assets.set('/'+name,{type,data,zip:type.startsWith('text/')?gzipSync(data):null});
}
const digest=s=>createHash('sha256').update(s).digest();
const same=(a,b)=>typeof a==='string'&&timingSafeEqual(digest(a),digest(b));
const mac=(kind,time)=>createHmac('sha256',env.COOKIE_KEY).update(kind+'.'+time).digest('hex');
function allowed(req,kind){
  const part=(req.headers.cookie||'').split(/; */).find(v=>v.startsWith(kind+'='));
  const ticket=req.headers['x-ttap-access'];
  if(kind==='demo' && typeof ticket==='string'){
    const [time,auth]=ticket.split('.');
    if(Number(time)>Date.now() && same(auth,mac(kind,time)))return true;
  }
  if(!part)return false;
  const [time,auth]=part.slice(kind.length+1).split('.');
  return Number(time)>Date.now()&&same(auth,mac(kind,time));
}
const limits=new Map();
function throttle(req,group,max){
  const ip=(req.headers['x-forwarded-for']||'').split(',').at(-1).trim()||req.socket.remoteAddress;
  const key=group+ip;
  const current=limits.get(key)||{count:0,end:Date.now()+60000};
  if(Date.now()>current.end){current.end=Date.now()+60000;current.count=0}
  limits.set(key,current);return ++current.count>max;
}
setInterval(()=>{for(const [k,s] of limits)if(Date.now()>s.end)limits.delete(k)},60000).unref();
function permitted(path){
  if(!/^\/(veo|reloop\/v1)\//.test(path))return false;
  if(/^\/(veo|reloop\/v1)\/admin\/(login|password)(\/|$)/.test(path))return false;
  return !/^\/veo\/(payments\/bank-webhook|driver\/demo-approve)(\/|$)/.test(path);
}
async function member(req,path){
  if(path.startsWith('/veo/auth/'))return false;
  if(path==='/reloop/v1/auth/link'&&req.method==='POST')return true;
  const auth=req.headers.authorization;
  if(!auth?.startsWith('Bearer '))return false;
  const veo=path.startsWith('/veo/'),issuer=veo?'veo':'reloop';
  try{
    const {payload}=await jwtVerify(auth.slice(7),Buffer.from(veo?env.VEO_JWT_SECRET:env.RELOOP_JWT_SECRET),{issuer,audience:issuer,algorithms:['HS256']});
    return ['customer','driver'].includes(payload.role);
  }catch{return false}
}
export async function serve({app,enter,bins},local){
 const server=createServer(async(req,res)=>{
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Permissions-Policy','geolocation=(self), microphone=(), camera=(self)');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'");
  res.setHeader('X-Frame-Options','SAMEORIGIN');
  const send=(status,data,type='application/json; charset=utf-8')=>{
    res.writeHead(status,{'Content-Type':type});
    res.end(req.method==='HEAD'?undefined:typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));
  };
  const fail=(status,message)=>send(status,{message});
  try{
    const method=req.method;
    if(!/^\/(?!\/)/.test(req.url)||req.url.includes('\\'))return fail(400,'Đường dẫn không hợp lệ.');
    const url=new URL(req.url,'http://local');
    const path=url.pathname;
    if(req.headers.origin&&req.headers.origin!==(local?'http':'https')+'://'+req.headers.host)return fail(403,'Sai nguồn yêu cầu.');
    if(!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(method))return fail(405,'Yêu cầu không hỗ trợ.');
    if(method==='GET'||method==='HEAD'){
      if(path==='/health')return send(200,{ok:true});
      const role=path.slice(1).replace(/\/$/,'');
      if(!role||roles.has(role))return send(200,gate(role),types['.html']);
      const match=/^\/(k|t|v|a|pin)(?:\/|$)/.exec(path);
      if(match){
        const file=assets.get(decodeURIComponent(path))||(!extname(path)&&assets.get('/'+match[1]+'/index.html'));
        if(!file)return fail(404,'Thiếu tài nguyên.');
        if(file.type!==types['.html'])res.setHeader('Cache-Control','public, max-age=3600');
        if(file.zip&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){
          res.setHeader('Vary','Accept-Encoding');res.setHeader('Content-Encoding','gzip');return send(200,file.zip,file.type);
        }
        return send(200,file.data,file.type);
      }
    }
    const login=path.startsWith('/enter/')&&method==='POST'&&roles.has(path.slice(7));
    const route=path.slice(4);
    if(!login){
      if(!path.startsWith('/api/')||!/^\/[a-z0-9_./-]+$/i.test(route)||route.includes('//')||!permitted(route))return fail(403,'Đường dẫn này không được hỗ trợ.');
      const admin=/^\/(veo|reloop\/v1)\/admin\//.test(route);
      if(!allowed(req,admin?'staff':'demo')&&(admin||!await member(req,route)))return fail(401,'Hãy mở lại trang đăng nhập và nhập mã truy cập.');
    }
    if(throttle(req,login?'gate':route.startsWith('/veo/auth/')?'auth':'api',login?35:route.startsWith('/veo/auth/')?60:1800))return fail(429,'Hãy chờ một phút rồi thử lại.');
    let n=0;
    const chunks=[];
    for await(const chunk of req){
      n+=chunk.length;
      if(n>(login?1024:8*1024*1024))return fail(413,'Tệp quá lớn.');
      chunks.push(chunk);
    }
    const payload=n?Buffer.concat(chunks):undefined;
    if(n&&!(req.headers['content-type']||'').startsWith('application/json'))return fail(415,'Chỉ nhận JSON.');
    if(login){
      let code,intent;
      try{({code,intent}=JSON.parse(payload.toString()))}catch{return fail(400,'Hãy nhập mã.')}
      const role=path.slice(7),admin=role.startsWith('quan-tri-');
      if(admin&&!same(code,env.ADMIN_CODE))return fail(401,'Mã chưa đúng. Hãy nhập lại.');
      const token=admin?await enter(role):undefined;
      const kind=admin?'staff':'demo',ttl=admin?7200:604800,expires=Date.now()+ttl*1000;
      res.setHeader('Set-Cookie',kind+'='+expires+'.'+mac(kind,expires)+'; Path=/; Max-Age='+ttl+'; HttpOnly; SameSite=Strict'+(local?'':'; Secure'));
      return send(200,admin?{token}:{token,ticket:expires+'.'+mac(kind,expires)});
    }
    const headers={};
    if(req.headers.authorization)headers.authorization=req.headers.authorization;
    if(n)headers['content-type']='application/json';
    const result=await app.inject({method,url:route+url.search,headers,payload});
    if(method==='POST'&&result.statusCode<300&&/\/(self-drop|bags)$/.test(route))bins();
    const type=result.headers['content-type']||'application/json';
    if(type.startsWith('text/csv'))res.setHeader('Content-Disposition','attachment; filename="audit.csv"');
    return send(result.statusCode,result.rawPayload,type);
  }catch{if(!res.headersSent)fail(500,'Chưa thể xử lý. Vui lòng thử lại.');else res.end();}
 });
 server.listen(Number(env.PORT||10000),local?'127.0.0.1':'0.0.0.0',()=>console.log('TTAP Web đã sẵn sàng ở /khach và /tai-xe.'));
}
