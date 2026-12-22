import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { unauthorized } from './errors.js';

/**
 * Ký bản tin giữa TTAP và ReLoop (NFR-13): HMAC-SHA256 trên
 * method, đường dẫn, thời điểm và thân bản tin. Bản tin quá 5 phút bị từ chối.
 */
export function signPartner(method: string, path: string, timestamp: string, body: string, secret = config.partnerSecret) {
  return createHmac('sha256', secret).update(`${method.toUpperCase()}\n${path}\n${timestamp}\n${body}`).digest('hex');
}

export function partnerHeaders(partnerId: string, method: string, path: string, body: string) {
  const ts = String(Date.now());
  return { 'x-partner-id': partnerId, 'x-timestamp': ts, 'x-signature': signPartner(method, path, ts, body) };
}

export function verifyPartner(req: FastifyRequest, expectedPartner: string) {
  const id = req.headers['x-partner-id'];
  const ts = String(req.headers['x-timestamp'] ?? '');
  const sig = String(req.headers['x-signature'] ?? '');
  if (id !== expectedPartner || !ts || !sig) throw unauthorized('Không xác thực được nguồn bản tin');
  if (Math.abs(Date.now() - Number(ts)) > 5 * 60_000) throw unauthorized('Bản tin đã quá hạn');
  const raw = (req as any).rawBody ?? '';
  const expected = signPartner(req.method, req.url, ts, raw);
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw unauthorized('Chữ ký bản tin không đúng');
}
