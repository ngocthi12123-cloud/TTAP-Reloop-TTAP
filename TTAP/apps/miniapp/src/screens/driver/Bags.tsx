import { useEffect, useRef, useState } from 'react';
import { api, dt } from '../../lib/api';
import { sdk } from '../../lib/sdk';
import { Err, Screen, Spinner, toast, useApp, useLoad } from '../../ui';

export type IssuePoint = { id: string; name: string; address: string; lat: number; lng: number; openHours: string; phone: string | null; distanceM: number | null };
export type BagRequest = {
  id: string; code: string; quantity: number; approvedQty: number | null; note: string | null; status: 'pending' | 'ready' | 'collected' | 'rejected' | 'cancelled';
  statusLabel: string; rejectReason: string | null; readyUntil: string | null; batchCode: string | null; activated: number; emptyTags: number;
  createdAt: string; reviewedAt: string | null; collectedAt: string | null; point: Omit<IssuePoint, 'distanceM'>;
};
type LatLng = { lat: number; lng: number };

const QTY = [5, 10, 20];
const dist = (m: number | null) => (m == null ? '' : m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`);
const km = (a: LatLng, b: LatLng) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6_371_000;
};

/** Yêu cầu cấp túi tem: chọn số túi và điểm lấy → quản trị duyệt, cấp lô → xem bản đồ, chỉ đường tới điểm lấy → quét kích hoạt. */
export function Bags() {
  const { nav } = useApp();
  const { data, err, reload } = useLoad(() => api<{ open: BagRequest | null; history: BagRequest[] }>('GET', '/reloop/v1/driver/bag-requests'), [], 10_000);
  const tags = useLoad(() => api<{ emptyCount: number }>('GET', '/reloop/v1/driver/tags'));
  const [me, setMe] = useState<LatLng | null>(null);
  const [points, setPoints] = useState<IssuePoint[] | null>(null);
  const [qty, setQty] = useState(10);
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState<string | null>(null);

  useEffect(() => {
    sdk.getLocation().catch(() => null).then(async (p) => {
      if (p) setMe(p);
      const r = await api<{ points: IssuePoint[] }>('GET', `/reloop/v1/driver/issue-points${p ? `?lat=${p.lat}&lng=${p.lng}` : ''}`);
      setPoints(r.points); setPick((cur) => cur ?? r.points[0]?.id ?? null);
    }).catch((e) => setE2(e.message));
  }, []);

  async function send() {
    if (!pick) return;
    setBusy(true); setE2(null);
    try { await api('POST', '/reloop/v1/driver/bag-requests', { quantity: qty, pointId: pick, note: note.trim() || undefined }); toast('Đã gửi yêu cầu cấp túi'); reload(); }
    catch (e: any) { setE2(e.message); } finally { setBusy(false); }
  }
  async function cancel(id: string) {
    if (!confirm('Hủy yêu cầu cấp túi này?')) return;
    try { await api('POST', `/reloop/v1/driver/bag-requests/${id}/cancel`); toast('Đã hủy yêu cầu'); reload(); } catch (e: any) { setE2(e.message); }
  }
  const go = (p: { lat: number; lng: number; name: string }) => sdk.openNavigation({ lat: p.lat, lng: p.lng, name: p.name }).catch(() => {});

  if (!data) return <Screen title="Yêu cầu cấp túi">{err ? <Err e={err} /> : <Spinner />}</Screen>;
  const open = data.open;
  const past = data.history.filter((r) => r.id !== open?.id);
  const chosen = points?.find((p) => p.id === pick) ?? null;

  return (
    <Screen title="Yêu cầu cấp túi">
      {open ? (
        <>
          <section className={`card bag-status ${open.status}`}>
            <div className="row between"><b>{open.code} · {open.approvedQty ?? open.quantity} túi</b><span className={`pill ${open.status === 'ready' ? 'pill-green' : 'pill-amber'}`}>{open.statusLabel}</span></div>
            {open.status === 'pending' && <span className="small muted">Quản trị ReLoop đang xem yêu cầu. Khi duyệt, lô túi được chuẩn bị sẵn tại điểm cấp và anh/chị nhận thông báo.</span>}
            {open.status === 'ready' && <span className="small">Lô <b className="code">{open.batchCode}</b> đang chờ tại <b>{open.point.name}</b>{open.readyUntil ? `, đến lấy trước ${new Date(open.readyUntil).toLocaleDateString('vi-VN')}` : ''}.</span>}
          </section>

          <ol className="timeline card">
            {[
              { t: 'Gửi yêu cầu', s: dt(open.createdAt), done: true },
              { t: 'Quản trị duyệt, cấp lô tem', s: open.reviewedAt ? dt(open.reviewedAt) : 'Đang chờ', done: open.status === 'ready' },
              { t: 'Đến điểm cấp nhận túi', s: `${open.point.name} · mở ${open.point.openHours}`, done: false },
              { t: 'Quét tem để kích hoạt túi', s: open.status === 'ready' ? `Đã kích hoạt ${open.activated}/${open.approvedQty}` : 'Sau khi nhận túi', done: false }
            ].map((x, i, arr) => {
              const cur = !x.done && (i === 0 || arr[i - 1].done);
              return <li key={x.t} className={x.done ? 'done' : cur ? 'current' : ''}><span className="dot" aria-hidden="true" /><span><b>{x.t}</b><span className="xs muted">{x.s}</span></span></li>;
            })}
          </ol>

          <MiniMap me={me} points={[{ ...open.point, distanceM: null }]} selected={open.point.id} />
          <section className="card">
            <b>{open.point.name}</b>
            <span className="small muted">{open.point.address}</span>
            <span className="xs muted">Mở {open.point.openHours}{me ? ` · cách ${dist(km(me, open.point))}` : ''}{open.point.phone ? ` · ĐT ${open.point.phone}` : ''}</span>
            <button className="btn btn-green" onClick={() => go(open.point)}>Chỉ đường tới điểm cấp</button>
          </section>
          {open.status === 'ready' && <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'd-tags' })}>Đã nhận túi · Quét kích hoạt</button>}
          {open.status === 'pending' && <button className="btn btn-outline-danger" onClick={() => cancel(open.id)}>Hủy yêu cầu</button>}
        </>
      ) : (
        <>
          <div className="alert-info">Còn <b>{tags.data?.emptyCount ?? '…'}</b> túi trống. Hết túi thì TTAP không ghép đơn kèm pin cho anh/chị.</div>
          <p className="label">Số túi cần cấp</p>
          <div className="grid3">
            {QTY.map((q) => <button key={q} className={`chip-btn ${qty === q ? 'on' : ''}`} aria-pressed={qty === q} onClick={() => setQty(q)}>{q} túi</button>)}
          </div>
          <p className="label">Chọn điểm lấy túi</p>
          {!points ? <Spinner /> : (
            <>
              <MiniMap me={me} points={points} selected={pick} onPick={setPick} />
              {points.map((p) => (
                <label key={p.id} className={`card point ${pick === p.id ? 'on' : ''}`}>
                  <input type="radio" name="point" checked={pick === p.id} onChange={() => setPick(p.id)} />
                  <span className="grow"><b>{p.name}</b><span className="xs muted">{p.address}</span><span className="xs muted">Mở {p.openHours}</span></span>
                  {p.distanceM != null && <b className="small">{dist(p.distanceM)}</b>}
                </label>
              ))}
            </>
          )}
          <label className="field"><span>Ghi chú (không bắt buộc)</span>
            <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: túi cũ đã đầy, cần lấy trong chiều nay" /></label>
          <Err e={e2} />
          <div className="bottom">
            <button className="btn btn-green" disabled={busy || !pick} onClick={send}>{busy ? 'Đang gửi…' : `Gửi yêu cầu ${qty} túi${chosen ? ` · ${chosen.name}` : ''}`}</button>
          </div>
        </>
      )}
      {open && <Err e={e2} />}

      {past.length > 0 && (
        <>
          <p className="section-title">Yêu cầu trước</p>
          {past.slice(0, 5).map((r) => (
            <div key={r.id} className="card tight">
              <div className="row between"><b>{r.code} · {r.approvedQty ?? r.quantity} túi</b><span className={`pill ${r.status === 'collected' ? 'pill-green' : r.status === 'rejected' ? 'pill-red' : 'pill-gray'}`}>{r.statusLabel}</span></div>
              <span className="xs muted">{r.point.name} · {dt(r.createdAt)}{r.batchCode ? ` · lô ${r.batchCode}` : ''}</span>
              {r.rejectReason && <span className="xs" style={{ color: 'var(--red)' }}>Lý do: {r.rejectReason}</span>}
            </div>
          ))}
        </>
      )}
    </Screen>
  );
}

// ---------- Bản đồ nhỏ (Leaflet + OpenStreetMap), tải khi cần ----------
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

export function MiniMap({ me, points, selected, onPick }: { me: LatLng | null; points: IssuePoint[]; selected: string | null; onPick?: (id: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const layer = useRef<any>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    loadLeaflet().then((L) => {
      if (!alive || !el.current || map.current) return;
      map.current = L.map(el.current, { zoomControl: false, attributionControl: true }).setView([10.776, 106.69], 13);
      map.current.attributionControl.setPrefix(false);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current);
      draw();
    }).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { draw(); }); // vẽ lại khi dữ liệu đổi

  function draw() {
    const L = window.L;
    if (!L || !map.current || !layer.current) return;
    layer.current.clearLayers();
    const bounds: [number, number][] = [];
    const sel = points.find((p) => p.id === selected);
    for (const p of points) {
      const on = p.id === selected;
      const m = L.circleMarker([p.lat, p.lng], { radius: on ? 11 : 8, color: '#fff', weight: 3, fillColor: on ? '#0E7A4F' : '#9AA8A1', fillOpacity: 1 })
        .bindTooltip(p.name, { permanent: on, direction: 'top', offset: [0, -10] }).addTo(layer.current);
      if (onPick) m.on('click', () => onPick(p.id));
      bounds.push([p.lat, p.lng]);
    }
    if (me) {
      L.circleMarker([me.lat, me.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563EB', fillOpacity: 1 }).bindTooltip('Anh/chị', { direction: 'bottom' }).addTo(layer.current);
      bounds.push([me.lat, me.lng]);
      if (sel) L.polyline([[me.lat, me.lng], [sel.lat, sel.lng]], { color: '#0E7A4F', weight: 3, dashArray: '6 6' }).addTo(layer.current);
    }
    const fit = sel && me ? [[me.lat, me.lng], [sel.lat, sel.lng]] : bounds;
    if (fit.length > 1) map.current.fitBounds(fit, { padding: [36, 36], maxZoom: 16 });
    else if (fit.length === 1) map.current.setView(fit[0], 16);
  }

  return (
    <div className="minimap" role="img" aria-label={`Bản đồ điểm cấp túi${selected ? `: ${points.find((p) => p.id === selected)?.name ?? ''}` : ''}`}>
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
      {failed && <span className="minimap-fail">Không tải được bản đồ (cần mạng tới unpkg.com và tile.openstreetmap.org). Bấm “Chỉ đường” để mở dẫn đường.</span>}
    </div>
  );
}
