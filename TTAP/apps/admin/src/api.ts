// Gọi API quản trị ReLoop. Token phiên giữ trong sessionStorage: đóng tab là hết phiên (NFR-19).
const q = new URLSearchParams(location.search);
export const API_BASE: string = q.get('api') ?? (import.meta.env.VITE_API_URL as string | undefined) ?? `${location.protocol}//${location.hostname}:4000`;
const PREFIX = '/reloop/v1/admin';
const KEY = 'reloop.admin.token';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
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
    throw new ApiError(0, 'network', `Không kết nối được máy chủ ReLoop (${API_BASE}).`);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await raw(method, path, body);
  const json = await res.json().catch(() => null);
  if (res.status === 401 && token.get() && !path.startsWith('/login')) { token.set(null); onExpired?.(); }
  if (!res.ok) throw new ApiError(res.status, json?.code ?? 'error', json?.message ?? 'Có lỗi xảy ra', json?.details);
  return json as T;
}

/** Tải tệp kèm token (ảnh mã hóa, CSV) */
export async function blob(path: string): Promise<Blob> {
  const res = await raw('GET', path);
  if (!res.ok) { const j = await res.json().catch(() => null); throw new ApiError(res.status, j?.code ?? 'error', j?.message ?? 'Không tải được tệp'); }
  return res.blob();
}

export const vnd = (n: number) => `${Math.round(n ?? 0).toLocaleString('vi-VN')}đ`;
export const kg = (g: number | null | undefined) => (g == null ? '—' : `${(g / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} kg`);
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: '2-digit' }) : '—');
/** ReLoop chỉ biết mã tài khoản TTAP, không biết tên (tối thiểu dữ liệu). Hiện mã rút gọn. */
export const who = (ext?: string | null, role: 'TX' | 'KH' = 'TX') => (ext ? `${role}-${ext.replace(/-/g, '').slice(-6).toUpperCase()}` : '—');

/** Nhãn người/thiết bị thực hiện trong nhật ký: "driver:<uuid>" → "Tài xế TX-…", "bin:BIN-BT03" → "Thùng BIN-BT03" */
export function actorLabel(actor: string) {
  const [kind, id = ''] = actor.split(':');
  const short = id.replace(/-/g, '').slice(-6).toUpperCase();
  switch (kind) {
    case 'customer': return `Khách KH-${short}`;
    case 'driver': return `Tài xế TX-${short}`;
    case 'admin': return `Quản trị ${short}`;
    case 'bin': return `Thùng ${id}`;
    case 'partner': return id === 'veo' ? 'TTAP (đối tác)' : `Đối tác ${id}`;
    case 'system': return 'Hệ thống';
    default: return actor;
  }
}
