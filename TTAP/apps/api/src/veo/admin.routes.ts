import { displayLabel } from '../lib/displayBrand.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { many, one } from '../db.js';
import { readEncrypted } from '../lib/crypto.js';
import { conflict, forbidden, notFound, unauthorized, unprocessable } from '../lib/errors.js';
import { verifyPassword } from '../lib/password.js';
import { requireVeoStaff, signVeoStaffToken } from '../lib/tokens.js';
import { DOC_KINDS, DOC_LABEL } from './auth.routes.js';
import type { VeoCtx } from './context.js';

/**
 * Web quản trị TTAP (nhân viên vận hành TTAP): duyệt hồ sơ đăng ký tài xế, xem ảnh giấy tờ, theo dõi giấy tờ tài xế cập nhật.
 * Tách khỏi quản trị ReLoop: ReLoop chỉ duyệt tài xế tham gia chương trình thu gom pin (bài kiểm tra an toàn).
 */
export async function veoAdminRoutes(app: FastifyInstance, ctx: VeoCtx) {
  const { db } = ctx;
  const staffOf = async (req: any) => {
    const { sub } = await requireVeoStaff(req);
    const s = await one(db, 'SELECT id, name, email, active FROM veo.staff WHERE id = $1', [sub]);
    if (!s?.active) throw forbidden('Tài khoản quản trị TTAP đã bị khóa');
    return s as { id: string; name: string; email: string };
  };

  app.post('/admin/login', async (req) => {
    const b = z.object({ email: z.string().trim().min(3), password: z.string().min(1) }).parse(req.body);
    const s = await one(db, 'SELECT * FROM veo.staff WHERE lower(email) = lower($1)', [b.email]);
    if (s?.locked_until && new Date(s.locked_until) > new Date()) throw unauthorized('Sai mật khẩu quá nhiều lần. Thử lại sau 15 phút.');
    if (!s || !s.active || !(await verifyPassword(b.password, s.password_hash))) {
      if (s) await db.query(`UPDATE veo.staff SET failed_logins = failed_logins + 1,
          locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' END WHERE id = $1`, [s.id]);
      throw unauthorized('Email hoặc mật khẩu không đúng');
    }
    await db.query('UPDATE veo.staff SET failed_logins = 0, locked_until = NULL WHERE id = $1', [s.id]);
    return { token: await signVeoStaffToken(s.id), staff: { name: displayLabel(s.name), email: s.email } };
  });

  app.get('/admin/me', async (req) => {
    const s = await staffOf(req);
    return { name: displayLabel(s.name), email: s.email };
  });

  app.get('/admin/overview', async (req) => {
    await staffOf(req);
    const k = await one(db, `SELECT
        (SELECT count(*)::int FROM veo.drivers WHERE profile IS NOT NULL AND status = 'pending') AS pending,
        (SELECT count(*)::int FROM veo.drivers WHERE status = 'active') AS active,
        (SELECT count(*)::int FROM veo.drivers WHERE status = 'active' AND online) AS online,
        (SELECT count(*)::int FROM veo.drivers WHERE profile IS NOT NULL AND status = 'rejected') AS rejected,
        (SELECT count(*)::int FROM veo.drivers d WHERE d.status = 'active' AND EXISTS (SELECT 1 FROM veo.driver_documents x WHERE x.user_id = d.user_id
            AND x.uploaded_at > coalesce(d.docs_checked_at, d.reviewed_at, '-infinity'))) AS doc_updates,
        (SELECT count(*)::int FROM veo.trips WHERE created_at >= date_trunc('day', now())) AS trips_today,
        (SELECT count(*)::int FROM veo.trips WHERE status = 'searching') AS searching`);
    return { pendingSignups: k.pending, activeDrivers: k.active, onlineDrivers: k.online, rejectedSignups: k.rejected, docUpdates: k.doc_updates, tripsToday: k.trips_today, searchingTrips: k.searching };
  });

  app.get('/admin/drivers', async (req) => {
    await staffOf(req);
    const { status } = z.object({ status: z.enum(['pending', 'active', 'rejected', 'updated', 'all']).default('pending') }).parse(req.query);
    const rows = await many(db, `SELECT u.id, u.name, u.phone, u.email, u.created_at, d.vehicle_type, d.vehicle_name, d.plate, d.status, d.profile, d.online, d.rating,
        d.reviewed_at, d.reviewed_by, d.review_note, d.docs_checked_at,
        (SELECT coalesce(json_agg(json_build_object('kind', x.kind, 'uploadedAt', x.uploaded_at) ORDER BY x.kind), '[]') FROM veo.driver_documents x WHERE x.user_id = u.id) AS docs
      FROM veo.drivers d JOIN veo.users u ON u.id = d.user_id
      WHERE ($1 = 'all' AND (d.profile IS NOT NULL OR d.status = 'active'))
         OR ($1 IN ('pending','rejected') AND d.profile IS NOT NULL AND d.status = $1)
         OR ($1 = 'active' AND d.status = 'active')
         OR ($1 = 'updated' AND d.status = 'active' AND EXISTS (SELECT 1 FROM veo.driver_documents x WHERE x.user_id = d.user_id
              AND x.uploaded_at > coalesce(d.docs_checked_at, d.reviewed_at, '-infinity')))
      ORDER BY coalesce(d.reviewed_at, u.created_at) DESC LIMIT 300`, [status]);
    const counts = await one(db, `SELECT
        count(*) FILTER (WHERE profile IS NOT NULL AND status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'active')::int AS active,
        count(*) FILTER (WHERE profile IS NOT NULL AND status = 'rejected')::int AS rejected,
        count(*) FILTER (WHERE status = 'active' AND EXISTS (SELECT 1 FROM veo.driver_documents x WHERE x.user_id = d.user_id
            AND x.uploaded_at > coalesce(d.docs_checked_at, d.reviewed_at, '-infinity')))::int AS updated
      FROM veo.drivers d`);
    return {
      counts,
      drivers: rows.map((r) => {
        const seenAt = r.docs_checked_at ?? r.reviewed_at;
        const documents = (r.docs as { kind: string; uploadedAt: string }[]).map((x) => ({
          kind: x.kind, label: DOC_LABEL[x.kind as keyof typeof DOC_LABEL] ?? x.kind, uploadedAt: x.uploadedAt,
          updatedAfterReview: r.status === 'active' && !!seenAt && new Date(x.uploadedAt) > new Date(seenAt)
        }));
        return {
          userId: r.id, name: r.name, phone: r.phone, email: r.email, vehicleType: r.vehicle_type, vehicleName: r.vehicle_name, plate: r.plate,
          status: r.status, online: r.online, rating: r.rating == null ? null : Number(r.rating),
          submittedAt: r.profile?.submittedAt ?? r.created_at, reviewedAt: r.reviewed_at, reviewedBy: displayLabel(r.reviewed_by), reviewNote: r.review_note,
          dob: r.profile?.dob ?? null, idNumber: r.profile?.idNumber ?? null, address: r.profile?.address ?? null,
          licenseNo: r.profile?.licenseNo ?? null, licenseClass: r.profile?.licenseClass ?? null, areas: r.profile?.areas ?? [],
          documents, docsUpdated: documents.some((x) => x.updatedAfterReview)
        };
      })
    };
  });

  // Ảnh giấy tờ (lưu mã hóa): chỉ nhân viên TTAP xem được
  app.get('/admin/drivers/:userId/documents/:kind', async (req, reply) => {
    await staffOf(req);
    const { userId, kind } = z.object({ userId: z.uuid(), kind: z.enum(DOC_KINDS) }).parse(req.params);
    const d = await one(db, 'SELECT file FROM veo.driver_documents WHERE user_id = $1 AND kind = $2', [userId, kind]);
    if (!d) throw notFound('Chưa có ảnh này');
    reply.type('image/jpeg').header('cache-control', 'no-store');
    return readEncrypted(d.file);
  });

  app.post('/admin/drivers/:userId/review', async (req) => {
    const s = await staffOf(req);
    const { userId } = z.object({ userId: z.uuid() }).parse(req.params);
    const b = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().max(300).optional() }).parse(req.body);
    const d = await one(db, 'SELECT status FROM veo.drivers WHERE user_id = $1 AND profile IS NOT NULL', [userId]);
    if (!d) throw notFound('Không tìm thấy hồ sơ tài xế');
    if (d.status !== 'pending') throw conflict('not_pending', 'Hồ sơ không còn ở trạng thái chờ duyệt');
    if (b.decision === 'reject' && (b.note?.trim().length ?? 0) < 3) throw unprocessable('note_required', 'Hãy ghi lý do từ chối để tài xế bổ sung');
    if (b.decision === 'approve') {
      const docs = (await many(db, 'SELECT kind FROM veo.driver_documents WHERE user_id = $1', [userId])).map((x) => x.kind);
      const missing = (['id_front', 'id_back', 'license'] as const).filter((k) => !docs.includes(k)).map((k) => DOC_LABEL[k]);
      if (missing.length) throw unprocessable('docs_missing', `Còn thiếu ảnh: ${missing.join(', ')}. Hãy từ chối để tài xế bổ sung.`);
    }
    const status = b.decision === 'approve' ? 'active' : 'rejected';
    const reviewed = await db.query(`UPDATE veo.drivers SET status = $2, reviewed_at = now(), reviewed_by = $3, review_note = $4, docs_checked_at = now(),
        rating = CASE WHEN $2 = 'active' THEN 5.0 ELSE rating END WHERE user_id = $1 AND status = 'pending'`,
      [userId, status, s.name, b.decision === 'reject' ? b.note!.trim() : null]);
    if (!reviewed.rowCount) throw conflict('not_pending', 'Hồ sơ không còn ở trạng thái chờ duyệt');
    await ctx.notifyUser(db, userId, b.decision === 'approve' ? 'Hồ sơ tài xế đã được duyệt' : 'Hồ sơ tài xế chưa được duyệt',
      b.decision === 'approve' ? 'Chào mừng anh/chị đến với TTAP. Bật kết nối để bắt đầu nhận chuyến.' : `Lý do: ${b.note!.trim()}. Bổ sung rồi gửi lại hồ sơ trong app.`, {});
    return { userId, status };
  });

  // Đã xem giấy tờ tài xế cập nhật (ảnh đại diện mới, GPLX mới…) → bỏ cờ
  app.post('/admin/drivers/:userId/docs-checked', async (req) => {
    await staffOf(req);
    const { userId } = z.object({ userId: z.uuid() }).parse(req.params);
    const r = await db.query('UPDATE veo.drivers SET docs_checked_at = now() WHERE user_id = $1', [userId]);
    if (!r.rowCount) throw notFound('Không có tài xế');
    return { userId, checked: true };
  });
}
