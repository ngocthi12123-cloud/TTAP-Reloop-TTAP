
/**
 * Cầu nối giữa yêu cầu scanQR / takePhoto của miniapp và màn camera của TTAP Driver.
 * Mỗi lúc chỉ mở một màn camera; mở cái mới thì cái cũ coi như bị đóng.
 */
type Pending = { resolve: (v: string) => void; reject: (e: Error & { code?: string }) => void };
let pending: Pending | null = null;
const cancelled = () => Object.assign(new Error('Đã đóng camera'), { code: 'cancelled' });

export function openCamera(router: { push: (href: any) => void }, mode: 'qr' | 'photo', title: string, hint?: string, binOnly = false): Promise<string> {
  pending?.reject(cancelled());
  return new Promise<string>((resolve, reject) => {
    pending = { resolve, reject };
    router.push({ pathname: '/scanner', params: { mode, title, hint: hint ?? '', binOnly: binOnly ? '1' : '0' } });
  });
}
export function resolveCamera(value: string) { pending?.resolve(value); pending = null; }
export function cancelCamera() { pending?.reject(cancelled()); pending = null; }
