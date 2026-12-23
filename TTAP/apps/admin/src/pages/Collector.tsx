import { useEffect, useRef, useState } from 'react';
import { api, dt, kg } from '../api';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, useAction, useLoad } from '../ui';

export type Order = {
  id: string; code: string; status: 'sent' | 'accepted' | 'collected' | 'cancelled'; statusLabel: string; trigger: 'auto' | 'admin';
  fillPctAt: number; fillGramsAt: number; note: string | null; createdAt: string; acceptedAt: string | null; collectedAt: string | null; collectedGrams: number | null;
  bin: { id: string; name: string; lat: number; lng: number; openHours: string; fillGrams: number; capacityGrams: number; fillPct: number };
  collector: { id: string; name: string; phone: string };
};
type LatLng = { lat: number; lng: number };

export const orderTone = (s: Order['status']) => (s === 'sent' ? 'amber' : s === 'accepted' ? 'blue' : s === 'collected' ? 'green' : 'gray') as 'amber' | 'blue' | 'green' | 'gray';
const directions = (b: LatLng) => `https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}&travelmode=driving`;

/** Trang của đơn vị thu gom: nhận lệnh, xem thùng trên bản đồ, đến nơi quét mã thùng và nhập số kg đã lấy. */
export function Collector() {
  const { data, err, reload } = useLoad(() => api<{ collector: { id: string; name: string; phone: string }; open: Order[]; done: Order[] }>('GET', '/collector/orders'), [], 15_000);
  const [me, setMe] = useState<LatLng | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [collect, setCollect] = useState<Order | null>(null);
  const acc = useAction();

  useEffect(() => {
    if (!navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition((p) => setMe({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { enableHighAccuracy: true, maximumAge: 15_000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const open = data?.open ?? [];
  const selected = open.find((o) => o.id === sel) ?? open[0] ?? null;

  return (
    <Page title="Lệnh thu gom" sub={data ? `${data.collector.name} · ${open.length} lệnh đang mở` : undefined}>
      {!data ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          {open.length === 0 ? <Empty>Chưa có lệnh nào. Khi thùng đầy từ 80%, hệ thống tự gửi lệnh tới đây.</Empty> : (
            <div className="col-split">
              <div className="stack">
                {open.map((o) => (
                  <article key={o.id} className={`card order ${selected?.id === o.id ? 'on' : ''}`} onClick={() => setSel(o.id)}>
                    <div className="row between">
                      <b>{o.bin.name}</b>
                      <Badge tone={orderTone(o.status)}>{o.statusLabel}</Badge>
                    </div>
                    <div className="xs muted"><span className="mono">{o.code} · {o.bin.id}</span> · mở {o.bin.openHours}</div>
                    <div className="row gap8" style={{ margin: '8px 0' }}>
                      <div className="fillbar"><span style={{ width: `${o.bin.fillPct}%` }} /></div>
                      <b>{o.bin.fillPct}%</b><span className="xs muted">{kg(o.bin.fillGrams)}</span>
                    </div>
                    <div className="xs muted">{o.trigger === 'auto' ? 'Hệ thống tự báo' : 'Quản trị báo'} lúc {dt(o.createdAt)}{o.note ? ` · Ghi chú: ${o.note}` : ''}</div>
                    <div className="row gap8 wrap" style={{ marginTop: 10 }}>
                      {o.status === 'sent' && <button className="btn sm" disabled={acc.busy} onClick={(e) => { e.stopPropagation(); acc.run(() => api('POST', `/collector/orders/${o.id}/accept`)).then(reload); }}>Nhận lệnh</button>}
                      <a className="btn outline sm" href={directions(o.bin)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Chỉ đường</a>
                      <button className={`btn sm ${o.status === 'sent' ? 'ghost' : ''}`} onClick={(e) => { e.stopPropagation(); setCollect(o); }}>Đã lấy pin</button>
                    </div>
                  </article>
                ))}
                <Err e={acc.err} />
              </div>
              <OrdersMap me={me} orders={open} selected={selected?.id ?? null} onPick={setSel} />
            </div>
          )}

          <h3 style={{ marginTop: 24 }}>Đã thu gom gần đây</h3>
          {data.done.length === 0 ? <Empty>Chưa có.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Lệnh</th><th>Thùng</th><th>Báo lúc</th><th>Lấy lúc</th><th className="num">Khối lượng</th></tr></thead>
              <tbody>{data.done.map((o) => (
                <tr key={o.id}><td className="mono">{o.code}</td><td>{o.bin.name}</td><td>{dt(o.createdAt)}</td><td>{dt(o.collectedAt)}</td><td className="num">{kg(o.collectedGrams)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
      {collect && <CollectModal o={collect} onClose={() => setCollect(null)} onDone={() => { setCollect(null); reload(); }} />}
    </Page>
  );
}

function CollectModal({ o, onClose, onDone }: { o: Order; onClose: () => void; onDone: () => void }) {
  const [qr, setQr] = useState('');
  const [removed, setRemoved] = useState(String(Math.round(o.bin.fillGrams / 100) / 10));
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const a = useAction();

  async function readBin() {
    setQr(''); setScanning(true); setScanError(''); a.setErr(null);
    try {
      const { scanWeb } = await import('@reloop/qr-web');
      const { code } = await scanWeb('Quét mã QR trên thùng', `Quét mã của thùng ${o.bin.id} tại ${o.bin.name}.`);
      if (/^TAG-/i.test(code)) throw new Error('Đây là tem túi. Hãy quét mã QR trên thùng.');
      if (code.length < 3 || code.length > 60) throw new Error('Mã thùng không hợp lệ. Hãy quét lại.');
      setQr(code);
    } catch (e: any) {
      if (e.code !== 'cancelled') setScanError(e.message || 'Không quét được mã. Hãy thử lại.');
    } finally { setScanning(false); }
  }
  return (
    <Modal title={`Xác nhận đã lấy pin · ${o.bin.name}`} onClose={onClose}>
      <p className="muted">Quét mã trên thùng {o.bin.id} để xác nhận đúng địa điểm. Khi thu gom xong, mức đầy sẽ về 0%.</p>
      <div className="row gap8 wrap">
        <button className="btn outline" type="button" onClick={readBin} disabled={scanning || a.busy}>{qr ? 'Quét lại' : 'Quét mã thùng'}</button>
        {qr && <span className="mono" role="status">Đã quét {qr}</span>}
      </div>
      {scanError && <div role="alert" className="error">{scanError}</div>}
      <Field label="Khối lượng đã lấy (kg)" hint={`Theo cân của thùng: ${kg(o.bin.fillGrams)}. Sửa nếu cân xe tải ra số khác.`}>
        <input className="input" type="number" min="0.001" max="1000" step="0.001" required value={removed} onChange={(e) => setRemoved(e.target.value)} />
      </Field>
      <Err e={a.err} />
      <button className="btn" disabled={a.busy || qr.trim().length < 3 || !(Number(removed) >= 0.001 && Number(removed) <= 1000)}
        onClick={() => a.run(() => api('POST', `/collector/orders/${o.id}/collect`, { binQr: qr.trim(), removedKg: Number(removed) })).then((r) => r && onDone())}>
        Xác nhận đã thu gom
      </button>
    </Modal>
  );
}

// ---------- Bản đồ thùng cần thu gom (Leaflet + OpenStreetMap, tải khi cần) ----------
declare global { interface Window { L?: any } }
let leaflet: Promise<any> | null = null;
function loadLeaflet(): Promise<any> {
  if (window.L) return Promise.resolve(window.L);
  leaflet ??= new Promise((resolve, reject) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.onload = () => resolve(window.L); js.onerror = () => { leaflet = null; reject(new Error('leaflet')); };
    document.head.appendChild(js);
  });
  return leaflet;
}

function OrdersMap({ me, orders, selected, onPick }: { me: LatLng | null; orders: Order[]; selected: string | null; onPick: (id: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const layer = useRef<any>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadLeaflet().then((L) => {
      if (!alive || !el.current || map.current) return;
      map.current = L.map(el.current, { attributionControl: true }).setView([10.776, 106.69], 13);
      map.current.attributionControl.setPrefix(false);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current);
      draw();
    }).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { draw(); });
  function draw() {
    const L = window.L;
    if (!L || !map.current || !layer.current) return;
    layer.current.clearLayers();
    const pts: [number, number][] = [];
    for (const o of orders) {
      const on = o.id === selected;
      L.circleMarker([o.bin.lat, o.bin.lng], { radius: on ? 12 : 9, color: '#fff', weight: 3, fillColor: o.bin.fillPct >= 100 ? '#C2410C' : on ? '#0E7A4F' : '#B45309', fillOpacity: 1 })
        .bindTooltip(`${o.bin.name} · ${o.bin.fillPct}%`, { permanent: on, direction: 'top', offset: [0, -10] })
        .on('click', () => onPick(o.id)).addTo(layer.current);
      pts.push([o.bin.lat, o.bin.lng]);
    }
    if (me) { L.circleMarker([me.lat, me.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563EB', fillOpacity: 1 }).bindTooltip('Xe thu gom').addTo(layer.current); pts.push([me.lat, me.lng]); }
    if (pts.length > 1) map.current.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
    else if (pts.length === 1) map.current.setView(pts[0], 16);
  }
  return (
    <div className="orders-map" role="img" aria-label="Bản đồ các thùng cần thu gom">
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
      {failed && <span className="map-fail">Không tải được bản đồ. Dùng nút “Chỉ đường” ở từng lệnh.</span>}
    </div>
  );
}
