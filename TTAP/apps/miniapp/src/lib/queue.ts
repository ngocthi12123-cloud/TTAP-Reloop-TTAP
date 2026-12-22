import { api, ApiError } from './api';
import { sdk } from './sdk';

/**
 * Hàng đợi khi mất mạng (FR-28, NFR-06, NFR-22).
 * - Mỗi mục một khóa riêng trong bộ nhớ mã hóa của app chủ (SecureStore < 2 KB/khóa), không gom cả hàng vào một khóa.
 * - Gửi lại từng mục; máy chủ từ chối mục nào (4xx) thì chỉ bỏ mục đó và ghi lại lý do, các mục khác giữ nguyên.
 * - Mất mạng giữa chừng thì dừng, giữ phần còn lại cho lần sau. Mã client*Id giữ nguyên nên gửi lại không tạo trùng.
 */
export type QueueItem = { kind: 'scan' | 'incident'; id: string; path: string; body: any; createdAt: string; tries: number; label: string };
const PREFIX = 'q:';

export async function enqueue(item: Omit<QueueItem, 'createdAt' | 'tries'>) {
  const full: QueueItem = { ...item, createdAt: new Date().toISOString(), tries: 0 };
  await sdk.storage.set(`${PREFIX}${item.kind}:${item.id}`, JSON.stringify(full));
}
export async function dequeue(kind: QueueItem['kind'], id: string) { await sdk.storage.remove(`${PREFIX}${kind}:${id}`); }

export async function pending(): Promise<QueueItem[]> {
  const keys = await sdk.storage.keys(PREFIX).catch(() => [] as string[]);
  const items: QueueItem[] = [];
  for (const k of keys) {
    const raw = await sdk.storage.get(k).catch(() => null);
    if (!raw) continue;
    try { items.push(JSON.parse(raw)); } catch { await sdk.storage.remove(k); }
  }
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function pendingScan(submissionId: string) {
  return (await pending()).find(it => it.kind === 'scan' && it.body?.submissionId === submissionId && it.body.clientScanId === it.id);
}

export type FlushReport = { sent: { item: QueueItem; result: any }[]; dropped: { item: QueueItem; message: string }[]; left: number };

let running: Promise<FlushReport> | null = null;
export function flush(): Promise<FlushReport> {
  if (running) return running;
  running = (async () => {
    const report: FlushReport = { sent: [], dropped: [], left: 0 };
    const items = await pending();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      try {
        const result = await api('POST', it.path, it.body);
        await dequeue(it.kind, it.id);
        report.sent.push({ item: it, result });
      } catch (e) {
        const err = e as ApiError;
        if (!err.status || err.status >= 500 || [401, 408, 429].includes(err.status)) { report.left = items.length - i; break; }  // mất mạng / lỗi máy chủ: thử lại sau
        await dequeue(it.kind, it.id);                                                                                       // dữ liệu bị từ chối: bỏ riêng mục này
        report.dropped.push({ item: it, message: err.message });
      }
    }
    return report;
  })().finally(() => { running = null; });
  return running;
}

/**
 * Gửi ngay; nếu mất mạng thì lưu vào hàng đợi. Trả về null khi đã lưu chờ gửi.
 * `item.body` là bản lưu chờ gửi (nhỏ gọn, đánh dấu offline); `onlineBody` là bản gửi ngay (có thể kèm ảnh).
 */
export async function sendOrQueue<T>(item: Omit<QueueItem, 'createdAt' | 'tries'>, onlineBody?: unknown): Promise<T | null> {
  await enqueue(item);                      // lưu trước, phòng app bị đóng giữa chừng
  try {
    const r = await api<T>('POST', item.path, onlineBody ?? item.body);
    await dequeue(item.kind, item.id);
    return r;
  } catch (e) {
    const err = e as ApiError;
    if (!err.status || err.status >= 500 || [401, 408, 429].includes(err.status)) return null;
    await dequeue(item.kind, item.id);
    throw e;
  }
}
