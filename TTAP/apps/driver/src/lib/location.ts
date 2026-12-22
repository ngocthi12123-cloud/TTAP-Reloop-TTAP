import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { FALLBACK_POSITION } from './config';

/** Lấy vị trí hiện tại; không được quyền hoặc quá 3 giây thì dùng vị trí mặc định. */
export async function currentPosition(fresh = false): Promise<{ lat: number; lng: number; fallback: boolean }> {
  if (Platform.OS === 'web') {
    if (!fresh || !navigator.geolocation) return { ...FALLBACK_POSITION, fallback: true };
    return new Promise((resolve) => navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, fallback: false }),
      () => resolve({ ...FALLBACK_POSITION, fallback: true }),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    ));
  }
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { ...FALLBACK_POSITION, fallback: true };
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: fresh ? Location.Accuracy.High : Location.Accuracy.Balanced }),
      new Promise<null>((r) => setTimeout(() => r(null), fresh ? 10000 : 3000))
    ]);
    if (!pos && fresh) return { ...FALLBACK_POSITION, fallback: true };
    if (!pos) {
      const last = await Location.getLastKnownPositionAsync();
      return last ? { lat: last.coords.latitude, lng: last.coords.longitude, fallback: false } : { ...FALLBACK_POSITION, fallback: true };
    }
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, fallback: false };
  } catch {
    return { ...FALLBACK_POSITION, fallback: true };
  }
}
