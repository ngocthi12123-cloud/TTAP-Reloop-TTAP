import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { veo } from './api';

/**
 * Gửi vị trí tài xế lên máy chủ khi đang trực tuyến: mỗi ~10 giây hoặc khi đi được ~30 m,
 * để TTAP ghép đơn theo đúng chỗ tài xế đang đứng (luật 2–3 km cho chuyến kèm pin).
 * Bản web không có GPS: không gửi, máy chủ giữ vị trí lần trước.
 */
let sub: Location.LocationSubscription | null = null;
let starting = false;
let generation = 0;
let last = { at: 0, lat: 0, lng: 0 };
let listener: ((p: { lat: number; lng: number }) => void) | null = null;

const meters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6_371_000;
};

export function onPosition(fn: ((p: { lat: number; lng: number }) => void) | null) { listener = fn; }

export async function startTracking() {
  if (Platform.OS === 'web' || sub || starting) return;
  const id = ++generation;
  starting = true;
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (id !== generation) return;
    if (perm.status !== 'granted') throw new Error('Chưa có quyền GPS. Máy chủ đang giữ vị trí đã lưu.');
    const next = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 }, (l) => {
      if (id !== generation) return;
      const p = { lat: l.coords.latitude, lng: l.coords.longitude };
      listener?.(p);
      const now = Date.now();
      if (now - last.at < 10_000 && meters(last, p) < 30) return;
      last = { at: now, ...p };
      veo('PATCH', '/veo/driver/location', p).catch(() => { if (id === generation) last.at = 0; });   // mất mạng: lần sau gửi lại
    });
    if (id === generation) sub = next; else next.remove();
  } finally { if (id === generation) starting = false; }
}

export function stopTracking() {
  generation++; starting = false;
  sub?.remove(); sub = null; last = { at: 0, lat: 0, lng: 0 };
}
