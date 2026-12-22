import { API_URL } from './config';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
}
export const isNetworkError = (e: unknown) => e instanceof ApiError && e.code === 'network';

let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };

/** API của nền tảng TTAP. Các chức năng ReLoop chạy trong miniapp, dùng phiên riêng do miniapp tự liên kết. */
export async function veo<T = any>(method: string, path: string, body?: unknown, authToken: string | null = token): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), method === 'GET' ? 10000 : 20000);
  let res: Response;
  let receivedStatus = 0;
  let json: any;
  try {
    res = await fetch(API_URL + path, {
      method, signal: controller.signal,
      headers: { ...(authToken ? { authorization: `Bearer ${authToken}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    receivedStatus = res.status;
    const raw = await res.text();
    json = raw ? JSON.parse(raw) : null;
    if (json == null && res.status !== 204) throw new Error('empty');
  } catch {
    if (method === 'GET' && path === '/veo/me') {
      const cause = controller.signal.aborted ? 'timeout' : receivedStatus ? 'invalid' : 'unreachable';
      throw new ApiError(0, 'network', controller.signal.aborted
        ? 'Máy chủ phản hồi chậm. Vui lòng thử lại.'
        : 'Không nhận được thông tin tài khoản. Vui lòng thử lại.', { cause, receivedStatus });
    }
    const hint = controller.signal.aborted ? 'Máy chủ phản hồi chậm.' : 'Chưa nhận được phản hồi từ máy chủ.';
    throw new ApiError(0, 'network', hint + (method === 'GET'
      ? ' Kiểm tra mạng rồi thử lại.' : ' Kiểm tra trạng thái trước khi thao tác lại.'));
  } finally { clearTimeout(timeout); }
  if (!res.ok) throw new ApiError(res.status, json?.code ?? 'error', json?.message ?? 'Có lỗi xảy ra', json?.details);
  return json as T;
}

// ---- Kiểu dữ liệu ----
export type Point = { name: string; lat: number; lng: number };
export type Battery = {
  id: string; code: string; status: string; statusLabel: string;
  items: { batteryTypeId: string; typeName: string; quantity: number }[];
  totalCount: number; estimatedGrams: number; qrCode: string | null;
};
export type DriverTrip = {
  id: string; code: string; status: 'searching' | 'assigned' | 'arrived' | 'in_progress' | 'completed' | 'cancelled';
  vehicleName: string; pickup: Point; dropoff: Point; distanceKm: number; fare: number;
  discount: number; total: number; paymentMethod: 'cash' | 'transfer'; paid: boolean;
  customer: { name: string; phoneMasked: string };
  hasBattery: boolean; battery: Battery | null; unreadMessages?: number;
};
export type ServerOffer = { offerId: string; trip: DriverTrip; expiresAtMs: number };
export type OffersResponse = { serverNowMs: number; ttlMs: number; offers: ServerOffer[] };
export type Offer = ServerOffer & { deadline: number; ttlMs: number };
export type User = { id: string; name: string; phone: string; role: 'customer' | 'driver'; vehicleType?: string; vehicleName?: string; plate?: string; rating?: number; online?: boolean; lat?: number | null; lng?: number | null;
  email?: string | null; driverStatus?: 'pending' | 'active' | 'rejected'; reviewNote?: string | null; documents?: string[]; profile?: { submittedAt?: string; areas?: string[] } | null };

export const kg = (g: number) => `${(g / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} kg`;
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
