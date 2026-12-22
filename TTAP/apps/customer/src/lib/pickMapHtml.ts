import { TILES } from './mapHtml';

/**
 * Bản đồ chọn điểm: ghim cố định giữa màn hình, khách kéo bản đồ để đặt ghim.
 * Kéo xong báo về app {type:'center', lat, lng}; app gọi window.pick({center:{lat,lng}, zoom}) để dời bản đồ.
 */
export function pickMapHtml(start: { lat: number; lng: number }, color: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="referrer" content="strict-origin-when-cross-origin">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#m{height:100%;margin:0;background:#E9EFEB}.leaflet-control-attribution{font-size:9px}
#pin{position:absolute;left:50%;top:50%;width:36px;height:48px;margin:-48px 0 0 -18px;z-index:1000;pointer-events:none;transition:transform .15s}
#pin.up{transform:translateY(-10px)}
#dot{position:absolute;left:50%;top:50%;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;background:rgba(16,35,26,.35);z-index:999;pointer-events:none}
.off{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#5B6B63;font:13px system-ui;text-align:center;padding:16px}</style></head>
<body><div id="m"></div><div id="dot"></div>
<svg id="pin" viewBox="0 0 36 48"><path d="M18 46c0 0 15-15.5 15-27A15 15 0 0 0 3 19c0 11.5 15 27 15 27z" fill="${color}" stroke="#fff" stroke-width="3"/><circle cx="18" cy="19" r="6" fill="#fff"/></svg>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
function send(m){try{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(m));else parent.postMessage(JSON.stringify({__pick:m}),'*');}catch(e){}}
if(!window.L){document.getElementById('m').innerHTML='<div class="off">Không tải được bản đồ (cần mạng tới unpkg.com và tile.openstreetmap.org)</div>';window.pick=function(){};}
else{
var T=${JSON.stringify(TILES)},pin=document.getElementById('pin');
var map=L.map('m',{zoomControl:false}).setView([${start.lat},${start.lng}],17);
map.attributionControl.setPrefix(false);
L.tileLayer(T.url,{maxZoom:19,attribution:T.attribution,subdomains:T.subdomains,referrerPolicy:'strict-origin-when-cross-origin',crossOrigin:false}).addTo(map);
map.on('movestart',function(){pin.classList.add('up');send({type:'moving'});});
map.on('moveend',function(){pin.classList.remove('up');var c=map.getCenter();send({type:'center',lat:c.lat,lng:c.lng});});
window.pick=function(d){if(d.center)map.setView([d.center.lat,d.center.lng],d.zoom||map.getZoom());};
window.addEventListener('message',function(e){try{var d=typeof e.data==='string'?JSON.parse(e.data):e.data;if(d&&d.__pickCmd)window.pick(d.__pickCmd);}catch(_){}});
send({type:'center',lat:${start.lat},lng:${start.lng}});
}
</script></body></html>`;
}
