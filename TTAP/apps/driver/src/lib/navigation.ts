/**
 * Dẫn đường ngay trong TTAP Driver.
 * - Tìm tuyến bằng OSRM (dữ liệu OpenStreetMap), xin tối đa 3 tuyến thay thế, có từng bước rẽ.
 * - Theo dõi tiến độ: chiếu vị trí lên tuyến, tính quãng còn lại, bước rẽ kế tiếp.
 * - Phát hiện lệch tuyến để tìm đường mới.
 * Đặt EXPO_PUBLIC_ROUTING_URL để dùng máy chủ OSRM riêng (máy chủ công khai chỉ dành cho thử nghiệm).
 */
export type LatLng = { lat: number; lng: number };
export type Step = { lat: number; lng: number; idx: number; type: string; modifier?: string; name: string; exit?: number; text: string; icon: ManeuverIcon };
export type Route = { coords: [number, number][]; cum: number[]; distance: number; duration: number; steps: Step[]; summary: string };
export type ManeuverIcon = 'arrow-up' | 'arrow-left-top' | 'arrow-right-top' | 'arrow-top-left' | 'arrow-top-right' | 'arrow-u-left-top' | 'rotate-right' | 'flag-checkered' | 'call-split' | 'navigation';

const ROUTING = process.env.EXPO_PUBLIC_ROUTING_URL ?? 'https://router.project-osrm.org';
const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distM(a: LatLng, b: LatLng) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function bearing(a: LatLng, b: LatLng) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
/** Dịch một điểm đi d mét theo hướng brg (độ) */
export function move(p: LatLng, brg: number, d: number): LatLng {
  const k = d / R, t = rad(brg), la = rad(p.lat), lo = rad(p.lng);
  const la2 = Math.asin(Math.sin(la) * Math.cos(k) + Math.cos(la) * Math.sin(k) * Math.cos(t));
  const lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(k) * Math.cos(la), Math.cos(k) - Math.sin(la) * Math.sin(la2));
  return { lat: (la2 * 180) / Math.PI, lng: (lo2 * 180) / Math.PI };
}

const MOD: Record<string, string> = { left: 'trái', right: 'phải', 'slight left': 'chếch trái', 'slight right': 'chếch phải', 'sharp left': 'gắt sang trái', 'sharp right': 'gắt sang phải', straight: 'thẳng', uturn: 'quay đầu' };
function icon(type: string, mod?: string): ManeuverIcon {
  if (type === 'arrive') return 'flag-checkered';
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') return 'rotate-right';
  if (type === 'fork') return 'call-split';
  if (mod === 'uturn') return 'arrow-u-left-top';
  if (mod === 'left' || mod === 'sharp left') return 'arrow-left-top';
  if (mod === 'right' || mod === 'sharp right') return 'arrow-right-top';
  if (mod === 'slight left') return 'arrow-top-left';
  if (mod === 'slight right') return 'arrow-top-right';
  return type === 'depart' ? 'navigation' : 'arrow-up';
}
/** Câu hướng dẫn tiếng Việt từ bước rẽ của OSRM */
export function instruction(type: string, mod: string | undefined, name: string, exit?: number) {
  const road = name ? ` vào ${name}` : '';
  const on = name ? ` trên ${name}` : '';
  const m = mod ? MOD[mod] ?? mod : '';
  switch (type) {
    case 'depart': return `Xuất phát${on}`;
    case 'arrive': return 'Đã đến nơi';
    case 'roundabout': case 'rotary': return `Vào vòng xuyến, đi lối ra thứ ${exit ?? 1}${road}`;
    case 'roundabout turn': return `Ở vòng xuyến, rẽ ${m}${road}`;
    case 'fork': return `Ở ngã ba, đi ${m}${road}`;
    case 'merge': return `Nhập làn${road}`;
    case 'end of road': return `Cuối đường, rẽ ${m}${road}`;
    case 'on ramp': return `Lên đường dẫn${road}`;
    case 'off ramp': return `Rời đường dẫn${road}`;
    case 'new name': case 'continue': case 'notification':
      return mod && mod !== 'straight' ? `Đi ${m}${road}` : `Đi thẳng${on}`;
    default:
      if (mod === 'uturn') return `Quay đầu${on}`;
      if (mod === 'straight') return `Đi thẳng${on}`;
      return `Rẽ ${m}${road}`;
  }
}

export const fmtDist = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`);
export const fmtMin = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} phút` : `${Math.floor(s / 3600)} giờ ${Math.round((s % 3600) / 60)} phút`);

/** Tìm tuyến từ a tới b (tuyến đầu là nhanh nhất). Không gọi được máy chủ thì trả về đường thẳng. */
export async function fetchRoutes(a: LatLng, b: LatLng, alternatives = true): Promise<{ routes: Route[]; offline: boolean }> {
  const url = `${ROUTING}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?alternatives=${alternatives ? 3 : 'false'}&steps=true&overview=full&geometries=geojson`;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const j = await res.json();
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.message ?? 'Không tìm được đường');
    return { routes: j.routes.map(toRoute), offline: false };
  } catch {
    const coords: [number, number][] = [[a.lat, a.lng], [b.lat, b.lng]];
    const d = distM(a, b);
    return { offline: true, routes: [withCum({ coords, cum: [], distance: d, duration: d / 7, summary: 'Đường thẳng (mất kết nối máy chủ tìm đường)',
      steps: [{ lat: b.lat, lng: b.lng, idx: 1, type: 'arrive', name: '', text: 'Đã đến nơi', icon: 'flag-checkered' }] })] };
  } finally { clearTimeout(t); }
}

