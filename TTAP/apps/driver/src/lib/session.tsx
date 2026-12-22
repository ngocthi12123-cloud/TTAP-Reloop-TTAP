import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, setToken, veo, type User } from './api';
import { miniStorage } from './miniStorage';
import { storage } from './storage';
import { stopTracking } from './tracker';

import { Pressable, Text, View } from 'react-native';

const KEY = 'veo.driver.session';

type Session = {
  ready: boolean;
  user: User | null;
  login: (veoToken: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
};
const Ctx = createContext<Session | null>(null);

function restoreHint(e: unknown, reading: boolean): string {
  if (reading) return 'Thiết bị không đọc được phiên đã lưu. Hãy mở khóa điện thoại rồi thử lại. (Lưu trữ)';
  if (!(e instanceof ApiError)) return 'Đã xảy ra lỗi khi xử lý thông tin tài khoản. Hãy thử lại. (Xử lý)';
  if (e.status === 0) {
    if (e.details?.cause === 'timeout') return 'Máy chủ chưa trả lời sau 10 giây. Kiểm tra mạng rồi thử lại. (Hết thời gian)';
    if (e.details?.cause === 'invalid') return 'Phản hồi không đúng định dạng của TTAP. Kiểm tra đường truyền tới máy chủ. (HTTP ' + e.details.receivedStatus + ')';
    return 'Ứng dụng chưa nhận được phản hồi. Kiểm tra quyền dùng mạng của Expo Go hoặc đổi mạng rồi thử lại. (Kết nối)';
  }
  if (e.status === 200 && e.code === 'missing_user') return 'Máy chủ không tìm thấy tài khoản của phiên này. Bạn có thể đăng nhập lại. (HTTP 200)';
  if (e.status === 200 && e.code === 'bad_profile') return 'Máy chủ trả về thông tin tài khoản chưa đầy đủ. (HTTP 200)';
  if (e.status >= 500) return 'Máy chủ chưa xử lý được yêu cầu lấy tài khoản. Hãy thử lại sau. (HTTP ' + e.status + ')';
  return 'Chưa tải được tài khoản từ máy chủ. (HTTP ' + e.status + ')';
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [retry, setRetry] = useState(0);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);

  const refreshUser = useCallback(async () => { setUser((await veo<{ user: User }>('GET', '/veo/me')).user); }, []);

  const login = useCallback(async (veoToken: string) => {
    setToken(null);
    const me = (await veo<{ user: User }>('GET', '/veo/me', undefined, veoToken)).user;
    if (!me?.id) throw new Error('Không tải được hồ sơ. Hãy thử đăng nhập lại.');
    if (me.role !== 'driver') throw new Error('Tài khoản này là khách hàng. Hãy dùng app TTAP.');
    await storage.set(KEY, veoToken);
    setToken(veoToken);
    setUser(me);
  }, []);

  const logout = useCallback(async () => {
    stopTracking();
    try { await veo('PATCH', '/veo/driver/status', { online: false }); } catch { /* bỏ qua */ }
    setToken(null);
    await storage.del(KEY);
    await miniStorage.clear('reloop');   // không để lại dữ liệu miniapp của tài khoản cũ trên máy
    setUser(null);
  }, []);

  useEffect(() => {
    let current = true;
    async function restore() {
      let reading = true;
      try {
        const saved = await storage.get(KEY);
        if (!current) return;
        reading = false;
        if (saved) {
          setToken(saved);
          const readProfile = () => veo<{ user: User | null }>('GET', '/veo/me');
          // Chỉ thử lại lần đọc hồ sơ, không gửi lại lệnh đặt xe hoặc cân pin.
          const profile = await readProfile().catch(async (e: unknown) => {
            if (!current || !(e instanceof ApiError)) throw e;
            const status = e.status || e.details?.receivedStatus;
            if (e.details?.cause !== 'unreachable' && ![502, 503, 504].includes(status)) throw e;
            await new Promise(resolve => setTimeout(resolve, 900));
            if (!current) throw e;
            return readProfile();
          });
          if (!current) return;
          const me = profile?.user;
          if (me === null) throw new ApiError(200, 'missing_user', 'Không tìm thấy tài khoản.');
          if (!me?.id || (me.role !== 'customer' && me.role !== 'driver')) {
            throw new ApiError(200, 'bad_profile', 'Thiếu thông tin tài khoản.');
          }
          if (me.role !== 'driver') throw new ApiError(403, 'wrong_role', 'Sai loại tài khoản');
          setUser(me);
        }
      } catch (e) {
        if (!current) return;
        setToken(null);
        if (!reading && e instanceof ApiError && (
          (e.status === 401 && e.code === 'unauthorized') ||
          (e.status === 403 && (e.code === 'forbidden' || e.code === 'wrong_role'))
        )) {
          await storage.del(KEY).catch(() => {});
        } else {
          // Mất kết nối không làm mất phiên hay dữ liệu đang chờ đồng bộ.
          setRestoreError(restoreHint(e, reading));
          return;
        }
      }
      if (current) setReady(true);
    }
    void restore();
    return () => { current = false; };
  }, [retry]);

  const value = useMemo(() => ({ ready, user, login, logout, refreshUser }), [ready, user, login, logout, refreshUser]);
  if (restoreError) return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 26, gap: 16, backgroundColor: '#F4F7F5' }}>
      <Text accessibilityRole="header" style={{ color: '#19382B', fontWeight: '800', fontSize: 21 }}>Chưa thể khôi phục phiên</Text>
      <Text style={{ color: '#385646', lineHeight: 22 }}>{restoreError}</Text>
      <Pressable accessibilityRole="button" onPress={() => { setRestoreError(null); setRetry(n => n + 1); }}
        style={{ backgroundColor: '#0E7A4F', borderRadius: 14, alignItems: 'center', padding: 16 }}>
        <Text style={{ color: 'white', fontWeight: '700' }}>Thử kết nối lại</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => {
        setToken(null);
        setUser(null);
        setRestoreError(null);
        setReady(true);
      }} style={{ borderColor: '#0E7A4F', borderWidth: 1, borderRadius: 14, alignItems: 'center', padding: 15 }}>
        <Text style={{ color: '#0E7A4F', fontWeight: '700' }}>Đăng nhập lại</Text>
      </Pressable>
    </View>
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider missing');
  return s;
}
