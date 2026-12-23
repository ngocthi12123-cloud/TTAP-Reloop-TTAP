import { openingBalance } from './wallet.js';
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { driverAreas } from '../lib/driverAreas.js';
import { one, withTx } from '../db.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { randomBytes } from 'node:crypto';
import { readEncrypted, saveEncrypted } from '../lib/crypto.js';

export const DOC_KINDS = ['id_front', 'id_back', 'license', 'vehicle_reg', 'portrait'] as const;
export const DOC_LABEL: Record<(typeof DOC_KINDS)[number], string> = { id_front: 'CCCD mặt trước', id_back: 'CCCD mặt sau', license: 'Giấy phép lái xe', vehicle_reg: 'Cà-vẹt xe', portrait: 'Ảnh chân dung' };
import { requireVeo, signVeoToken } from '../lib/tokens.js';
import type { VeoCtx } from './context.js';

const normalizePhone = (value: string) => value.replace(/\s/g, '').replace(/^\+84/, '0');
const phoneSchema = z.string().transform(normalizePhone).pipe(z.string().regex(/^0\d{9}$/, 'Số điện thoại không hợp lệ'));
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Gmail không hợp lệ'));
const passwordSchema = z.string().min(6, 'Mật khẩu cần ít nhất 6 ký tự').max(72);
const ME_SQL = `SELECT u.id, u.name, u.phone, u.email, u.role, d.vehicle_type AS "vehicleType", d.vehicle_name AS "vehicleName",
  d.plate, d.rating, d.online, d.lat, d.lng, d.status AS "driverStatus", d.profile, d.review_note AS "reviewNote",
  (SELECT coalesce(array_agg(kind), '{}') FROM veo.driver_documents x WHERE x.user_id = u.id) AS "documents" FROM veo.users u LEFT JOIN veo.drivers d ON d.user_id = u.id WHERE u.id = $1`;

async function saveOtp(db: VeoCtx['db'], phone: string) {
  const code = config.isProduction ? String(Math.floor(100000 + Math.random() * 900000)) : config.devOtpCode;
  await db.query(`INSERT INTO veo.otp_codes (phone, code_hash, expires_at) VALUES ($1,$2, now() + interval '5 minutes')
    ON CONFLICT (phone) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0`, [phone, hash(code)]);
  // TODO production: gửi SMS/Zalo ZNS ở đây
  return { sent: true, expiresInSec: 300, devCode: config.isProduction ? undefined : code };
}

async function checkOtp(db: VeoCtx['db'], phone: string, code: string) {
  const otp = await one(db, 'SELECT * FROM veo.otp_codes WHERE phone = $1', [phone]);
  if (!otp || new Date(otp.expires_at) < new Date()) throw unauthorized('Mã đã hết hạn, hãy gửi lại mã');
  if (otp.attempts >= 5) throw badRequest('too_many_attempts', 'Nhập sai quá nhiều lần, hãy gửi lại mã');
  if (otp.code_hash !== hash(code)) {
    await db.query('UPDATE veo.otp_codes SET attempts = attempts + 1 WHERE phone = $1', [phone]);
    throw unauthorized('Mã xác thực không đúng');
  }
}

