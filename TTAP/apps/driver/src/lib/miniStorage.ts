import { storage } from './storage';

/**
 * Bộ nhớ riêng cho từng miniapp (SDK storage*). Trên điện thoại là SecureStore, mã hóa (NFR-17).
 * SecureStore không liệt kê được khóa nên giữ thêm một mục chỉ mục chứa tên khóa.
 * Mỗi mục là một khóa riêng, mục lớn hơn 2 KB bị từ chối để miniapp tự xử lý.
 */
const MAX = 2048;
const safe = (appId: string, key: string) => `mini.${appId}.${key.replace(/[^A-Za-z0-9._-]/g, '_')}`;
const indexKey = (appId: string) => `mini.${appId}.__index`;

async function readIndex(appId: string): Promise<string[]> {
  try { return JSON.parse((await storage.get(indexKey(appId))) ?? '[]'); } catch { return []; }
}
async function writeIndex(appId: string, keys: string[]) { await storage.set(indexKey(appId), JSON.stringify([...new Set(keys)])); }

export const miniStorage = {
  get: (appId: string, key: string) => storage.get(safe(appId, key)),
  async set(appId: string, key: string, value: string) {
    if (value.length > MAX) throw Object.assign(new Error('Mục lưu quá 2 KB'), { code: 'too_large' });
    await storage.set(safe(appId, key), value);
    const idx = await readIndex(appId);
    if (!idx.includes(key)) await writeIndex(appId, [...idx, key]);
  },
  async remove(appId: string, key: string) {
    await storage.del(safe(appId, key));
    await writeIndex(appId, (await readIndex(appId)).filter((k) => k !== key));
  },
  async keys(appId: string, prefix: string) { return (await readIndex(appId)).filter((k) => k.startsWith(prefix)); },
  /** Xóa toàn bộ dữ liệu miniapp (khi tài xế thu hồi quyền) */
  async clear(appId: string) {
    for (const k of await readIndex(appId)) await storage.del(safe(appId, k));
    await storage.del(indexKey(appId));
  }
};
