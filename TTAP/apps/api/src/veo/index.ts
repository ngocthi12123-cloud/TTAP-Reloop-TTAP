import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db.js';
import { one } from '../db.js';
import { verifyPartner } from '../lib/hmac.js';
import { makeVeoCtx } from './context.js';
import { expireStaleOffers, retryBatterySync } from './dispatch.js';
import { veoAuthRoutes } from './auth.routes.js';
import { veoAdminRoutes } from './admin.routes.js';
import { veoCustomerRoutes } from './customer.routes.js';
import { veoDriverRoutes } from './driver.routes.js';
import { veoPaymentRoutes, walletCredit } from './payment.js';
import { many, withTx } from '../db.js';
import { randomUUID } from 'node:crypto';

/** Nền tảng TTAP: API cho app khách, app tài xế (/veo) và API nhận bản tin từ đối tác (/partner/v1). */
export async function veoService(app: FastifyInstance, { db }: { db: Db }) {
  const ctx = makeVeoCtx(app, db);
  await app.register(async (r) => {
    await veoAuthRoutes(r, ctx);
    await veoCustomerRoutes(r, ctx);
    await veoDriverRoutes(r, ctx);
    await veoPaymentRoutes(r, ctx);
    await veoAdminRoutes(r, ctx);
  }, { prefix: '/veo' });

  await app.register(async (r) => {
    r.addHook('preHandler', async (req) => verifyPartner(req, 'reloop'));
    // ReLoop nhờ TTAP gửi thông báo cho người dùng (FR-13, FR-27)
    r.post('/notifications', async (req, reply) => {
      const b = z.object({ externalUserId: z.string(), title: z.string().max(120), body: z.string().max(500), data: z.record(z.string(), z.unknown()).default({}) }).parse(req.body);
      const u = await one(db, 'SELECT id FROM veo.users WHERE id::text = $1', [b.externalUserId]);
      if (!u) return reply.code(404).send({ code: 'user_not_found', message: 'Không có người dùng' });
      await db.query(`INSERT INTO veo.notifications (user_id, source, title, body, data) VALUES ($1,'reloop',$2,$3,$4)`, [u.id, b.title, b.body, JSON.stringify(b.data)]);
      reply.code(202);
      return { queued: true };
    });

    // ReLoop đổi điểm lấy mã giảm chuyến (FR-44). requestId giống nhau → trả lại đúng mã đã cấp.
    r.post('/promo-codes', async (req, reply) => {
      const b = z.object({ requestId: z.string().min(8), externalUserId: z.string(), title: z.string().max(120), voucherId: z.string(), validTo: z.iso.date(),
        valueVnd: z.number().int().positive().max(10_000_000),
        discountPct: z.number().int().min(1).max(100).nullable(),
        vehicleScope: z.enum(['all', 'bike', 'car']) }).parse(req.body);
      const u = await one(db, 'SELECT id FROM veo.users WHERE id::text = $1', [b.externalUserId]);
      if (!u) return reply.code(404).send({ code: 'user_not_found', message: 'Không có người dùng' });
      const ex = await one(db, 'SELECT code FROM veo.promo_codes WHERE request_id = $1', [b.requestId]);
      if (ex) return { code: ex.code, duplicate: true };
      // Giá trị, mức trần và loại xe là dữ liệu đã kiểm tra. Tên chỉ dùng để hiển thị.
      const code = `VEO${randomUUID().replace(/-/g, '').slice(0, 7).toUpperCase()}`;
      const amount = b.discountPct === null ? b.valueVnd : null;
      const cap = b.discountPct === null ? null : b.valueVnd;
      await db.query(`INSERT INTO veo.promo_codes (code, user_id, title, discount_vnd, discount_pct, max_vnd, source, request_id, valid_to, vehicle_scope)
        VALUES ($1,$2,$3,$4,$5,$6,'reloop',$7,$8,$9)`,
        [code, u.id, b.title, amount, b.discountPct, cap, b.requestId, b.validTo, b.vehicleScope]);
      reply.code(201);
      return { code };
    });

    // ReLoop gửi đợt chi thưởng (FR-47, NFR-15): idempotent theo requestId, cộng vào ví từng tài xế
    r.post('/payouts', async (req, reply) => {
      const b = z.object({ requestId: z.string().min(8), code: z.string(), totalAmount: z.number().int(), items: z.array(z.object({ externalDriverId: z.string(), amount: z.number().int() })).min(1) }).parse(req.body);
      const ex = await one(db, 'SELECT partner_ref FROM veo.driver_payouts WHERE request_id = $1', [b.requestId]);
      if (ex) return { partnerRef: ex.partner_ref, duplicate: true };
      const ref = `VEO-PO-${randomUUID().slice(0, 8).toUpperCase()}`;
      await withTx(db, async (tx) => {
        await tx.query('INSERT INTO veo.driver_payouts (request_id, partner, total_amount, items, partner_ref) VALUES ($1,$2,$3,$4,$5)', [b.requestId, 'reloop', b.totalAmount, JSON.stringify(b.items), ref]);
        for (const it of b.items) {
          const u = await one(tx, 'SELECT id FROM veo.users WHERE id::text = $1', [it.externalDriverId]);
          if (!u) continue;
          await walletCredit(tx, u.id, it.amount, `Thưởng ReLoop · đợt ${b.code}`, `payout:${b.requestId}:${u.id}`);
          await ctx.notifyUser(tx, u.id, 'Đã nhận thưởng ReLoop', `+${it.amount.toLocaleString('vi-VN')}đ vào ví TTAP (đợt ${b.code})`, {});
        }
      });
      reply.code(201);
      return { partnerRef: ref };
    });

    r.get('/payouts/:requestId', async (req, reply) => {
      const { requestId } = z.object({ requestId: z.string() }).parse(req.params);
      const p = await one(db, 'SELECT partner_ref, created_at FROM veo.driver_payouts WHERE request_id = $1', [requestId]);
      if (!p) return reply.code(404).send({ found: false });
      return { found: true, partnerRef: p.partner_ref, at: p.created_at };
    });
  }, { prefix: '/partner/v1' });
}

/** Việc định kỳ của TTAP: hủy lời mời quá hạn, dừng chuyến tìm quá lâu (mỗi 5 giây). */
export function startVeoJobs(app: FastifyInstance, db: Db) {
  const ctx = makeVeoCtx(app, db);
  const t = setInterval(() => { expireStaleOffers(ctx).then(() => retryBatterySync(ctx)).catch((e) => app.log.warn({ e }, 'Hết hạn lời mời lỗi')); }, 5000);
  app.addHook('onClose', async () => clearInterval(t));
}
