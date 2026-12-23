// Giữ nguyên bản nền. Mã máy chủ và các migration mới được quản lý trực tiếp trong Git.
// Chỉ áp dụng phần thay đổi giao diện cho các gói Web có sẵn (có tùy chỉnh riêng của lớp).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

execFileSync('tar', ['-xzf', 'ttap-web.tar.gz', '--exclude=src/service.mjs', '--exclude=start.mjs']);
const read = file => readFileSync(file, 'utf8');
const revision = text => createHash('sha256').update(text).digest('hex');

function edit(text, changes) {
  for (const [from, to] of changes) {
    const pos = text.indexOf(from);
    if (pos === -1 || text.indexOf(from, pos + from.length) !== -1) {
      throw new Error('Gói nền đã thay đổi. Kiểm tra lại đoạn giao diện ' + from.slice(0, 70));
    }
    text = text.slice(0, pos) + to + text.slice(pos + from.length);
  }
  return text;
}

function publish(file, name, text) {
  writeFileSync(file, text);
  renameSync(file, join(dirname(file), name));
  return name;
}

function linkPage(app, original, replacement) {
  const html = `public/${app}/index.html`;
  writeFileSync(html, edit(read(html), [[basename(original), replacement]]));
}

// TTAP Khách. Đổi tên cả gói nạp màn hình để tránh dùng bộ nhớ đệm cũ.
const web = 'public/k/_expo/static/js/web/';
const entry = web + 'entry-5e07c62d29174e53a2dcc3f5fe418ee1.js';
let loader = read(entry);
function screen(name, changes) {
  const file = web + name;
  const updated = edit(read(file), changes);
  const next = name.split('-')[0] + '-' + revision(updated).slice(0, 32) + '.js';
  if (!loader.includes(name)) throw new Error('Thiếu màn hình ' + name);
  loader = loader.replaceAll(name, publish(file, next, updated));
}

screen('ride-2b30018cac3c3fbfceefefa842a7f918.js', [
  ["[H,V]=(0,l.useState)([]),[_,A]=(0,l.useState)(null)",
   "[allPromos,V]=(0,l.useState)(null),[choice,A]=(0,l.useState)(void 0)"],
  ["(0,p.api)('GET','/veo/promos').then(t=>{e&&V(t.promos)}).catch(()=>{})",
   "V(null),(0,p.api)('GET','/veo/promos').then(t=>{e&&V(t.promos)}).catch(()=>{e&&(V([]),ee('Chưa tải được mã giảm. Hãy kiểm tra giá trước khi đặt.'))})"],
  ["le=ie&&_?",
   "scope=L==='bike'?'bike':'car',H=(allPromos??[]).filter(e=>e.vehicleScope==='all'||e.vehicleScope===scope),best=ie?H.reduce((e,t)=>!e||(0,p.promoDiscount)(t,ie.fare)>(0,p.promoDiscount)(e,ie.fare)?t:e,null):null,_=choice===null?null:H.find(e=>e.code===choice?.code)??best,le=ie&&_?"],
  ["disabled:!ie}",
   "disabled:!ie||(!X&&allPromos===null)}"],
  ["if(O.dropoff&&!F.current)",
   "if(O.dropoff&&!F.current&&(X||allPromos!==null))"],
  ["!H.length&&(0,j.jsx)(u.default,{style:S.muted,children:\"Ch\\u01b0a c\\xf3 m\\xe3. \\u0110\\u1ed5i \\u0111i\\u1ec3m Eco trong ReLoop \\u0111\\u1ec3 nh\\u1eadn m\\xe3 gi\\u1ea3m chuy\\u1ebfn.\"",
   "!H.length&&(0,j.jsx)(u.default,{style:S.muted,children:\"Chưa có mã phù hợp với loại xe này.\""]
]);
screen('trip-c7ed5c03395002ba4e5c107064bb20f5.js', [
  ["'searching'===d.status&&d.hasBattery&&",
   "d.batterySyncPending&&(0,b.jsx)(u.default,{style:k.heldText,accessibilityRole:\"alert\",children:\"Đang xác nhận lượt gửi với ReLoop. Bạn giữ pin và chờ cập nhật trước khi giao cho tài xế nhé.\"}),'searching'===d.status&&d.hasBattery&&!d.batterySyncPending&&"]
]);
linkPage('k', entry, publish(entry, 'entry-' + revision(loader).slice(0, 32) + '.js', loader));

