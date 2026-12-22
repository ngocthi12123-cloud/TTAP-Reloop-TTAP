import type { FastifyInstance, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { one, type Db } from '../db.js';
import { unauthorized } from '../lib/errors.js';
import { signPartner } from '../lib/hmac.js';
import { ackCommand, applyWeight, notifyWeight, pullCommands, weightSchema } from './deposit.js';
import type { Notifier } from './notify.js';

/**
 * API cho thiết bị thùng thông minh (prefix /bins/v1).
 * Mỗi thùng có khóa riêng (bin.device_secret); bản tin ký HMAC-SHA256 như API đối tác (NFR-13):
 *   x-bin-id, x-timestamp (ms), x-signature = HMAC(method \n path \n timestamp \n body)
 */
export function signBin(secret: string, method: string, path: string, body: string) {
  const ts = String(Date.now());
  return { ts, signature: signPartner(method, path, ts, body, secret) };
}

async function verifyBin(req: FastifyRequest, db: Db) {
  const binId = String(req.headers['x-bin-id'] ?? '');
  const ts = String(req.headers['x-timestamp'] ?? '');
  const sig = String(req.headers['x-signature'] ?? '');
  if (!binId || !ts || !sig) throw unauthorized('Không xác thực được thiết bị thùng');
  if (Math.abs(Date.now() - Number(ts)) > 5 * 60_000) throw unauthorized('Bản tin của thùng đã quá hạn');
  const bin = await one(db, `SELECT bin_id, device_secret FROM reloop.bin WHERE bin_id = $1 AND status = 'active'`, [binId]);
  if (!bin) throw unauthorized('Thiết bị thùng không hợp lệ');
  const expected = Buffer.from(signPartner(req.method, req.url, ts, (req as any).rawBody ?? '', bin.device_secret), 'hex');
  const got = Buffer.from(sig, 'hex');
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw unauthorized('Chữ ký bản tin của thùng không đúng');
  return binId;
}

export async function reloopBinRoutes(app: FastifyInstance, { db, notify }: { db: Db; notify: Notifier }) {
  app.decorateRequest('binId', '');
  app.addHook('preHandler', async (req) => { (req as any).binId = await verifyBin(req, db); });

  app.post('/heartbeat', async (req) => {
    await db.query('UPDATE reloop.bin SET last_seen_at = now() WHERE bin_id = $1', [(req as any).binId]);
    return { ok: true, serverTime: new Date().toISOString() };
  });

  // FR-34: thùng lấy lệnh mở ngăn đang chờ
  app.post('/commands/pull', async (req) => {
    const { simulator } = z.object({ simulator: z.boolean().default(false) }).parse(req.body ?? {});
    return { commands: await pullCommands(db, (req as any).binId, simulator) };
  });

  // NFR-14: thùng xác nhận đã mở (hoặc không mở được) ngăn theo mã lệnh
  app.post('/commands/:code/ack', async (req) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const body = z.object({ opened: z.boolean(), error: z.string().max(200).optional() }).parse(req.body);
    return ackCommand(db, (req as any).binId, code, body.opened, body.error);
  });

  // FR-35: kết quả cân theo từng túi
  app.post('/weights', async (req) => {
    const m = weightSchema.parse(req.body);
    const r = await applyWeight(db, (req as any).binId, m);
    if (r.result === 'applied') await notifyWeight(notify, r);
    const { notify: _n, ...out } = r;
    return out;
  });
}
