import { createVeoSdk, type HostContext } from '@veo/miniapp-sdk';
import { API_BASE } from './api';

/**
 * Khi mở miniapp trực tiếp trên trình duyệt (không qua app TTAP / TTAP Driver), dùng "app chủ giả lập"
 * để chạy thử. Thêm ?role=driver để vào chế độ tài xế (tài khoản Hùng 0901000001).
 *   ?role=driver&start=check&submissionId=<id>   mở thẳng màn kiểm tra khai báo
 *   ?entry=notice&at=dh01                         màn Thông báo lượt pin "Chờ ghép" (khách ở hẻm 107 Đào Duy Từ)
 * Chỉ dùng khi phát triển.
 */
const q = new URLSearchParams(location.search);
const ROLE: 'customer' | 'driver' = q.get('role') === 'driver' ? 'driver' : 'customer';
const DEV_PHONE = q.get('phone') ?? (ROLE === 'driver' ? '0901000001' : '0912345678');

/** Vị trí giả lập, đổi được trên thanh app chủ giả lập (chỉ dùng khi xem gợi ý, bước quét thùng sử dụng lựa chọn riêng) */
export const MOCK_PLACES = {
  pickup: { label: 'Điểm đón · 12 Lê Lợi', lat: 10.7745, lng: 106.7019 },
  bt03: { label: 'Cạnh thùng Landmark 81', lat: 10.79502, lng: 106.72182 },
  q101: { label: 'Cạnh thùng Lê Lợi', lat: 10.77462, lng: 106.70202 },
  far: { label: 'Cách thùng 300 m', lat: 10.7977, lng: 106.7218 },
  dh01: { label: 'Hẻm 107 Đào Duy Từ (thùng Q.10)', lat: 10.76014, lng: 106.66627 }
} as const;
export let mockPlace: keyof typeof MOCK_PLACES = (q.get('at') as keyof typeof MOCK_PLACES) ?? (ROLE === 'driver' ? 'bt03' : 'pickup');
export const setMockPlace = (p: keyof typeof MOCK_PLACES) => { mockPlace = p; };

async function veoCall(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API_BASE + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message ?? 'Lỗi app chủ giả lập');
  return json;
}

/** Chọn ảnh từ máy (giả lập camera). Hủy chọn → báo lỗi "cancelled". */
export function pickPhoto(): Promise<{ base64: string }> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.setAttribute('capture', 'environment');
    let done = false;
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return reject(Object.assign(new Error('Đã hủy chụp ảnh'), { code: 'cancelled' }));
      done = true;
      const img = new Image();
      img.onload = () => {
        // Nén về cạnh dài 1024 px, JPEG 0.7 để ảnh gửi lên < 300 KB
        const k = Math.min(1, 1024 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        resolve({ base64: c.toDataURL('image/jpeg', 0.7).split(',')[1] });
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error('Không đọc được ảnh'));
      img.src = URL.createObjectURL(f);
    };
    window.addEventListener('focus', () => setTimeout(() => { if (!done && !input.files?.length) reject(Object.assign(new Error('Đã hủy chụp ảnh'), { code: 'cancelled' })); }, 800), { once: true });
    input.click();
  });
}

const store = (k: string) => `reloop-dev:${DEV_PHONE}:${k}`;

const bridge = createVeoSdk({
  mock: {
    async getContext(): Promise<HostContext> {
      return {
        appId: 'reloop', role: ROLE, platform: 'web', locale: 'vi',
        entry: q.get('entry') === 'booking' ? 'booking' : q.get('entry') === 'notice' ? 'notice' : 'home',
        start: (q.get('start') as HostContext['start']) ?? undefined,
        pickup: { name: '12 Lê Lợi, Quận 1', lat: 10.7745, lng: 106.7019 },
        destination: ROLE === 'driver' ? { name: 'Landmark 81, Bình Thạnh', lat: 10.7949, lng: 106.7219 } : undefined,
        submissionId: q.get('submissionId') ?? undefined,
        safeAreaTop: 0
      };
    },
    async login() {
      await veoCall('POST', '/veo/auth/otp/request', undefined, { phone: DEV_PHONE });
      const { token } = await veoCall('POST', '/veo/auth/otp/verify', undefined, { phone: DEV_PHONE, code: '123456' });
      await veoCall('POST', '/veo/miniapps/reloop/grants', token);
      return veoCall('POST', '/veo/miniapps/reloop/link-token', token);
    },
    async getLocation({ fresh }) {
      if (fresh) return new Promise<{ lat: number; lng: number }>((resolve, reject) => {
        const fail = () => reject(new Error('Chưa có GPS. Hãy cho phép truy cập vị trí rồi thử lại.'));
        if (!navigator.geolocation) return fail();
        navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
          fail, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
      });
      const p = MOCK_PLACES[mockPlace]; return { lat: p.lat, lng: p.lng };
    },
    async showToast({ message }) { window.dispatchEvent(new CustomEvent('reloop-toast', { detail: message })); },
    takePhoto: () => pickPhoto(),
    async storageGet({ key }) { return { value: localStorage.getItem(store(key)) }; },
    async storageSet({ key, value }) { localStorage.setItem(store(key), value); },
    async storageRemove({ key }) { localStorage.removeItem(store(key)); },
    async storageKeys({ prefix }) {
      const p = store(prefix), keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith(p)) keys.push(k.slice(store('').length)); }
      return { keys };
    },
    async openNavigation({ lat, lng }) { window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, '_blank'); },
    async finish(result) { console.info('[finish]', result); alert('Đã ghi nhận. Bạn có thể quay lại TTAP.'); },
    async close() { console.info('[close]'); }
  }
});


// Trình duyệt dùng chung máy quét cho ba cách mở miniapp. Điện thoại dùng camera của TTAP.
export const sdk = {
  ...bridge,
  async scanQR(title: string, hint?: string, binOnly = false) {
    if (window.ReactNativeWebView) return bridge.scanQR(title, hint, binOnly);
    const { scanWeb } = await import('@reloop/qr-web');
    const { code } = await scanWeb(title, hint);
    return { code: binOnly ? code : code.toUpperCase() };
  }
};
