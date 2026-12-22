export type MapPoint = { lat: number; lng: number; label?: string };

/**
 * Nguồn nền bản đồ (ảnh ô 256 px).
 * - Mặc định: OpenStreetMap, không cần khóa. Máy chủ OSM yêu cầu yêu cầu tải ô bản đồ có Referer,
 *   nên WebView được nạp với baseUrl riêng của app (xem RouteMap.tsx) và Leaflet đặt referrerPolicy.
 * - Có khóa CARTO miễn phí (carto.com/basemaps/apikey): đặt EXPO_PUBLIC_CARTO_KEY để dùng nền Voyager đẹp hơn.
 * - Nhà cung cấp khác (MapTiler, Stadia…): đặt EXPO_PUBLIC_MAP_TILE_URL dạng https://…/{z}/{x}/{y}.png?key=…
 * CARTO đã bỏ dùng không khóa: gọi không có khóa sẽ nhận ô có chữ "API KEY REQUIRED".
 */
const CARTO_KEY = process.env.EXPO_PUBLIC_CARTO_KEY;
export const TILES = process.env.EXPO_PUBLIC_MAP_TILE_URL
  ? { url: process.env.EXPO_PUBLIC_MAP_TILE_URL, attribution: process.env.EXPO_PUBLIC_MAP_ATTRIBUTION ?? '© OpenStreetMap contributors', subdomains: 'abc' }
  : CARTO_KEY
    ? { url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`, attribution: '© OpenStreetMap contributors © CARTO', subdomains: 'abc' }
    : { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap contributors', subdomains: 'abc' };

/** Địa chỉ gốc nạp trang bản đồ trong WebView, để ô bản đồ được gửi kèm Referer (chính sách của OpenStreetMap) */
export const MAP_BASE_URL = process.env.EXPO_PUBLIC_MAP_BASE_URL ?? 'https://reloop-veo.app/map';
export type MapData = { me?: MapPoint | null; from?: MapPoint | null; to?: MapPoint | null; route?: boolean };

/**
 * Bản đồ thật bằng Leaflet + nền OpenStreetMap (CARTO), không cần khóa API.
 * Tuyến đường lấy từ OSRM công khai; không gọi được thì vẽ đường thẳng.
 * App gọi window.update(data) để dời vị trí tài xế mà không tải lại bản đồ.
 */
export function mapHtml(data: MapData) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body,#m{height:100%;margin:0;background:#E9EFEB}.leaflet-control-attribution{font-size:9px}
.lbl{background:#10231A;color:#fff;border:0;border-radius:8px;padding:3px 7px;font:600 11px system-ui;box-shadow:0 1px 3px rgba(0,0,0,.25)}
.lbl:before{display:none}
#summary{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
background-color:#eef5f0;background-image:radial-gradient(#cbded1 1px,transparent 1px);background-size:14px 14px;
font:13px system-ui;color:#244537;gap:9px;z-index:1200;pointer-events:none}
#points{display:flex;align-items:center;width:min(78%,360px);font-weight:700;justify-content:center;gap:9px}
#points i{flex:1;border-top:2px dashed #7aa991;max-width:120px}
#points b{padding:6px 10px;border-radius:12px;background:#fff;box-shadow:0 2px 6px #10231A12}
#points b:before{display:inline-block;content:"";background:#0e7a4f;width:9px;height:9px;border-radius:50%;margin-right:6px}
#points b:last-child:not(:first-child):before{background:#c0362c}
#caption{font-size:12px;background:#eef5f0;padding:2px 5px}
</style></head><body><div id="m"></div>
<div id="summary"><div id="points"><b id="first"></b><i id="line"></i><b id="last"></b></div>
<div id="caption" role="status">Đang tải bản đồ…</div></div>
<script>
var D=${JSON.stringify(data).replace(/</g, '\\u003c')};
function summary(d){
  var pair=d.from&&d.to;
  document.getElementById('first').textContent=pair?(d.from.label||'Điểm đón'):(d.me?'Vị trí của bạn':'TTAP');
  document.getElementById('last').textContent=pair?(d.to.label||'Điểm trả'):'';
  document.getElementById('line').hidden=document.getElementById('last').hidden=!pair;
}
function offline(){document.getElementById('caption').textContent=D.from&&D.to?'Sơ đồ chuyến · Chưa tải được bản đồ':'Chưa tải được nền bản đồ';}
summary(D);
var waiting=setTimeout(offline,4500);
window.update=function(d){D=d;summary(d);};
window.addEventListener('message',function(e){try{if(e.source!==parent)return;var d=typeof e.data==='string'?JSON.parse(e.data):e.data;if(d&&d.__map)window.update(d.__map);}catch(_){}});
</script>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
if(!window.L){offline();}
else{
var map=L.map('m',{zoomControl:false}),layers=L.layerGroup().addTo(map),meL=null,routeKey='',generation=0;
var T=${JSON.stringify(TILES).replace(/</g, '\\u003c')};
map.attributionControl.setPrefix(false);
L.tileLayer(T.url,{maxZoom:19,attribution:T.attribution,subdomains:T.subdomains,referrerPolicy:'strict-origin-when-cross-origin',crossOrigin:false})
.on('tileload',function(){clearTimeout(waiting);document.getElementById('summary').style.display='none';})
.addTo(map);
function pin(p,color,label){var m=L.circleMarker([p.lat,p.lng],{radius:9,color:'#fff',weight:3,fillColor:color,fillOpacity:1});if(label){var tag=document.createElement('span');tag.textContent=label;m.bindTooltip(tag,{permanent:true,direction:'top',className:'lbl',offset:[0,-8]});}return m;}
function draw(d){
  var request=++generation;layers.clearLayers();meL=null;var pts=[];
  if(d.from){pin(d.from,'#0E7A4F',d.from.label).addTo(layers);pts.push([d.from.lat,d.from.lng]);}
  if(d.to){pin(d.to,'#C0362C',d.to.label).addTo(layers);pts.push([d.to.lat,d.to.lng]);}
  if(d.me){meL=L.circleMarker([d.me.lat,d.me.lng],{radius:8,color:'#fff',weight:3,fillColor:'#0F2A1F',fillOpacity:1}).addTo(layers);pts.push([d.me.lat,d.me.lng]);}
  if(pts.length===1)map.setView(pts[0],15);else if(pts.length)map.fitBounds(pts,{padding:[40,40]});
  if(d.route&&d.from&&d.to){
    var a=d.from,b=d.to,line=L.polyline([[a.lat,a.lng],[b.lat,b.lng]],{color:'#0E7A4F',weight:5,opacity:.85,dashArray:'6 8'}).addTo(layers);
    fetch('https://router.project-osrm.org/route/v1/driving/'+a.lng+','+a.lat+';'+b.lng+','+b.lat+'?overview=full&geometries=geojson')
      .then(function(r){return r.json()}).then(function(j){var c=j.routes&&j.routes[0];if(!c||request!==generation)return;layers.removeLayer(line);
        L.polyline(c.geometry.coordinates.map(function(x){return[x[1],x[0]]}),{color:'#0E7A4F',weight:6,opacity:.9}).addTo(layers);}).catch(function(){});
  }
}
window.update=function(d){D=d;summary(d);var k=JSON.stringify([d.from,d.to,d.route,!!d.me]);if(k!==routeKey){routeKey=k;draw(d);}else if(d.me&&meL){meL.setLatLng([d.me.lat,d.me.lng]);}};
window.update(D);
}
</script></body></html>`;
}