export async function veoAuthRoutes(app: FastifyInstance, { db }: VeoCtx) {
  app.post('/auth/otp/request', async (req) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    const user = await one(db, 'SELECT id FROM veo.users WHERE phone = $1', [phone]);
    if (!user) throw notFound('Số điện thoại chưa có tài khoản. Hãy bấm "Đăng ký" để tạo tài khoản mới.');
    return saveOtp(db, phone);
  });

  app.post('/auth/otp/verify', async (req) => {
    const { phone, code } = z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    await checkOtp(db, phone, code);
    await db.query('DELETE FROM veo.otp_codes WHERE phone = $1', [phone]);
    const user = await one(db, 'SELECT id, name, role, phone FROM veo.users WHERE phone = $1', [phone]);
    return { token: await signVeoToken({ sub: user.id, role: user.role }), user };
  });

  app.get('/me', async (req) => {
    const c = await requireVeo(req);
    const user = await one(db, ME_SQL, [c.sub]);
    if (!user) throw unauthorized('Phiên không còn tài khoản tương ứng. Vui lòng đăng nhập lại.');
    return { user };
  });

  // ---------- Đăng nhập bằng Gmail + mật khẩu ----------
  app.post('/auth/login', async (req) => {
    const body = z.object({ email: z.string().trim().min(3), password: z.string().min(1), role: z.enum(['customer', 'driver']).optional() }).parse(req.body);
    const id = body.email.toLowerCase();
    // Gõ số điện thoại thay cho Gmail cũng được
    const u = await one(db, `SELECT id, role, password_hash FROM veo.users WHERE lower(email) = $1 OR phone = $1`, [id.includes('@') ? id : normalizePhone(id)]);
    if (!u || !u.password_hash || !(await verifyPassword(body.password, u.password_hash))) throw unauthorized('Gmail hoặc mật khẩu không đúng');
    if (body.role && u.role !== body.role) {
      throw forbidden(u.role === 'driver' ? 'Tài khoản này là tài xế. Hãy dùng app TTAP Driver.' : 'Tài khoản này là khách hàng. Hãy dùng app TTAP.');
    }
    return { token: await signVeoToken({ sub: u.id, role: u.role }), user: await one(db, ME_SQL, [u.id]) };
  });

  // ---------- Quên mật khẩu: số điện thoại → OTP → mật khẩu mới (đăng nhập luôn) ----------
  app.post('/auth/password/otp', async (req) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    if (!(await one(db, 'SELECT 1 FROM veo.users WHERE phone = $1', [phone]))) throw notFound('Số điện thoại chưa có tài khoản');
    return saveOtp(db, phone);
  });

  app.post('/auth/password/reset', async (req) => {
    const body = z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/), password: passwordSchema, role: z.enum(['customer', 'driver']).optional() }).parse(req.body);
    await checkOtp(db, body.phone, body.code);
    const u = await one(db, 'SELECT id, role FROM veo.users WHERE phone = $1', [body.phone]);
    if (!u) throw notFound('Số điện thoại chưa có tài khoản');
    if (body.role && u.role !== body.role) throw forbidden(u.role === 'driver' ? 'Số này là tài khoản tài xế. Hãy dùng app TTAP Driver.' : 'Số này là tài khoản khách hàng. Hãy dùng app TTAP.');
    await db.query('UPDATE veo.users SET password_hash = $2 WHERE id = $1', [u.id, await hashPassword(body.password)]);
    await db.query('DELETE FROM veo.otp_codes WHERE phone = $1', [body.phone]);
    return { token: await signVeoToken({ sub: u.id, role: u.role }), user: await one(db, ME_SQL, [u.id]) };
  });

  // ---------- Trong app: đổi mật khẩu, sửa tên và Gmail ----------
  app.post('/me/password', async (req) => {
    const me = await requireVeo(req);
    const { current, password } = z.object({ current: z.string().min(1), password: passwordSchema }).parse(req.body);
    const u = await one(db, 'SELECT password_hash FROM veo.users WHERE id = $1', [me.sub]);
    if (!u?.password_hash || !(await verifyPassword(current, u.password_hash))) throw unauthorized('Mật khẩu hiện tại không đúng');
    await db.query('UPDATE veo.users SET password_hash = $2 WHERE id = $1', [me.sub, await hashPassword(password)]);
    return { ok: true };
  });

  app.patch('/me', async (req) => {
    const me = await requireVeo(req);
    const body = z.object({ name: z.string().trim().min(2, 'Nhập họ và tên').max(80).optional(), email: emailSchema.optional() }).parse(req.body);
    if (body.email && (await one(db, 'SELECT 1 FROM veo.users WHERE lower(email) = $1 AND id <> $2', [body.email, me.sub]))) {
      throw conflict('email_taken', 'Gmail này đã được dùng cho tài khoản khác');
    }
    await db.query('UPDATE veo.users SET name = coalesce($2, name), email = coalesce($3, email) WHERE id = $1', [me.sub, body.name ?? null, body.email ?? null]);
    return { user: await one(db, ME_SQL, [me.sub]) };
  });

  // ---------- Ảnh giấy tờ tài xế (Figma DR4): mã hóa khi lưu, chỉ quản trị xem được ----------
  app.post('/driver/documents', async (req, reply) => {
    const me = await requireVeo(req, 'driver');
    const { kind, photoBase64 } = z.object({ kind: z.enum(DOC_KINDS), photoBase64: z.string().min(100).max(6_000_000) }).parse(req.body);
    const buf = Buffer.from(photoBase64.replace(/^data:image\/\w+;base64,/, ''), 'base64');
    if (buf.length > 4_000_000) throw badRequest('photo_too_large', 'Ảnh quá lớn, hãy chụp lại');
    const file = await saveEncrypted('driver-docs', `${me.sub}-${kind}`, buf);
    await db.query(`INSERT INTO veo.driver_documents (user_id, kind, file) VALUES ($1,$2,$3)
      ON CONFLICT (user_id, kind) DO UPDATE SET file = EXCLUDED.file, uploaded_at = now()`, [me.sub, kind, file]);
    reply.code(201);
    return { kind, uploaded: true };
  });

  // Tài xế xem lại ảnh của chính mình (ảnh đại diện = ảnh chân dung, ảnh giấy tờ đã nộp)
  app.get('/driver/documents/:kind', async (req, reply) => {
    const me = await requireVeo(req, 'driver');
    const { kind } = z.object({ kind: z.enum(DOC_KINDS) }).parse(req.params);
    const d = await one(db, 'SELECT file, uploaded_at FROM veo.driver_documents WHERE user_id = $1 AND kind = $2', [me.sub, kind]);
    if (!d) throw notFound('Chưa có ảnh này');
    reply.header('cache-control', 'no-store');
    return { kind, uploadedAt: d.uploaded_at, mime: 'image/jpeg', base64: (await readEncrypted(d.file)).toString('base64') };
  });

  // ---------- Đăng ký: số điện thoại → OTP → Gmail + mật khẩu (+ hồ sơ tài xế) ----------
  app.post('/auth/register/otp', async (req) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    const u = await one(db, 'SELECT password_hash FROM veo.users WHERE phone = $1', [phone]);
    if (u) throw conflict('phone_taken', 'Số điện thoại này đã có tài khoản. Hãy đăng nhập.');
    return saveOtp(db, phone);
  });

  app.post('/auth/register/verify', async (req) => {
    const { phone, code } = z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    await checkOtp(db, phone, code);
    // Số đã xác minh: cấp mã đăng ký dùng một lần, hạn 30 phút để điền hồ sơ
    const regToken = randomBytes(24).toString('base64url');
    await db.query(`UPDATE veo.otp_codes SET code_hash = $2, expires_at = now() + interval '30 minutes', attempts = 0 WHERE phone = $1`, [phone, hash('reg:' + regToken)]);
    return { regToken, phone };
  });

  const driverSchema = z.object({
    dob: z.string().max(20).optional(), idNumber: z.string().regex(/^\d{9,12}$/, 'Số CCCD gồm 12 chữ số').optional(), address: z.string().max(200).optional(),
    vehicleType: z.enum(['bike', 'car4', 'car7']).default('bike'), vehicleName: z.string().trim().min(2, 'Nhập hãng và đời xe').max(60),
    plate: z.string().trim().min(5, 'Nhập biển số xe').max(20), color: z.string().max(30).optional(),
    licenseNo: z.string().max(20).optional(), licenseClass: z.string().max(5).optional(), areas: driverAreas.optional().default([]),
    docs: z.array(z.string().max(40)).max(10).default([])
  });

  app.post('/auth/register/complete', async (req, reply) => {
    const body = z.object({
      phone: phoneSchema, regToken: z.string().min(10), role: z.enum(['customer', 'driver']),
      name: z.string().trim().min(2, 'Nhập họ và tên').max(80), email: emailSchema, password: passwordSchema,
      driver: driverSchema.optional()
    }).parse(req.body);
    if (body.role === 'driver' && !body.driver) throw badRequest('driver_profile_required', 'Thiếu thông tin xe của tài xế');
    const id = await withTx(db, async (tx) => {
      const otp = await one(tx, 'SELECT * FROM veo.otp_codes WHERE phone = $1 FOR UPDATE', [body.phone]);
      if (!otp || otp.code_hash !== hash('reg:' + body.regToken) || new Date(otp.expires_at) < new Date()) {
        throw unauthorized('Phiên đăng ký đã hết hạn, hãy xác minh lại số điện thoại');
      }
      if (await one(tx, 'SELECT 1 FROM veo.users WHERE phone = $1', [body.phone])) throw conflict('phone_taken', 'Số điện thoại này đã có tài khoản. Hãy đăng nhập.');
      if (await one(tx, 'SELECT 1 FROM veo.users WHERE lower(email) = $1', [body.email])) throw conflict('email_taken', 'Gmail này đã được dùng cho tài khoản khác');
      const u = await one(tx, `INSERT INTO veo.users (phone, name, role, email, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [body.phone, body.name, body.role, body.email, await hashPassword(body.password)]);
      if (body.role === 'driver') {
        const d = body.driver!;
        await tx.query(`INSERT INTO veo.drivers (user_id, vehicle_type, vehicle_name, plate, online, status, profile) VALUES ($1,$2,$3,$4,false,'pending',$5)`,
          [u.id, d.vehicleType, d.vehicleName + (d.color ? ` ${d.color.toLowerCase()}` : ''), d.plate.toUpperCase(),
            JSON.stringify({ dob: d.dob, idNumber: d.idNumber, address: d.address, licenseNo: d.licenseNo, licenseClass: d.licenseClass, areas: d.areas, docs: d.docs, submittedAt: new Date().toISOString() })]);
        await openingBalance(tx,u.id);
      }
      await tx.query('DELETE FROM veo.otp_codes WHERE phone = $1', [body.phone]);
      return u.id as string;
    });
    reply.code(201);
    return { token: await signVeoToken({ sub: id, role: body.role }), user: await one(db, ME_SQL, [id]) };
  });

  // Hồ sơ bị từ chối: tài xế bổ sung xong bấm gửi lại → về "Chờ duyệt"
  app.post('/driver/resubmit', async (req) => {
    const me = await requireVeo(req, 'driver');
    const r = await db.query(`UPDATE veo.drivers SET status = 'pending', profile = jsonb_set(coalesce(profile,'{}'), '{submittedAt}', to_jsonb(now()::text))
      WHERE user_id = $1 AND status = 'rejected'`, [me.sub]);
    if (!r.rowCount) throw conflict('not_rejected', 'Hồ sơ không ở trạng thái bị từ chối');
    return { user: await one(db, ME_SQL, [me.sub]) };
  });

  // Bản demo: tự duyệt hồ sơ tài xế (Figma DR5 "Giả lập: TTAP đã duyệt hồ sơ"). Bản thật do nhân viên TTAP duyệt.
  app.post('/driver/demo-approve', async (req) => {
    if (config.isProduction) throw forbidden('Hồ sơ cần được nhân viên TTAP xét duyệt.');
    const me = await requireVeo(req, 'driver');
    await db.query(`UPDATE veo.drivers SET status = 'active', rating = 5.0, reviewed_at = now(), reviewed_by = 'demo', review_note = NULL WHERE user_id = $1 AND status = 'pending'`, [me.sub]);
    return { user: await one(db, ME_SQL, [me.sub]) };
  });
}
