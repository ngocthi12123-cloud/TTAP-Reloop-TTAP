import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Địa chỉ API và miniapp.
 * - Đặt EXPO_PUBLIC_API_URL / EXPO_PUBLIC_MINIAPP_URL khi build.
 * - Khi chạy `expo start` trên điện thoại thật, mặc định dùng IP máy tính đang chạy Metro
 *   (điện thoại và máy tính cần chung mạng Wi-Fi).
 */
function devHost(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.hostname;
  const hostUri = Constants.expoConfig?.hostUri ?? '';
  return hostUri.split(':')[0] || 'localhost';
}

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost()}:4000`;
export const MINIAPP_URL = process.env.EXPO_PUBLIC_MINIAPP_URL ?? `http://${devHost()}:5173`;

export const COLORS = {
  // Bảng màu theo Figma (đồng bộ với TTAP Driver và miniapp ReLoop)
  indigo: '#0E7A4F',
  indigoSoft: '#E7F4EC',
  lime: '#3DDC97',
  green: '#0E7A4F',
  greenDark: '#0A5C3B',
  greenSoft: '#E7F4EC',
  greenBg: '#F1F8F4',
  dark: '#0F2A1F',
  ink: '#10231A',
  muted: '#5B6B63',
  subtle: '#9AA8A1',
  line: '#E1E8E4',
  bg: '#F4F7F5',
  blue: '#475467',
  blueSoft: '#EEF1F4',
  amber: '#B54708',
  amberSoft: '#FEF4E6',
  red: '#C0362C',
  redSoft: '#FDF0EF',
  white: '#FFFFFF'
};
