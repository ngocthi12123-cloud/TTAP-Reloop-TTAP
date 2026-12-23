import { API_URL } from './config';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
}

let token: string | null = null;
export const setApiToken = (t: string | null) => { token = t; };

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), method === 'GET' ? 10000 : 20000);
  let res: Response;
  let receivedStatus = 0;
  let json: any;
  try {
    res = await fetch(API_URL + path, {
      method, signal: controller.signal,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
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
export type Place = Point & { id: string; address: string; source?: 'popular' | 'map' };
export type User = { id: string; name: string; phone: string; email?: string | null; role: 'customer' | 'driver' };
export type FareOption = { vehicleType: 'bike' | 'car4' | 'car7'; name: string; note: string; fare: number };
export type Trip = {
  id: string; code: string; status: 'searching' | 'assigned' | 'arrived' | 'in_progress' | 'completed' | 'cancelled' | 'no_driver';
  vehicleType: string; vehicleName: string; pickup: Point; dropoff: Point; distanceKm: number; fare: number; createdAt: string;
  discount: number; total: number; promoCode: string | null; paymentMethod: 'cash' | 'transfer'; paid: boolean; refundStatus?: 'pending' | 'reversed' | null;
  hasBattery: boolean;
  batterySyncPending?: boolean;
  battery: null | { submissionId: string; code: string; status: string; statusLabel: string; totalCount: number; estimatedGrams: number; qrCode: string | null };
  /** Tài xế chuyến này không nhận pin: lượt gửi về "Chờ ghép", tự gửi kèm lần đặt xe sau */
  batteryHeld?: null | { submissionId: string; code: string | null; reason: string; at: string };
  /** 1 = tài xế ReLoop trong bán kính 2–3 km, 2 = tài xế gần nhất còn lại */
  dispatchPriority?: 1 | 2 | null;
  unreadMessages?: number;
  driver: null | { name: string; vehicleName: string; plate: string; rating: number; lat: number | null; lng: number | null };
};
/** Lượt pin "Chờ ghép" của khách (tài xế chuyến trước không nhận) */
export type HeldBattery = { submissionId: string; code: string; totalCount: number; estimatedGrams: number; estimatedPoints: number; heldReason: string | null; heldAt: string | null };
export type Promo = { vehicleScope: 'all' | 'bike' | 'car'; code: string; title: string; discountVnd: number | null; discountPct: number | null; maxVnd: number | null; validTo: string; source: string };
export type Payment = {
  tripId: string; code: string; method: 'cash' | 'transfer'; amount: number; paid: boolean; paidAt: string | null; status: Trip['status']; refundStatus?: 'pending' | 'reversed' | null; canSimulate: boolean; unavailable?: boolean;
  vietqr: null | { demo: boolean; payload: string; bankName: string; account: string; accountName: string; amount: number; memo: string };
};
/** Số tiền giảm của mã (giống cách máy chủ tính) */
export const promoDiscount = (p: Promo, fare: number) => Math.min(fare, p.discountVnd ?? Math.min(Math.round((fare * (p.discountPct ?? 0)) / 100), p.maxVnd ?? fare));
export type Notification = { id: string; source: string; title: string; body: string; createdAt: string; data?: Record<string, any> | null };

export const money = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
export const kg = (g: number) => (g / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
