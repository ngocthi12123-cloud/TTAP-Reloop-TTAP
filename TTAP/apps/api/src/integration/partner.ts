import type { FastifyInstance } from 'fastify';
import { partnerHeaders } from '../lib/hmac.js';
import { AppError } from '../lib/errors.js';

export type PartnerResponse<T = any> = { status: number; body: T };

/**
 * Gọi API của bên đối tác (TTAP → ReLoop hoặc ReLoop → TTAP) với bản tin đã ký.
 * - Có baseUrl: gọi HTTP thật (hai dịch vụ tách rời).
 * - Không có baseUrl: hai bên chạy chung tiến trình, gọi qua app.inject nhưng vẫn đi đúng
 *   đường HTTP, kiểm tra chữ ký và dữ liệu như khi tách rời.
 */
export function partnerClient(app: FastifyInstance, partnerId: string, baseUrl: string) {
  return async function call<T = any>(method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown): Promise<PartnerResponse<T>> {
    const body = payload === undefined ? '' : JSON.stringify(payload);
    const headers: Record<string, string> = { ...partnerHeaders(partnerId, method, path, body) };
    if (body) headers['content-type'] = 'application/json';
    if (!baseUrl) {
      const res = await app.inject({ method, url: path, headers, payload: body || undefined });
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
    }
    const res = await fetch(baseUrl + path, { method, headers, body: body || undefined, signal: AbortSignal.timeout(5000) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

export function ensureOk<T>(r: PartnerResponse<T>, what: string): T {
  if (r.status >= 400) {
    const b: any = r.body ?? {};
    throw new AppError(r.status === 401 ? 502 : r.status, b.code ?? 'partner_error', b.message ?? `Lỗi khi gọi ${what}`);
  }
  return r.body;
}
