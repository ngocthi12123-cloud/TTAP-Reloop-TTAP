import { TILES } from './mapHtml';

/**
 * Bản đồ dẫn đường (Leaflet). App điều khiển qua window.nav({...}):
 *   { routes: [[lat,lng][]...], selected, me: {lat,lng,heading}, dest, mode: 'follow' | 'overview' }
 * - follow: bản đồ xoay theo hướng xe (hướng đi luôn ở phía trên), xe nằm ở 2/3 màn hình, zoom gần.
 * - overview: hướng Bắc ở trên, thấy toàn tuyến và các tuyến thay thế; chạm tuyến xám để chọn.
 * Trang báo ngược cho app: {type:'pick', index} khi chạm tuyến, {type:'pan'} khi tài xế kéo bản đồ.
 */
export function navMapHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="referrer" content="strict-origin-when-cross-origin">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
html,body{height:100%;margin:0;overflow:hidden;background:#E9EFEB}
#wrap{position:absolute;left:50%;top:50%;transition:transform .45s ease-out;will-change:transform}
#m{width:100%;height:100%;background:#E9EFEB}
.leaflet-control-attribution{font-size:9px}
.car{width:44px;height:44px;margin:-22px 0 0 -22px;transition:transform .45s ease-out}
.dest{background:#C0362C;width:18px;height:18px;border-radius:50%;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);margin:-12px 0 0 -12px}
.off{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#5B6B63;font:13px system-ui;text-align:center;padding:16px}
</style></head><body><div id="wrap"><div id="m"></div></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
function send(m){try{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(m));else parent.postMessage(JSON.stringify({__navmap:m}),'*');}catch(e){}}
if(!window.L){document.body.innerHTML='<div class="off">Không tải được bản đồ (cần mạng tới unpkg.com và tile.openstreetmap.org)</div>';window.nav=function(){};}
else{
var wrap=document.getElementById('wrap'),T=${JSON.stringify(TILES)},S={mode:'follow',heading:0},lines=[],car=null,dest=null,lastKey='';
var SHIFT=0.2;
function size(){var w=innerWidth,h=innerHeight,d=Math.ceil(Math.sqrt(w*w+h*h)+2*h*SHIFT);
  // Khung bản đồ là hình vuông bằng đường chéo màn hình để khi xoay không lộ góc trống
  wrap.style.width=d+'px';wrap.style.height=d+'px';wrap.style.marginLeft=(-d/2)+'px';wrap.style.marginTop=(-d/2)+'px';}
size();
var map=L.map('m',{zoomControl:false,attributionControl:true,inertia:false});
map.attributionControl.setPrefix(false);
L.tileLayer(T.url,{maxZoom:19,attribution:T.attribution,subdomains:T.subdomains,referrerPolicy:'strict-origin-when-cross-origin',crossOrigin:false}).addTo(map);
map.setView([10.7769,106.7009],15);
addEventListener('resize',function(){size();map.invalidateSize();});
map.on('dragstart',function(){if(S.mode==='follow')send({type:'pan'});});
var carIcon=L.divIcon({className:'',html:'<div class="car" id="car"><svg viewBox="0 0 44 44" width="44" height="44"><circle cx="22" cy="22" r="20" fill="#0E7A4F" fill-opacity=".18"/><path d="M22 6 L33 34 L22 28 L11 34 Z" fill="#0F2A1F" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg></div>',iconSize:[0,0]});
function apply(){
  var follow=S.mode==='follow', h=follow?S.heading:0;
  // xoay khung bản đồ ngược hướng xe; đẩy tâm xuống để xe nằm ở khoảng 2/3 màn hình
  wrap.style.transform=(follow?'translateY('+Math.round(innerHeight*SHIFT)+'px) ':'')+'rotate('+(-h)+'deg)';
  var el=document.getElementById('car'); if(el) el.style.transform='rotate('+(S.heading)+'deg)';
  map.dragging[follow?'disable':'enable'](); map.touchZoom[follow?'disable':'enable']();
}
window.nav=function(d){
  if(d.mode)S.mode=d.mode; if(d.me&&typeof d.me.heading==='number')S.heading=d.me.heading;
  var key=JSON.stringify([d.routes&&d.routes.map(function(r){return r.length+':'+r[0]+r[r.length-1]}),d.selected]);
  if(d.routes&&key!==lastKey){lastKey=key;
    lines.forEach(function(l){map.removeLayer(l)});lines=[];
    d.routes.forEach(function(r,i){if(i===d.selected)return;
      var l=L.polyline(r,{color:'#9AA8A1',weight:7,opacity:.9}).addTo(map);l.on('click',function(){send({type:'pick',index:i})});lines.push(l);
      var hit=L.polyline(r,{color:'#000',weight:24,opacity:0}).addTo(map);hit.on('click',function(){send({type:'pick',index:i})});lines.push(hit);});
    var r=d.routes[d.selected];
    if(r){lines.push(L.polyline(r,{color:'#0A5C3B',weight:10,opacity:1}).addTo(map));lines.push(L.polyline(r,{color:'#3DDC97',weight:6,opacity:1}).addTo(map));}
  }
  if(d.dest){if(!dest)dest=L.marker([d.dest.lat,d.dest.lng],{icon:L.divIcon({className:'',html:'<div class="dest"></div>',iconSize:[0,0]})}).addTo(map);else dest.setLatLng([d.dest.lat,d.dest.lng]);}
  if(d.me){if(!car)car=L.marker([d.me.lat,d.me.lng],{icon:carIcon,zIndexOffset:1000}).addTo(map);else car.setLatLng([d.me.lat,d.me.lng]);}
  if(S.mode==='follow'&&d.me){map.setView([d.me.lat,d.me.lng],d.zoom||17,{animate:true,duration:.45});}
  else if(S.mode==='overview'&&d.fit){var pts=[];(d.routes||[]).forEach(function(r){pts=pts.concat(r)});if(d.me)pts.push([d.me.lat,d.me.lng]);if(pts.length){
    // khung bản đồ lớn hơn màn hình: chừa phần ngoài màn hình, dải hướng dẫn phía trên và bảng phía dưới
    var d0=wrap.offsetWidth,ox=Math.max(0,(d0-innerWidth)/2),oy=Math.max(0,(d0-innerHeight)/2);
    map.fitBounds(pts,{paddingTopLeft:[ox+40,oy+140],paddingBottomRight:[ox+40,oy+300],maxZoom:17});}}
  apply();
};
window.addEventListener('message',function(e){try{var d=typeof e.data==='string'?JSON.parse(e.data):e.data;if(d&&d.__nav)window.nav(d.__nav);}catch(_){}});
send({type:'ready'});
}
</script></body></html>`;
}
