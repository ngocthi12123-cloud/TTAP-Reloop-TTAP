export const roles=new Map([
 ['khach',['Khách hàng','ttap.cloud.session.token','/k/','Đặt chuyến xe và gửi pin cùng tài xế.','Minh Anh']],
 ['tai-xe',['Tài xế','ttap.cloud.driver.session','/t/','Nhận chuyến, nhận túi pin và tìm thùng gần nhất.','Trần Văn Hùng']],
 ['quan-tri-ttap',['Quản trị TTAP','veo.admin.token','/v/','Theo dõi các chuyến xe và tài xế.','TTAP']],
 ['quan-tri-reloop',['Quản trị ReLoop','reloop.admin.token','/a/','Theo dõi hoạt động thu gom pin.','ReLoop']]
]);
export function gate(role){
 const data=roles.get(role);
 const admin=role.startsWith('quan-tri-');
 const label=admin?'Mã quản trị':'Mã lớp';
 const title=data?data[0]+' · TTAP':'TTAP · ReLoop';
 const description=data?data[3]:'Đặt xe và thu gom pin tại 25 điểm.';
 const icon=role==='tai-xe'?'#245e96':'#087450';
 return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:locale" content="vi_VN">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f8f4;color:#102f26;font:16px/1.55 system-ui,sans-serif;min-height:100svh;display:grid;place-items:center;padding:24px 18px}
main{width:min(100%,460px)}header{display:flex;align-items:center;gap:12px;font-size:21px;color:#086748;margin:0 0 35px}
strong{color:#123c32;letter-spacing:-.9px}header span{height:24px;border-left:1px solid #94aca4;transform:rotate(17deg);margin:0 3px}
article{background:white;padding:clamp(22px,5vw,36px);border:1px solid #dce9e0;border-radius:22px;box-shadow:0 10px 35px #103e2e07}
h1{font-size:clamp(28px,5vw,35px);letter-spacing:-1.1px;line-height:1.18;margin:0 0 8px}p{margin:4px 0 18px;color:#51655f}
.intro{font:inherit;letter-spacing:normal;color:#51655f;margin:0 0 18px;text-wrap:balance}
input,button,a{font:inherit;display:block;width:100%;padding:13px 15px;border-radius:11px}input{margin:7px 0 16px;border:1px solid #9cb4ac;outline-color:${icon}}label{display:block;margin-top:23px;font-weight:650}
button,a{border:0;text-decoration:none;background:${icon};color:white;font-weight:bold;cursor:pointer}a{margin-top:17px}a+a{background:#eaf2fb;color:#22558a}a span{float:right}
button:disabled{opacity:.65}output{color:#9e2e21;display:block}output:not(:empty){margin-top:12px}footer{color:#526b61;font-size:14px;padding:19px 3px}b{font-weight:650}
button+button{margin-top:10px}.outline{background:white;color:${icon};box-shadow:inset 0 0 0 1px ${icon}}.sample{font-size:14px;color:#445e57;background:#f2f6f4;margin-top:20px}
.gps{font-weight:400;font-size:14px;margin:0 0 18px;display:flex;align-items:center;gap:9px}.gps input{width:19px;height:19px;margin:0;accent-color:${icon}}.note{font-size:14px}
</style></head><body><main>
<header><svg width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" rx="12" fill="#087450"/><path fill="white" d="M8 11h24v6h-9v15h-6V17H8z"/><path fill="#a9ed74" d="M24 10q1-7 9-6-2 7-9 6"/></svg><strong>TTAP</strong><span></span>ReLoop</header>
<article>${data?`<h1>${data[0]}</h1><p>${data[3]}</p>
<form>${admin?`<label for="code">${label}</label><input type="password" id="code" required autocomplete="off" placeholder="Nhập ${label.toLowerCase()}" maxlength="128">`:'<input type="hidden" id="code" value="">'}
${admin?'<p class="note">Mã này cho phép xem và thay đổi dữ liệu. Chỉ dành cho người quản trị.</p><button>Vào trang quản trị →</button>':`<label class="gps"><input type="checkbox" id="gps">Dùng vị trí thiết bị thay cho vị trí mẫu</label>
<button value="login">Đăng nhập →</button><button value="register" class="outline">Đăng ký tài khoản</button>`}<output aria-live="polite"></output></form>
<script>
const f=document.querySelector('form'),o=f.querySelector('output'),buttons=f.querySelectorAll('button');
f.onsubmit=async e=>{e.preventDefault();const intent=e.submitter?.value||'login';o.textContent='Đang kết nối…';buttons.forEach(b=>b.disabled=true);
try{const r=await fetch('/enter/${role}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:document.getElementById('code').value,intent})});
const j=await r.json();if(!r.ok){o.textContent=j.message;return}
if(j.ticket){
sessionStorage.setItem('ttap.class.${role}',j.ticket);
sessionStorage.setItem('ttap.action.${role}',intent);
sessionStorage.setItem('ttap.gps.${role}',document.getElementById('gps').checked?'yes':'no');
}
if(j.token)sessionStorage.setItem('${data[1]}',j.token);else sessionStorage.removeItem('${data[1]}');
location.replace('${data[2]}');
}catch{o.textContent='Chưa mở được. Hãy cho phép lưu dữ liệu trang web, đợi một phút rồi thử lại.'}finally{buttons.forEach(b=>b.disabled=false)}};</script>`:
`<h1 class="intro">${description}</h1><a href="/khach">Khách hàng <span>→</span></a><a href="/tai-xe">Tài xế <span>→</span></a>`}
</article></main></body></html>`;
}
