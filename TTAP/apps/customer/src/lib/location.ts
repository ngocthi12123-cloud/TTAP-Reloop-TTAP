import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { api, type Place, type Point } from './api';
import { storage } from './storage';

/**
 * Vị trí hiện tại của khách. Không có quyền / không có GPS (bản web, máy ảo) thì trả null để app dùng điểm đón mặc định.
 */
export async function myPosition(fresh = false): Promise<{ lat: number; lng: number } | null> {
  try {
    if (Platform.OS === 'web') {
      if (!navigator.geolocation) return null;
      return await new Promise((resolve) => navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve(null), { timeout: fresh ? 10000 : 5000, maximumAge: fresh ? 0 : 60_000, enableHighAccuracy: fresh }));
    }
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return null;
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((r) => setTimeout(() => r(null), fresh ? 10000 : 5000))
    ]);
    const c = pos?.coords ?? (fresh ? null : (await Location.getLastKnownPositionAsync())?.coords);
    return c ? { lat: c.latitude, lng: c.longitude } : null;
  } catch { return null; }
}

/** Tọa độ → địa chỉ để hiện cho khách */
export async function addressOf(lat: number, lng: number): Promise<Place> {
  return (await api<{ place: Place }>('GET', `/veo/places/reverse?lat=${lat}&lng=${lng}`)).place;
}

export const label = (p: Place) => (p.address && p.address !== p.name ? `${p.name}, ${p.address}` : p.name);

// ---- Địa điểm đã lưu (Nhà, Công ty) – lưu trên máy ----
export type Saved = { home?: Point; work?: Point };
const KEY = 'veo.saved-places';
export async function getSaved(): Promise<Saved> { try { return JSON.parse((await storage.get(KEY)) ?? '{}'); } catch { return {}; } }
export async function setSaved(kind: 'home' | 'work', p: Point | null) {
  const s = await getSaved();
  if (p) s[kind] = p; else delete s[kind];
  await storage.set(KEY, JSON.stringify(s));
}
