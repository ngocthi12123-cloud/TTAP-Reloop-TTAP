import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createPool, type Db } from '../src/db.js';
import { resetDatabase } from '../src/migrate.js';
import { seed, SEED } from '../src/seed.js';

export { SEED };

export type Harness = {
  app: FastifyInstance;
  db: Db;
  call: <T = any>(method: string, url: string, token?: string, body?: unknown) => Promise<{ status: number; body: T }>;
  veoLogin: (phone: string) => Promise<string>;
  reloopLink: (veoToken: string) => Promise<string>;
  customerReady: (phone?: string) => Promise<{ veo: string; reloop: string }>;
  adminLogin: () => Promise<string>;
  veoAdminLogin: () => Promise<string>;
  close: () => Promise<void>;
};

export async function setup(): Promise<Harness> {
  const db = createPool(process.env.DATABASE_URL);
  let app: FastifyInstance;
  try {
    await resetDatabase(db);
    await seed(db);
    app = await buildApp({ db });
  } catch (e) {
    await db.end();
    throw e;
  }

  const call: Harness['call'] = async (method, url, token, body) => {
    const res = await app.inject({
      method: method as any, url,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      payload: body !== undefined ? JSON.stringify(body) : undefined
    });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };

  const veoLogin = async (phone: string) => {
    await call('POST', '/veo/auth/otp/request', undefined, { phone });
    const r = await call('POST', '/veo/auth/otp/verify', undefined, { phone, code: '123456' });
    if (r.status !== 200) throw new Error(`login failed ${JSON.stringify(r.body)}`);
    return r.body.token as string;
  };

  const reloopLink = async (veoToken: string) => {
    await call('POST', '/veo/miniapps/reloop/grants', veoToken);
    const lt = await call('POST', '/veo/miniapps/reloop/link-token', veoToken);
    const r = await call('POST', '/reloop/v1/auth/link', undefined, { linkToken: lt.body.linkToken });
    if (r.status !== 200) throw new Error(`link failed ${JSON.stringify(r.body)}`);
    return r.body.token as string;
  };

  const customerReady = async (phone = SEED.customer.phone) => {
    const veo = await veoLogin(phone);
    const reloop = await reloopLink(veo);
    await call('POST', '/reloop/v1/me/consent', reloop, { accepted: true });
    return { veo, reloop };
  };

  /** FR-51: mật khẩu → mã OTP (bản dev trả devCode) → phiên quản trị */
  const adminLogin = async () => {
    const a = await call('POST', '/reloop/v1/admin/login', undefined, SEED.admin);
    if (a.status !== 200) throw new Error(`admin login failed ${JSON.stringify(a.body)}`);
    const v = await call('POST', '/reloop/v1/admin/login/verify', undefined, { challengeId: a.body.challengeId, code: a.body.devCode });
    if (v.status !== 200) throw new Error(`admin verify failed ${JSON.stringify(v.body)}`);
    return v.body.token as string;
  };

  // Nhân viên TTAP (web quản trị TTAP): duyệt hồ sơ tài xế
  const veoAdminLogin = async () => (await call('POST', '/veo/admin/login', undefined, SEED.veoAdmin)).body.token as string;
  let closing: Promise<void> | undefined;
  const close = () => closing ??= app.close().finally(() => db.end());
  return { app, db, call, veoLogin, reloopLink, customerReady, adminLogin, veoAdminLogin, close };
}

export const declaration = (aa = 4, aaa = 2) => ({
  items: [{ batteryTypeId: 'AA', quantity: aa }, { batteryTypeId: 'AAA', quantity: aaa }],
  hazards: [],
  safety: { tapedTerminals: true, noSwellingOrLeak: true }
});

export const scan = (qrCode: string, submissionId: string, extra: Record<string, unknown> = {}) => ({
  clientScanId: randomUUID(), qrCode, submissionId, scannedAt: new Date().toISOString(), lat: 10.7746, lng: 106.702, ...extra
});

export const { pickup, dropoff, outside } = SEED.place;
