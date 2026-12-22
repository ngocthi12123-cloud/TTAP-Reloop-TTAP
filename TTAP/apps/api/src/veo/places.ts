/**
 * Tìm địa điểm cho app khách.
 * - Địa điểm phổ biến (danh sách mẫu ở TP.HCM) luôn có, kể cả khi mất mạng.
 * - Địa chỉ bất kỳ: dịch vụ tìm địa chỉ Photon (dữ liệu OpenStreetMap, hỗ trợ gõ tới đâu gợi ý tới đó).
 *   Gọi từ máy chủ, có bộ nhớ đệm 10 phút và giới hạn tối đa 5 yêu cầu/giây để tôn trọng dịch vụ công cộng.
 * Đặt GEOCODER_URL để dùng máy chủ Photon riêng; đặt GEOCODER_URL=off để chỉ dùng danh sách mẫu.
 */
export type Place = { id: string; name: string; address: string; lat: number; lng: number; source: 'popular' | 'map' };

export const PLACES: Place[] = [
  { id: 'lm81', name: 'Landmark 81', address: '720A Điện Biên Phủ, Bình Thạnh', lat: 10.795, lng: 106.7218, source: 'popular' },
  { id: 'leloi12', name: '12 Lê Lợi', address: 'Bến Nghé, Quận 1', lat: 10.7745, lng: 106.7019, source: 'popular' },
  { id: 'ddt107', name: 'Hẻm 107 Đào Duy Từ', address: 'Phường Diên Hồng (P.5, Quận 10 cũ) · có thùng ReLoop', lat: 10.76012, lng: 106.66625, source: 'popular' },
  { id: 'hlpd', name: 'Him Lam Phú Đông', address: 'Dĩ An, Bình Dương · giáp Thủ Đức', lat: 10.86715, lng: 106.75500, source: 'popular' },
  { id: 'td01', name: '47 Đường C', address: 'Him Lam Phú Đông, Dĩ An, Bình Dương · có thùng ReLoop', lat: 10.8673586, lng: 106.7547046, source: 'popular' },
  { id: 'tsn', name: 'Sân bay Tân Sơn Nhất', address: 'Trường Sơn, Tân Bình', lat: 10.8185, lng: 106.6588, source: 'popular' },
  { id: 'benthanh', name: 'Chợ Bến Thành', address: 'Lê Lợi, Quận 1', lat: 10.7725, lng: 106.698, source: 'popular' },
  { id: 'ducba', name: 'Nhà thờ Đức Bà', address: '01 Công xã Paris, Quận 1', lat: 10.7798, lng: 106.699, source: 'popular' },
  { id: 'bitexco', name: 'Bitexco Financial Tower', address: '2 Hải Triều, Quận 1', lat: 10.7716, lng: 106.7044, source: 'popular' },
  { id: 'tcv', name: 'Thảo Cầm Viên', address: '2 Nguyễn Bỉnh Khiêm, Quận 1', lat: 10.7875, lng: 106.7053, source: 'popular' },
  { id: 'bk', name: 'Đại học Bách Khoa', address: '268 Lý Thường Kiệt, Quận 10', lat: 10.7724, lng: 106.6579, source: 'popular' },
  { id: 'crescent', name: 'Crescent Mall', address: '101 Tôn Dật Tiên, Quận 7', lat: 10.7292, lng: 106.7189, source: 'popular' },
  { id: 'shtp', name: 'Khu Công nghệ cao', address: 'Xa lộ Hà Nội, TP. Thủ Đức', lat: 10.8411, lng: 106.81, source: 'popular' }
];

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const GEOCODER = (process.env.GEOCODER_URL ?? (process.env.VITEST ? 'off' : 'https://photon.komoot.io')).replace(/\/$/, '');
const VN_BBOX = '102.1,8.2,109.6,23.4';
const UA = 'VeoReLoop/1.0 (student project; ReLoop Battery)';

const cache = new Map<string, { at: number; value: unknown }>();
let windowStart = 0, inWindow = 0;
async function getJson(url: string): Promise<any | null> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const now = Date.now();
  if (now - windowStart > 1000) { windowStart = now; inWindow = 0; }
  if (++inWindow > 5) return null;                       // quá 5 yêu cầu/giây: tạm chỉ trả danh sách mẫu
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3500);
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const value = await res.json();
    cache.set(url, { at: Date.now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    return value;
  } catch { return null; }
}

/** Ghép địa chỉ tiếng Việt từ thuộc tính OSM của Photon */
function toPlace(f: any): Place | null {
  const p = f?.properties ?? {};
  const [lng, lat] = f?.geometry?.coordinates ?? [];
  if (typeof lat !== 'number' || p.countrycode && p.countrycode !== 'VN') return null;
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name || street || p.district || p.city || 'Địa điểm';
  const parts = [p.name && street ? street : '', p.locality, p.district, p.city ?? p.county, p.state].filter((x, i, a) => x && x !== name && a.indexOf(x) === i);
  return { id: `osm:${p.osm_type ?? ''}${p.osm_id ?? `${lat},${lng}`}`, name, address: parts.slice(0, 3).join(', ') || 'Việt Nam', lat, lng, source: 'map' };
}

export async function searchPlaces(q: string, near?: { lat: number; lng: number }): Promise<Place[]> {
  const k = fold(q.trim()).replace(/[,\s]+/g, ' ');
  const local = k ? PLACES.filter((p) => fold(`${p.name} ${p.address}`).replace(/[,\s]+/g, ' ').includes(k)) : PLACES.slice(0, 5);
  if (k.length < 2 || GEOCODER === 'off') return local;
  const bias = near ? `&lat=${near.lat}&lon=${near.lng}` : '&lat=10.7769&lon=106.7009';
  const j = await getJson(`${GEOCODER}/api/?q=${encodeURIComponent(q.trim())}&limit=8&bbox=${VN_BBOX}${bias}`);
  const remote = ((j?.features ?? []) as any[]).map(toPlace).filter((p): p is Place => !!p);
  const seen = new Set(local.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`));
  return [...local, ...remote.filter((p) => !seen.has(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`))].slice(0, 12);
}

/** Đổi tọa độ thành địa chỉ (dùng cho "Vị trí hiện tại" và ghim trên bản đồ) */
export async function reversePlace(lat: number, lng: number): Promise<Place> {
  // Hai điểm cách nhau khoảng 40 m. Dùng nhãn gần nhất và giữ tọa độ do khách chọn.
  const d2 = (p: Place) => (p.lat - lat) ** 2 + (p.lng - lng) ** 2;
  const near = PLACES.filter((p) => Math.abs(p.lat - lat) < 0.0004 && Math.abs(p.lng - lng) < 0.0004)
    .sort((a, b) => d2(a) - d2(b))[0];
  if (near) return { ...near, lat, lng };
  if (GEOCODER !== 'off') {
    const j = await getJson(`${GEOCODER}/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&limit=1`);
    const p = toPlace(j?.features?.[0]);
    if (p) return { ...p, lat, lng };
  }
  return { id: `pin:${lat.toFixed(5)},${lng.toFixed(5)}`, name: 'Vị trí đã ghim', address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, source: 'map' };
}
