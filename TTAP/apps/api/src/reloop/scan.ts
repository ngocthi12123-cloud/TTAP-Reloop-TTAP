import { z } from 'zod';
import { one, withTx, type Db } from '../db.js';
import { audit, getConfig } from './common.js';

export const scanSchema = z.object({
  clientScanId: z.string().min(8).max(80),        // do app tạo, giữ nguyên khi gửi lại
  qrCode: z.string().min(3).max(40),
  submissionId: z.uuid(),
  scannedAt: z.iso.datetime(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  offline: z.boolean().default(false),
  basedOnVersion: z.number().int().optional(),    // phiên bản khai báo mà app thấy lúc quét (NFR-07)
  manual: z.boolean().default(false)               // mã nhập tay khi camera không đọc được tem
});
export type ScanInput = z.infer<typeof scanSchema>;

export type ScanResult = {
  clientScanId: string;
  result: 'accepted' | 'rejected';
  reason: string | null;
  message: string;
  submissionId: string;
  qrCode: string;
  customerExternalId?: string;
  firstTime: boolean;
};

const REASON: Record<string, string> = {
  tag_not_found: 'Mã túi không tồn tại',
  tag_not_yours: 'Túi này không được cấp cho anh/chị',
  tag_disabled: 'Túi đã bị vô hiệu (báo mất, hỏng)',
  tag_reported: 'Tem đang tạm khóa do đã báo lỗi, hãy dùng túi khác',
  tag_not_empty: 'Túi này đang chứa pin của lượt khác hoặc đã dùng',
  submission_not_found: 'Không tìm thấy lượt gửi',
  submission_not_waiting: 'Lượt gửi không còn chờ nhận (khách đã hủy hoặc đã có túi)',
  not_assigned_driver: 'Anh/chị không phải tài xế được phân công cho lượt gửi này',
  stale_declaration: 'Khách đã sửa hoặc hủy khai báo sau khi anh/chị quét. Lượt quét bị hủy',
  over_vehicle_limit: 'Tổng khối lượng pin trên xe sẽ vượt ngưỡng an toàn'
};

/**
 * FR-24, 25, 28: xác thực một lượt quét túi khi nhận pin.
 * - Khóa hàng túi và lượt gửi trong giao dịch → 20 yêu cầu cùng lúc chỉ 1 được gắn (NFR-08).
 * - clientScanId duy nhất → gửi lại khi đồng bộ trả về đúng kết quả cũ, không xử lý hai lần.
 * - basedOnVersion khác phiên bản hiện tại → từ chối, không ghi đè thay đổi của khách (NFR-07).
 */
export async function processScan(db: Db, driverId: string, input: ScanInput): Promise<ScanResult> {
  const previous = await findPrevious(db, input.clientScanId, driverId);
  if (previous) return previous;
  try {
    return await withTx(db, async (tx) => {
      const cfg = await getConfig(tx);
      const tag = await one(tx, 'SELECT * FROM reloop.qr_tag WHERE qr_code = $1 FOR UPDATE', [input.qrCode]);
      const sub = await one(tx, `SELECT s.*, c.external_customer_id FROM reloop.battery_submission s
        JOIN reloop.customer c ON c.customer_id = s.customer_id WHERE s.submission_id = $1 FOR UPDATE OF s`, [input.submissionId]);
      let reason: string | null = null;
      if (!tag) reason = 'tag_not_found';
      else if (tag.driver_id !== driverId) reason = 'tag_not_yours';
      else if (tag.status === 'disabled') reason = 'tag_disabled';
      else if (tag.status === 'reported') reason = 'tag_reported';
      else if (tag.status !== 'empty') reason = 'tag_not_empty';
      else if (!sub) reason = 'submission_not_found';
      else if (input.basedOnVersion !== undefined && input.basedOnVersion !== sub.version) reason = 'stale_declaration';
      else if (sub.status !== 'waiting_driver') reason = 'submission_not_waiting';
      else if (sub.assigned_driver_id !== driverId) reason = 'not_assigned_driver';
      else {
        const load = await one<{ g: number }>(tx, `SELECT coalesce(sum(estimated_grams),0)::int AS g FROM reloop.battery_submission
          WHERE assigned_driver_id = $1 AND status = 'picked_up'`, [driverId]);
        if (load!.g + sub.estimated_grams > cfg.max_vehicle_grams) reason = 'over_vehicle_limit';
      }

      await tx.query(`INSERT INTO reloop.scan_event (client_scan_id, driver_id, qr_code, submission_id, scanned_at, lat, lng, offline, result, reason, manual)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [input.clientScanId, driverId, input.qrCode, sub ? input.submissionId : null, input.scannedAt, input.lat ?? null, input.lng ?? null,
          input.offline, reason ? 'rejected' : 'accepted', reason, input.manual ?? false]);

      if (!reason) {
        await tx.query(`UPDATE reloop.qr_tag SET status = 'assigned', submission_id = $2 WHERE qr_tag_id = $1`, [tag.qr_tag_id, sub.submission_id]);
        await tx.query(`UPDATE reloop.battery_submission SET status = 'picked_up', updated_at = now() WHERE submission_id = $1`, [sub.submission_id]);
        await audit(tx, `driver:${driverId}`, 'submission.picked_up', 'battery_submission', sub.submission_id, { qrCode: input.qrCode, offline: input.offline, manual: input.manual ?? false });
      } else {
        await audit(tx, `driver:${driverId}`, 'scan.rejected', 'qr_tag', input.qrCode, { reason, submissionId: input.submissionId });
      }
      return {
        clientScanId: input.clientScanId,
        result: reason ? 'rejected' : 'accepted',
        reason,
        message: reason ? REASON[reason] : 'Đã nhận pin, túi đã gắn với lượt gửi',
        submissionId: input.submissionId,
        qrCode: input.qrCode,
        customerExternalId: sub?.external_customer_id,
        firstTime: true
      } as ScanResult;
    });
  } catch (err: any) {
    // Hai lần gửi cùng clientScanId chạy song song: lần sau trả lại kết quả lần trước.
    if (err?.code === '23505') {
      const again = await findPrevious(db, input.clientScanId, driverId);
      if (again) return again;
    }
    throw err;
  }
}

async function findPrevious(db: Db, clientScanId: string, driverId: string): Promise<ScanResult | null> {
  const e = await one(db, 'SELECT * FROM reloop.scan_event WHERE client_scan_id = $1 AND driver_id = $2', [clientScanId, driverId]);
  if (!e) return null;
  return {
    clientScanId, result: e.result, reason: e.reason,
    message: e.reason ? REASON[e.reason] : 'Đã nhận pin, túi đã gắn với lượt gửi',
    submissionId: e.submission_id, qrCode: e.qr_code, firstTime: false
  };
}