function withCum(r: Route): Route {
  const cum = [0];
  for (let i = 1; i < r.coords.length; i++) cum.push(cum[i - 1] + distM({ lat: r.coords[i - 1][0], lng: r.coords[i - 1][1] }, { lat: r.coords[i][0], lng: r.coords[i][1] }));
  return { ...r, cum };
}

function toRoute(r: any): Route {
  const coords: [number, number][] = r.geometry.coordinates.map((c: [number, number]) => [c[1], c[0]]);
  const base = withCum({ coords, cum: [], distance: r.distance, duration: r.duration, steps: [], summary: '' });
  const steps: Step[] = [];
  let from = 0;
  for (const leg of r.legs) for (const s of leg.steps) {
    const [lng, lat] = s.maneuver.location;
    // chỉ số điểm trên tuyến gần chỗ rẽ nhất (tìm tiến dần để không nhảy ngược)
    let best = from, bd = Infinity;
    for (let i = from; i < coords.length; i++) {
      const d = distM({ lat, lng }, { lat: coords[i][0], lng: coords[i][1] });
      if (d < bd) { bd = d; best = i; }
      if (d > bd + 300) break;
    }
    from = best;
    steps.push({ lat, lng, idx: best, type: s.maneuver.type, modifier: s.maneuver.modifier, name: s.name || s.ref || '', exit: s.maneuver.exit,
      text: instruction(s.maneuver.type, s.maneuver.modifier, s.name || s.ref || '', s.maneuver.exit), icon: icon(s.maneuver.type, s.maneuver.modifier) });
  }
  const names = [...new Set(steps.map((s) => s.name).filter(Boolean))].sort((x, y) => x.length - y.length);
  return { ...base, steps, summary: r.legs.map((l: any) => l.summary).filter(Boolean).join(', ') || names.slice(0, 2).join(', ') };
}

/** Chiếu vị trí lên tuyến: khoảng cách lệch, quãng đã đi, đoạn đang ở. */
export function project(route: Route, p: LatLng, hintIdx = 0) {
  let best = { off: Infinity, along: 0, seg: 0 };
  const kx = Math.cos(rad(p.lat)) * 111320, ky = 110540;
  const start = Math.max(0, hintIdx - 30);
  for (let i = start; i < route.coords.length - 1; i++) {
    const ax = (route.coords[i][1] - p.lng) * kx, ay = (route.coords[i][0] - p.lat) * ky;
    const bx = (route.coords[i + 1][1] - p.lng) * kx, by = (route.coords[i + 1][0] - p.lat) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, along: route.cum[i] + t * (route.cum[i + 1] - route.cum[i]), seg: i };
  }
  if (route.coords.length === 1) best = { off: distM(p, { lat: route.coords[0][0], lng: route.coords[0][1] }), along: 0, seg: 0 };
  return best;
}

/** Tiến độ trên tuyến: bước rẽ kế tiếp, quãng tới đó, quãng và thời gian còn lại. */
export function progress(route: Route, p: LatLng, hintIdx = 0) {
  const pr = project(route, p, hintIdx);
  const total = route.cum[route.cum.length - 1] || route.distance;
  const remaining = Math.max(0, total - pr.along);
  const next = route.steps.find((s) => s.type !== 'depart' && route.cum[s.idx] > pr.along + 5) ?? route.steps[route.steps.length - 1];
  const toNext = next ? Math.max(0, route.cum[next.idx] - pr.along) : remaining;
  const after = next ? route.steps[route.steps.indexOf(next) + 1] : undefined;
  return { ...pr, remaining, remainingSec: route.duration * (remaining / Math.max(1, total)), next, toNext, after };
}

/** Điểm nằm cách đầu tuyến d mét (dùng cho chế độ mô phỏng chạy xe) */
export function pointAt(route: Route, d: number): LatLng & { brg: number } {
  const c = route.coords, cum = route.cum;
  if (d <= 0 || c.length < 2) return { lat: c[0][0], lng: c[0][1], brg: c.length > 1 ? bearing({ lat: c[0][0], lng: c[0][1] }, { lat: c[1][0], lng: c[1][1] }) : 0 };
  let i = cum.findIndex((x) => x >= d);
  if (i <= 0) i = c.length - 1;
  const a = { lat: c[i - 1][0], lng: c[i - 1][1] }, b = { lat: c[i][0], lng: c[i][1] };
  const seg = cum[i] - cum[i - 1] || 1, t = Math.min(1, (d - cum[i - 1]) / seg);
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, brg: bearing(a, b) };
}

/** Nhãn cho các tuyến thay thế: nhanh nhất / ngắn nhất */
export function routeTags(routes: Route[]) {
  const fastest = routes.reduce((a, r, i) => (r.duration < routes[a].duration ? i : a), 0);
  const shortest = routes.reduce((a, r, i) => (r.distance < routes[a].distance ? i : a), 0);
  return routes.map((_, i) => [i === fastest ? 'Nhanh nhất' : '', i === shortest ? 'Ngắn nhất' : ''].filter(Boolean).join(' · '));
}
