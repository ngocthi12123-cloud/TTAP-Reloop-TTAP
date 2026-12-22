// Gọi API quản trị TTAP (/veo/admin). Token giữ trong sessionStorage: đóng tab là hết phiên.
const q = new URLSearchParams(location.search);
export const API_BASE: string = q.get('api') ?? (import.meta.env.VITE_API_URL as string | undefined) ?? `${location.protocol}//${location.hostname}:4000`;
const PREFIX = '/veo/admin';
const KEY = 'veo.admin.token';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

let onExpired: (() => void) | null = null;
export const setOnExpired = (fn: () => void) => { onExpired = fn; };
export const token = { get: () => sessionStorage.getItem(KEY), set: (t: string | null) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY)) };

async function raw(method: string, path: string, body?: unknown): Promise<Response> {
  const t = token.get();
  try {
    return await fetch(API_BASE + PREFIX + path, {
      method,
      headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError(0, 'network', `Không kết nối được máy chủ TTAP (${API_BASE}).`);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await raw(method, path, body);
  const json = await res.json().catch(() => null);
  if (res.status === 401 && token.get() && path !== '/login') { token.set(null); onExpired?.(); }
  if (!res.ok) throw new ApiError(res.status, json?.code ?? 'error', json?.message ?? 'Có lỗi xảy ra');
  return json as T;
}

/** Tải ảnh kèm token (ảnh giấy tờ lưu mã hóa) */
export async function blob(path: string): Promise<Blob> {
  const res = await raw('GET', path);
  if (!res.ok) { const j = await res.json().catch(() => null); throw new ApiError(res.status, j?.code ?? 'error', j?.message ?? 'Không tải được ảnh'); }
  return res.blob();
}

export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: '2-digit' }) : '—');
