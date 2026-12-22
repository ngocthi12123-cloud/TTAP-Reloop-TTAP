import { ApiError, veo } from './api';
import { miniStorage } from './miniStorage';

const path = '/reloop/v1/driver/scans';
type Result = { clientScanId: string; result: 'accepted' | 'rejected'; message: string; qrCode: string; submissionId: string };
type SavedScan = { key: string; id: string; body: { submissionId: string; qrCode: string; clientScanId: string } };

// Chỉ đọc tem của lượt gửi trên chuyến hiện tại. Không phát lại lệnh thùng hay đường dẫn do WebView cung cấp.
export async function savedScan(submissionId: string): Promise<SavedScan | null> {
  for (const key of await miniStorage.keys('reloop', 'q:scan:')) {
    const raw = await miniStorage.get('reloop', key);
    if (!raw) continue;
    let item;
    try { item = JSON.parse(raw); } catch { continue; }
    if (item?.kind === 'scan' && item.path === path && item.body?.submissionId === submissionId &&
        item.body.clientScanId === item.id && key === 'q:scan:' + item.id && typeof item.body.qrCode === 'string') {
      return { key, id: item.id, body: item.body };
    }
  }
  return null;
}

const running = new Map<string, Promise<Result>>();
export function syncScan(scan: SavedScan) {
  const previous = running.get(scan.id);
  if (previous) return previous;
  const task = send(scan).finally(() => running.delete(scan.id));
  running.set(scan.id, task);
  return task;
}

async function send({ key, id, body }: SavedScan): Promise<Result> {
  // Dùng quyền liên kết đã cấp, giữ phiên TTAP tách biệt với phiên ReLoop.
  const { linkToken } = await veo<{ linkToken: string }>('POST', '/veo/miniapps/reloop/link-token');
  const auth = await veo<{ role: string; token: string }>('POST', '/reloop/v1/auth/link', { linkToken }, null);
  if (auth.role !== 'driver' || !auth.token) throw new Error('Hãy mở lại ReLoop để kiểm tra quyền tài xế.');
  let result: Result;
  try {
    result = await veo<Result>('POST', path, { ...body, offline: true }, auth.token);
  } catch (e) {
    if (!(e instanceof ApiError) || ![400, 422].includes(e.status)) throw e;
    result = { ...body, result: 'rejected', message: e.message };
  }
  if (result.clientScanId !== id || result.submissionId !== body.submissionId || result.qrCode !== body.qrCode ||
      !['accepted', 'rejected'].includes(result.result)) throw new Error('Đang chờ xác nhận đúng tem túi.');
  await miniStorage.remove('reloop', key);
  return result;
}
