import { walletCredit, walletRoutes, sampleWallet } from './wallet.js';
export { walletCredit } from './wallet.js';
import { displayLabel } from '../lib/displayBrand.js';
import type { FastifyInstance } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { many, one, withTx, type Queryable } from '../db.js';
import { conflict, notFound, unauthorized } from '../lib/errors.js';
import { requireVeo } from '../lib/tokens.js';
import { buildVietQr, memoFor } from '../lib/vietqr.js';
import type { VeoCtx } from './context.js';

/** Tỷ lệ tài xế nhận trên cước chuyến (phần còn lại là phí nền tảng) */
export const DRIVER_SHARE = 0.8;
const hasWebhookKey = () => {
  const secret = config.bank.webhookSecret.trim();
  return !!secret && secret !== 'dev-bank-webhook-secret-change-me' && secret !== 'doi-thanh-chuoi-ngau-nhien-dai';
};

// Chỉ quyết toán tiền mặt khi tài xế thực sự thu tiền. Chuyển khoản đã nhận đủ 80% cước gốc.
export async function settleCash(q: Queryable, t: { id: string; driver_id: string; fare: number; code: string; discount_vnd: number; promo_code: string | null }) {
  const fee = t.fare - Math.round(t.fare * DRIVER_SHARE);
  await walletCredit(q, t.driver_id, -fee, `Phí nền tảng chuyến ${t.code} (tiền mặt)`, `fee:${t.id}`);
  if (t.discount_vnd > 0) await walletCredit(q, t.driver_id, t.discount_vnd, `TTAP bù mã giảm ${t.promo_code}`, `promo:${t.id}`);
}

// A customer's prepayment is held until completion. Only pre-upgrade trips may settle late.
const canPay = (t: any) => ['assigned','arrived'].includes(t.status) ||
  (t.legacy_payment && ['completed','in_progress'].includes(t.status));

export async function settleTransfer(q: Queryable, t: { id:string; driver_id:string; code:string; fare:number }) {
  await walletCredit(q, t.driver_id, t.fare * DRIVER_SHARE, `Thu nhập chuyến ${t.code} (chuyển khoản)`, `trip:${t.id}`);
}

async function markPaid(q: Queryable, tripId: string, ref: string, simulated=false) {
  const t = await one(q, `UPDATE veo.trips SET paid_at=now(), payment_ref=$2, payment_simulated=$3
    WHERE id=$1 AND paid_at IS NULL AND payment_method='transfer'
      AND (status IN ('assigned','arrived') OR (legacy_payment AND status IN ('completed','in_progress'))) RETURNING *`, [tripId,ref,simulated]);
  if (!t) throw conflict('payment_closed','Chuyến chưa nhận thanh toán hoặc đã kết thúc.');
  if (t.status==='completed' && t.driver_id) await settleTransfer(q,t);
}

