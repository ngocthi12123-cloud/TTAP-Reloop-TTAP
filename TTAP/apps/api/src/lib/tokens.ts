import { SignJWT, jwtVerify } from 'jose';
import type { FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { unauthorized, forbidden } from './errors.js';

const enc = (s: string) => new TextEncoder().encode(s);

export type VeoRole = 'customer' | 'driver';
export type VeoClaims = { sub: string; role: VeoRole };
export type LinkClaims = { sub: string; role: VeoRole; app: string };
export type ReloopRole = 'customer' | 'driver' | 'admin';
export type ReloopClaims = { sub: string; role: ReloopRole; ext?: string; sid?: string };

// ---- Phiên app TTAP ----
export async function signVeoToken(c: VeoClaims) {
  return new SignJWT({ role: c.role }).setProtectedHeader({ alg: 'HS256' }).setSubject(c.sub)
    .setIssuer('veo').setAudience('veo').setIssuedAt().setExpirationTime('7d').sign(enc(config.veoJwtSecret));
}

// ---- Phiên web quản trị TTAP (nhân viên vận hành): audience riêng, không dùng lẫn với phiên app khách / tài xế ----
export async function signVeoStaffToken(staffId: string) {
  return new SignJWT({ role: 'staff' }).setProtectedHeader({ alg: 'HS256' }).setSubject(staffId)
    .setIssuer('veo').setAudience('veo-admin').setIssuedAt().setExpirationTime('8h').sign(enc(config.veoJwtSecret));
}
export async function requireVeoStaff(req: FastifyRequest): Promise<{ sub: string }> {
  try {
    const { payload } = await jwtVerify(bearer(req), enc(config.veoJwtSecret), { issuer: 'veo', audience: 'veo-admin' });
    return { sub: String(payload.sub) };
  } catch {
    throw unauthorized('Phiên quản trị TTAP đã hết. Hãy đăng nhập lại.');
  }
}

// ---- Link token: TTAP cấp cho miniapp, ReLoop đổi lấy phiên của mình (FR-01) ----
// Chỉ chứa mã tài khoản và vai trò, không có tên hay số điện thoại.
export async function signLinkToken(c: LinkClaims) {
  return new SignJWT({ role: c.role, app: c.app }).setProtectedHeader({ alg: 'HS256' }).setSubject(c.sub)
    .setIssuer('veo').setAudience(`miniapp:${c.app}`).setIssuedAt().setExpirationTime('5m').sign(enc(config.miniappLinkSecret));
}
export async function verifyLinkToken(token: string, app: string): Promise<LinkClaims> {
  try {
    const { payload } = await jwtVerify(token, enc(config.miniappLinkSecret), { issuer: 'veo', audience: `miniapp:${app}` });
    return { sub: String(payload.sub), role: payload.role as VeoRole, app: String(payload.app) };
  } catch {
    throw unauthorized('Liên kết tài khoản TTAP không hợp lệ hoặc đã hết hạn');
  }
}

// ---- Phiên dịch vụ ReLoop ----
export async function signReloopToken(c: ReloopClaims) {
  const jwt = new SignJWT({ role: c.role, ext: c.ext }).setProtectedHeader({ alg: 'HS256' }).setSubject(c.sub)
    .setIssuer('reloop').setAudience('reloop').setIssuedAt().setExpirationTime(c.role === 'admin' ? '8h' : '12h');
  if (c.sid) jwt.setJti(c.sid);   // phiên quản trị: kiểm tra thu hồi ở máy chủ (NFR-19)
  return jwt.sign(enc(config.reloopJwtSecret));
}

function bearer(req: FastifyRequest) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw unauthorized();
  return h.slice(7);
}

export async function requireVeo(req: FastifyRequest, role?: VeoRole): Promise<VeoClaims> {
  let claims: VeoClaims;
  try {
    const { payload } = await jwtVerify(bearer(req), enc(config.veoJwtSecret), { issuer: 'veo', audience: 'veo' });
    claims = { sub: String(payload.sub), role: payload.role as VeoRole };
  } catch {
    throw unauthorized();
  }
  if (role && claims.role !== role) throw forbidden();
  return claims;
}

export async function verifyReloop(req: FastifyRequest): Promise<ReloopClaims & { iat: number }> {
  try {
    const { payload } = await jwtVerify(bearer(req), enc(config.reloopJwtSecret), { issuer: 'reloop', audience: 'reloop' });
    return { sub: String(payload.sub), role: payload.role as ReloopRole, ext: payload.ext as string | undefined, sid: payload.jti, iat: Number(payload.iat) };
  } catch {
    throw unauthorized();
  }
}
