import { z } from 'zod';
import { many, one, type Db } from '../db.js';
import { conflict } from '../lib/errors.js';
import { saveEncrypted } from '../lib/crypto.js';
import { audit } from './common.js';

/** FR-57: khách và tài xế gửi khiếu nại gắn với một lượt gửi cụ thể. */
export const complaintSchema = z.object({
  submissionId: z.uuid(),
  reason: z.enum(['not_credited', 'wrong_weight', 'driver_issue', 'other']),
  description: z.string().trim().min(5).max(1000),
  photoBase64: z.string().max(3_000_000).optional()
});

export const COMPLAINT_REASON: Record<string, string> = {
  not_credited: 'Chưa được cộng điểm', wrong_weight: 'Khối lượng ghi nhận sai', driver_issue: 'Vấn đề với tài xế', other: 'Khác'
};
export const COMPLAINT_STATUS: Record<string, string> = { new: 'Mới', processing: 'Đang xử lý', accepted: 'Đã chấp nhận', rejected: 'Đã bác bỏ' };

export async function fileComplaint(db: Db, role: 'customer' | 'driver', userId: string, s: { submission_id: string; code: string; status: string }, body: z.infer<typeof complaintSchema>) {
  const open = await one(db, `SELECT code FROM reloop.complaint WHERE submission_id = $1 AND filed_by_id = $2 AND status IN ('new','processing')`, [s.submission_id, userId]);
  if (open) throw conflict('complaint_open', `Bạn đã có khiếu nại ${open.code} đang xử lý cho lượt này`);
  const c = await one(db, `INSERT INTO reloop.complaint (code, submission_id, filed_by_role, filed_by_id, reason, description)
    VALUES ('KN-' || lpad(nextval('reloop.complaint_code_seq')::text, 4, '0'), $1,$2,$3,$4,$5) RETURNING complaint_id, code, status, created_at`,
    [s.submission_id, role, userId, body.reason, body.description]);
  if (body.photoBase64) {
    const file = await saveEncrypted('complaints', c.complaint_id, Buffer.from(body.photoBase64, 'base64'));
    await audit(db, `${role}:${userId}`, 'complaint.photo_attached', 'complaint', c.complaint_id, { file });
  }
  await audit(db, `${role}:${userId}`, 'complaint.filed', 'battery_submission', s.submission_id, { submissionId: s.submission_id, complaint: c.code, reason: body.reason });
  return { complaintId: c.complaint_id, code: c.code, status: c.status, statusLabel: COMPLAINT_STATUS[c.status], submissionCode: s.code, createdAt: c.created_at,
    message: 'Đã gửi khiếu nại. ReLoop sẽ phản hồi trong 3 ngày làm việc.' };
}

export async function listComplaints(db: Db, userId: string) {
  const rows = await many(db, `SELECT c.*, s.code AS submission_code FROM reloop.complaint c JOIN reloop.battery_submission s USING (submission_id)
    WHERE c.filed_by_id = $1 ORDER BY c.created_at DESC`, [userId]);
  return rows.map((c) => ({
    complaintId: c.complaint_id, code: c.code, submissionCode: c.submission_code, reason: c.reason, reasonLabel: COMPLAINT_REASON[c.reason],
    description: c.description, status: c.status, statusLabel: COMPLAINT_STATUS[c.status], pointsAdjust: c.points_adjust,
    resolutionNote: c.resolution_note, createdAt: c.created_at, resolvedAt: c.resolved_at
  }));
}
