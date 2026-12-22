import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** Địa chỉ API. Chạy trên điện thoại thật: tự dùng IP máy tính đang chạy Metro (cần chung Wi-Fi). */
function devHost(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.hostname;
  const hostUri = Constants.expoConfig?.hostUri ?? '';
  return hostUri.split(':')[0] || 'localhost';
}
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost()}:4000`;
export const MINIAPP_URL = process.env.EXPO_PUBLIC_MINIAPP_URL ?? `http://${devHost()}:5173`;

/** Vị trí dùng khi không lấy được GPS (Lê Lợi, Quận 1) */
export const FALLBACK_POSITION = { lat: 10.7747, lng: 106.7019 };

/** Bảng màu theo Figma (đồng bộ với miniapp ReLoop): nền sáng, xanh lá chủ đạo */
export const C = {
  bg: '#F4F7F5',
  white: '#FFFFFF',
  ink: '#10231A',
  muted: '#5B6B63',
  subtle: '#9AA8A1',
  line: '#E1E8E4',
  green: '#0E7A4F',
  greenDark: '#0A5C3B',
  greenSoft: '#E7F4EC',
  greenBg: '#F1F8F4',
  dark: '#0F2A1F',
  dark2: '#1B3D2F',
  lime: '#3DDC97',
  blue: '#475467',
  blueSoft: '#EEF1F4',
  red: '#C0362C',
  redSoft: '#FDF0EF',
  amber: '#B54708',
  amberSoft: '#FEF4E6'
};

export const money = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
