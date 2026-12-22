import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config.js';
import { one, withTx, type Db, type Queryable } from '../db.js';
import { conflict, notFound } from '../lib/errors.js';
import { requireVeo } from '../lib/tokens.js';
import { displayLabel } from '../lib/displayBrand.js';

export const sampleWallet = () => !config.isProduction && !config.bank.bin && !config.bank.account;
export async function openingBalance(q: Queryable, driverId?: string) {
  if (!sampleWallet()) return;
  await q.query(`INSERT INTO veo.wallet_entries(user_id, amount, note, ref)
    SELECT d.user_id, 200000, 'Số dư đầu kỳ', 'seed:opening:' || d.user_id
    FROM veo.drivers d WHERE ($1::uuid IS NULL OR d.user_id=$1)
      AND NOT EXISTS (SELECT 1 FROM veo.wallet_entries w WHERE w.user_id=d.user_id AND w.ref LIKE 'seed:opening:%')
    ON CONFLICT (ref) DO NOTHING`, [driverId ?? null]);
}

export async function walletCredit(q: Queryable, userId: string, amount: number, note: string, ref: string) {
  await q.query(`INSERT INTO veo.wallet_entries (user_id, amount, note, ref) VALUES ($1,$2,$3,$4) ON CONFLICT (ref) DO NOTHING`, [userId, Math.round(amount), note, ref]);
}

const reference = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
const banks = ['Vietcombank','BIDV','VietinBank','Agribank','Techcombank','MB Bank','ACB','TPBank','VPBank','Sacombank'] as const;
const guard = () => { if (!sampleWallet()) throw notFound(); };
const bankInfo = (d: any) => d?.bank_account ? { name:d.bank_name,accountMasked:'•••• '+String(d.bank_account).slice(-4) } : null;

export function walletRoutes(app: FastifyInstance, db: Db) {
  app.get('/driver/wallet', async req => {
    const me = await requireVeo(req,'driver');
    const { limit } = z.object({limit:z.coerce.number().int().min(1).max(500).default(50)}).parse(req.query);
    // One PostgreSQL snapshot for totals, running balances and the list of entries.
    const data = await one(db,`WITH ledger AS (
        SELECT e.*, sum(e.amount) OVER (ORDER BY e.created_at, e.entry_id) AS after
        FROM veo.wallet_entries e WHERE e.user_id=$1
      ), recent AS (
        SELECT e.entry_id AS id, e.ref, e.amount, e.note, e.created_at AS at, e.after AS "balanceAfter",
          t.code, t.fare, t.payment_method AS method, t.discount_vnd AS discount
        FROM (SELECT * FROM ledger ORDER BY created_at DESC,entry_id DESC LIMIT $2) e
        LEFT JOIN veo.trips t ON t.driver_id=$1 AND e.ref IN ('fee:'||t.id,'trip:'||t.id,'promo:'||t.id)
      )
      SELECT d.bank_account, d.bank_name,
        (SELECT coalesce(sum(amount),0) FROM ledger) AS balance,
        (SELECT coalesce(sum(amount),0) FROM ledger WHERE ref LIKE 'payout:%') AS rewards,
        (SELECT count(*) FROM ledger) AS count,
        (SELECT coalesce(json_agg(r ORDER BY r.at DESC,r.id DESC),'[]') FROM recent r) AS entries,
        (SELECT coalesce(sum(fare-discount_vnd),0) FROM veo.trips WHERE driver_id=$1 AND status='completed' AND payment_method='cash') AS cash,
        (SELECT coalesce(sum(fare-round(fare*0.8)),0)::bigint FROM veo.trips WHERE driver_id=$1 AND status='completed') AS fees,
        (SELECT coalesce(sum(amount),0) FROM ledger WHERE ref LIKE 'trip:%') AS transfers
      FROM veo.drivers d WHERE d.user_id=$1`,[me.sub,limit]);
    if (!data) throw notFound('Không tìm thấy ví');
    return {
      balance: data.balance, available: Math.max(0,data.balance), debt: Math.max(0,-data.balance),
      bank:bankInfo(data), banks, simulated:sampleWallet(), count:data.count,
      totals:{ cash:data.cash, fees:data.fees, transfers:data.transfers, rewards:data.rewards },
      entries:data.entries.map((e:any)=>({...e,note:displayLabel(e.note), kind:e.ref.split(':')[0]}))
    };
  });

  app.patch('/driver/wallet/bank', async req => {
    const me=await requireVeo(req,'driver'); guard();
    // Store only a display suffix. This is not a bank authorization.
    const b=z.object({bank:z.enum(banks), suffix:z.string().regex(/^\d{4}$/)}).strict().parse(req.body);
    const row=await one(db,`UPDATE veo.drivers SET bank_name=$2,bank_account=$3 WHERE user_id=$1
      RETURNING bank_name,bank_account`,[me.sub,b.bank,b.suffix]);
    if (!row) throw notFound();
    return {bank:bankInfo(row)};
  });

  app.post('/driver/wallet/topups',async req=>{
    const me=await requireVeo(req,'driver'); guard();
    const b=z.object({amount:z.number().int().min(10000).max(5000000),requestId:reference}).strict().parse(req.body);
    const r=await one(db,`INSERT INTO veo.wallet_topups (driver_id,amount,request_id) VALUES($1,$2,$3)
      ON CONFLICT (driver_id,request_id) DO UPDATE SET request_id=excluded.request_id
      RETURNING *, expires_at<=now() AS expired`,[me.sub,b.amount,b.requestId]);
    if (r.amount!==b.amount) throw conflict('amount_changed','Hãy tạo mã mới cho số tiền đã thay đổi.');
    if (r.expired && !r.credited_at) throw conflict('expired','Mã đã hết hạn. Hãy tạo mã mới.');
    const ref='TTAP-NAP-'+r.id.slice(0,8).toUpperCase();
    const image=await QRCode.toDataURL('TTAP-SIM|TOPUP|'+r.id+'|'+r.amount+'|VND',{width:460,margin:4});
    return {id:r.id,ref,amount:r.amount,expiresAt:r.expires_at,credited:!!r.credited_at,image};
  });

  app.post('/driver/wallet/topups/:id/confirm',async req=>{
    const me=await requireVeo(req,'driver'); guard();
    const {id}=z.object({id:z.uuid()}).parse(req.params);
    return withTx(db,async tx=>{
      const r=await one(tx,`SELECT *,expires_at<=now() AS expired FROM veo.wallet_topups WHERE id=$1 AND driver_id=$2 FOR UPDATE`,[id,me.sub]);
      if (!r) throw notFound('Không tìm thấy mã nạp');
      if (r.credited_at) return {amount:r.amount,duplicate:true};
      if (r.expired) throw conflict('expired','Mã đã hết hạn. Hãy tạo mã mới.');
      await walletCredit(tx,me.sub,r.amount,'Nạp tiền qua QR','topup:'+r.id);
      await tx.query('UPDATE veo.wallet_topups SET credited_at=now() WHERE id=$1',[id]);
      return {amount:r.amount,duplicate:false};
    });
  });
}