// Các tệp Vite và bộ đọc QR nhập lẫn nhau nên cùng đổi phiên bản.
function vite(app, indexId, qrId, changes) {
  const dir = `public/${app}/assets/`;
  const main = dir + `index-${indexId}.js`;
  const qr = dir + `qr-web-${qrId}.js`;
  const updated = edit(read(main), changes);
  const reader = read(qr);
  const version = revision(updated + reader).slice(0, 12);
  const js = `index-${version}.js`;
  const camera = `qr-web-${version}.js`;
  if (!updated.includes(basename(qr))) throw new Error('Thiếu bộ đọc QR trong ' + main);
  publish(qr, camera, edit(reader, [[basename(main), js]]));
  publish(main, js, updated.replaceAll(basename(qr), camera));
  linkPage(app, main, js);
}

vite('a', 'DOklA1hR', 'BhbDn2L0', [
  ["step:`0.1`,min:`0`,value:a",
   "step:`0.001`,min:`0.001`,max:`1000`,required:!0,value:a"],
  ["step:`0.1`,value:r,",
   "step:`0.001`,min:`0.001`,max:`1000`,required:!0,value:r,"],
  ["r.trim().length<3||a===``",
   "r.trim().length<3||!(Number(a)>=.001&&Number(a)<=1000)"],
  ["disabled:s.busy,onClick:()=>s.run(()=>C(`POST`,`/bins/${e.binId}/cleanings`",
   "disabled:s.busy||!(Number(r)>=.001&&Number(r)<=1000),onClick:()=>s.run(()=>C(`POST`,`/bins/${e.binId}/cleanings`"],
  ["?`Giảm chuyến TTAP`:`Đối tác`",
   "?({bike:`TTAP Bike`,car:`TTAP Car`,all:`Mọi loại xe`})[e.vehicleScope]:`Đối tác`"],
  ["children:ae(e.valueVnd)",
   "children:(e.discountPct?`${e.discountPct}% · tối đa `:``)+ae(e.valueVnd)"],
  ["kind:`partner`,pointsCost:",
   "kind:`partner`,vehicleScope:`all`,discountPct:``,pointsCost:"],
  ["conditions:``}),a=M(),o=e=>t=>i",
   "conditions:``}),ride=r.kind===`ride_discount`,pct=ride&&r.discountPct?Number(r.discountPct):null,a=M(),o=e=>t=>i"],
  ["E.jsx(j,{label:`Giá trị (đ)`,children:E.jsx(`input`",
   "ride&&E.jsx(j,{label:`Loại xe áp dụng`,children:E.jsxs(`select`,{className:`input`,value:r.vehicleScope,onChange:o(`vehicleScope`),children:[E.jsx(`option`,{value:`all`,children:`Mọi loại xe`}),E.jsx(`option`,{value:`bike`,children:`TTAP Bike`}),E.jsx(`option`,{value:`car`,children:`TTAP Car (4 và 7 chỗ)`})]})}),ride&&E.jsx(j,{label:`Giảm theo % (nếu có)`,children:E.jsx(`input`,{className:`input`,type:`number`,min:`1`,max:`100`,placeholder:`Để trống nếu giảm số tiền cố định`,value:r.discountPct,onChange:o(`discountPct`)})}),E.jsx(j,{label:pct!==null?`Mức giảm tối đa (đ)`:`Giá trị (đ)`,children:E.jsx(`input`"],
  ["r.sponsor.length<2,onClick",
   "r.sponsor.length<2||ride&&!(Number(r.valueVnd)>0)||pct!==null&&(!Number.isInteger(pct)||pct<1||pct>100),onClick"],
  ["kind:r.kind,pointsCost:",
   "kind:r.kind,vehicleScope:ride?r.vehicleScope:`all`,discountPct:pct,pointsCost:"]
]);
vite('pin', '7985cecf9b71', '7985cecf9b71', [
  [" · tự áp vào chuyến TTAP",
   " · TTAP tự chọn mã phù hợp giảm nhiều nhất"]
]);