export async function veoPaymentRoutes(app: FastifyInstance, ctx: VeoCtx) {
  const { db } = ctx;

  // ---------- Khách: thông tin VietQR của chuyến ----------
  app.get('/trips/:id/payment', async (req) => {
    const me = await requireVeo(req, 'customer');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const t = await one(db, 'SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2', [id, me.sub]);
    if (!t) throw notFound('Không tìm thấy chuyến');
    const amount = t.fare - (t.discount_vnd ?? 0);
    const due = t.payment_method === 'transfer' && canPay(t) && !t.paid_at && amount > 0;
    const unavailable = due && !sampleWallet() && !(hasWebhookKey() && config.bank.bin && config.bank.account);
    const qr = due && !unavailable ? buildVietQr(amount, memoFor(t.code)) : null;
    return { tripId: t.id, code: t.code, method: t.payment_method, amount, paid: !!t.paid_at, paidAt: t.paid_at,
      status:t.status, refundStatus:t.refund_status, unavailable, canSimulate:sampleWallet(), vietqr:qr };
  });

  // Đổi phương thức (Figma K5q: "Đổi sang trả tiền mặt")
  app.patch('/trips/:id/payment-method', async (req) => {
    const me = await requireVeo(req, 'customer');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { method } = z.object({ method: z.enum(['cash', 'transfer']) }).parse(req.body);
    await withTx(db, async (tx) => {
      const t = await one(tx, 'SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2 FOR UPDATE', [id, me.sub]);
      if (!t || t.paid_at || ['cancelled','no_driver'].includes(t.status)) throw conflict('cannot_change', 'Chuyến không thể đổi phương thức thanh toán');
      if (t.payment_method === method) return;
      if (!['searching','assigned','arrived'].includes(t.status) && !(t.legacy_payment && t.status==='completed' && method==='cash'))
        throw conflict('cannot_change', 'Chỉ được đổi phương thức trước khi bắt đầu chuyến.');
      if (method === 'transfer' && t.fare===t.discount_vnd) throw conflict('covered','Chuyến được giảm toàn bộ, không cần chuyển khoản.');
      await tx.query('UPDATE veo.trips SET payment_method = $2, updated_at = now() WHERE id = $1', [id, method]);
      if (t.status === 'completed' && method === 'cash') await settleCash(tx, t);
      if (t.driver_id) await ctx.notifyUser(tx, t.driver_id, 'Khách đổi cách thanh toán', method === 'cash' ? `Chuyến ${t.code}: khách trả tiền mặt` : `Chuyến ${t.code}: khách chuyển khoản VietQR, không thu tiền mặt`, { tripId: id });
    });
    return { tripId: id, method };
  });

  // Bản dev: giả lập ngân hàng báo đã nhận tiền (Figma "Tôi đã chuyển khoản")
  app.post('/trips/:id/payment/simulate', async (req) => {
    if (!sampleWallet()) throw notFound();
    const me = await requireVeo(req, 'customer');
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    await withTx(db, async (tx) => {
      const t = await one(tx, `SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2 AND payment_method = 'transfer' FOR UPDATE`, [id, me.sub]);
      if (!t) throw notFound('Không tìm thấy chuyến chuyển khoản');
      if (t.status==='cancelled' || t.status==='no_driver') throw conflict('payment_closed','Chuyến đã hủy.');
      if (t.paid_at) return;
      if (!canPay(t)) throw conflict('payment_closed','Hãy chờ tài xế nhận chuyến.');
      await markPaid(tx, id, `SIM-${Date.now()}`,true);
    });
    return { tripId: id, paid: true };
  });

  // Webhook từ dịch vụ đối soát ngân hàng: khớp nội dung "VEO V12345" và số tiền
  app.post('/payments/bank-webhook', async (req) => {
    if (!hasWebhookKey()) throw notFound();
    const sig = String(req.headers['x-bank-signature'] ?? '');
    const expected = createHmac('sha256', config.bank.webhookSecret).update((req as any).rawBody ?? '').digest('hex');
    if (!sig || Buffer.byteLength(sig) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw unauthorized('Chữ ký webhook không đúng');
    const b = z.object({ txnId: z.string().min(3).max(80), amount: z.number().int().positive(), memo: z.string().max(200) }).parse(req.body);
    const m = b.memo.toUpperCase().match(/VEO\s*V?-?(\d+)/);
    return withTx(db, async (tx) => {
      const seen = await one(tx, 'SELECT trip_id FROM veo.bank_transactions WHERE txn_id = $1', [b.txnId]);
      if (seen) return { matched: !!seen.trip_id, duplicate: true };
      const t = m ? await one(tx, `SELECT * FROM veo.trips WHERE code = $1 FOR UPDATE`, [`V-${m[1]}`]) : null;
      const ok = !!t && canPay(t) && !t.paid_at && t.payment_method === 'transfer' && b.amount === t.fare - (t.discount_vnd ?? 0);
      const inserted = await tx.query('INSERT INTO veo.bank_transactions (txn_id, amount, memo, trip_id) VALUES ($1,$2,$3,$4) ON CONFLICT (txn_id) DO NOTHING', [b.txnId, b.amount, b.memo, ok ? t.id : null]);
      if (!inserted.rowCount) {
        const event=await one(tx,'SELECT trip_id FROM veo.bank_transactions WHERE txn_id=$1',[b.txnId]);
        return { matched:!!event?.trip_id, duplicate:true };
      }
      if (ok) {
        await markPaid(tx, t.id, b.txnId);
        await ctx.notifyUser(tx, t.customer_id, 'Đã nhận tiền chuyển khoản', `Chuyến ${t.code}: ${b.amount.toLocaleString('vi-VN')}đ`, { tripId: t.id });
        if (t.driver_id) await ctx.notifyUser(tx, t.driver_id, 'Khách đã chuyển khoản', `Chuyến ${t.code} đã thanh toán qua VietQR`, { tripId: t.id });
      }
      return { matched: ok, duplicate: false };
    });
  });

  // ---------- Khách: mã giảm chuyến (đổi từ điểm ReLoop) ----------
  app.get('/promos', async (req) => {
    const me = await requireVeo(req, 'customer');
    const promos = await many(db, `SELECT code, title, discount_vnd AS "discountVnd", discount_pct AS "discountPct", max_vnd AS "maxVnd", valid_to AS "validTo", source, vehicle_scope AS "vehicleScope"
      FROM veo.promo_codes WHERE user_id = $1 AND used_at IS NULL AND used_trip_id IS NULL AND valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        AND (discount_vnd > 0 OR (discount_vnd IS NULL AND discount_pct BETWEEN 1 AND 100 AND coalesce(max_vnd,1) > 0))
      ORDER BY valid_to, created_at, code`, [me.sub]);
    return { promos: promos.map(row => ({ ...row, title: displayLabel(row.title) })) };
  });

  // ---------- Tài xế: ví và thu nhập ----------
  walletRoutes(app,db);

  app.post('/driver/wallet/withdraw', async (req) => {
    const me = await requireVeo(req, 'driver');
    if (!sampleWallet()) throw notFound();
    const { amount, requestId } = z.object({ amount: z.number().int().min(50_000).max(50_000_000), requestId: z.string().min(8).max(80) }).parse(req.body);
    return withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM veo.drivers WHERE user_id = $1 FOR UPDATE', [me.sub]);
      const ref = `withdraw:${me.sub}:${requestId}`;
      // Tương thích với mã giao dịch cũ chưa có mã tài xế.
      const previous = await one(tx, 'SELECT amount FROM veo.wallet_entries WHERE user_id = $1 AND ref IN ($2, $3)', [me.sub, ref, `withdraw:${requestId}`]);
      if (previous && previous.amount !== -amount) throw conflict('withdraw_amount_changed', 'Mã giao dịch đã được dùng cho số tiền khác. Hãy tải lại ví.');
      const bal = await one(tx, `SELECT coalesce(sum(amount),0)::bigint AS b FROM veo.wallet_entries WHERE user_id = $1`, [me.sub]);
      if (!previous) {
        const d = await one(tx, 'SELECT bank_name, bank_account FROM veo.drivers WHERE user_id = $1', [me.sub]);
        if (!d?.bank_account) throw conflict('no_bank', 'Chưa liên kết tài khoản ngân hàng');
        if (bal.b < amount) throw conflict('insufficient_balance', `Số dư khả dụng chỉ còn ${bal.b.toLocaleString('vi-VN')}đ`);
        await walletCredit(tx, me.sub, -amount, `Rút về ${d.bank_name} ••• ${String(d.bank_account).slice(-4)}`, ref);
      }
      return { amount, balance: previous ? bal.b : bal.b - amount, duplicate: !!previous,
        message: `Đã ghi nhận rút ${amount.toLocaleString('vi-VN')}đ trong ví mô phỏng. Không chuyển tiền thật.` };
    });
  });

  app.get('/driver/earnings', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { period } = z.object({ period: z.enum(['day', 'week', 'month']).default('day') }).parse(req.query);
    const start = `date_trunc('${period}', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
    const trips = await many(db, `SELECT code, fare, payment_method AS "paymentMethod", updated_at AS at, (dropoff->>'name') AS dropoff FROM veo.trips
      WHERE driver_id = $1 AND status = 'completed' AND updated_at >= ${start} ORDER BY updated_at DESC`, [me.sub]);
    const reloop = await one(db, `SELECT coalesce(sum(amount),0)::int AS total FROM veo.wallet_entries WHERE user_id = $1 AND ref LIKE 'payout:%' AND created_at >= ${start}`, [me.sub]);
    const tripIncome = Math.round(trips.reduce((a, t) => a + t.fare, 0) * DRIVER_SHARE);
    const online = await one(db, `SELECT online FROM veo.drivers WHERE user_id = $1`, [me.sub]);
    return { period, total: tripIncome + reloop.total, tripIncome, reloopPaid: reloop.total, trips: trips.length, recentTrips: trips.slice(0, 20).map((t) => ({ ...t, income: Math.round(t.fare * DRIVER_SHARE) })), online: online?.online ?? false };
  });
}
