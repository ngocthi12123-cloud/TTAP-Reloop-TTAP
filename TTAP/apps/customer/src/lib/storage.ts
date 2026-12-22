import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * Lưu dữ liệu trên máy tài xế. Điện thoại: SecureStore (mã hóa, NFR-17).
 * Bản web (chỉ để chạy thử): localStorage.
 */
export const storage = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === 'web') { try { return localStorage.getItem(key); } catch { return null; } }
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string) {
    if (Platform.OS === 'web') { try { localStorage.setItem(key, value); } catch { /* bỏ qua */ } return; }
    await SecureStore.setItemAsync(key, value);
  },
  async del(key: string) {
    if (Platform.OS === 'web') { try { localStorage.removeItem(key); } catch { /* bỏ qua */ } return; }
    await SecureStore.deleteItemAsync(key);
  }
};
