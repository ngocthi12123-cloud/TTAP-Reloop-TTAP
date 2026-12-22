import { Platform } from 'react-native';
import { veo } from '../lib/api';
import { currentPosition } from '../lib/location';
import { miniStorage } from '../lib/miniStorage';
// Chỉ dùng kiểu dữ liệu của giao thức (không kéo mã chạy của SDK vào app chủ)
import type { BridgeRequest, BridgeResponse, HostContext, MiniappResult } from '../../../../packages/miniapp-sdk/src/protocol';

export type BridgeDeps = {
  appId: string;
  context: Pick<HostContext, 'entry' | 'start' | 'submissionId' | 'pickup' | 'destination'>;
  /** Hiện bảng hỏi quyền của TTAP Driver (Figma RP); true nếu tài xế bấm "Cho phép" */
  askPermission: () => Promise<boolean>;
  openCamera: (mode: 'qr' | 'photo', title: string, hint?: string, binOnly?: boolean) => Promise<string>;
  /** Mở màn dẫn đường trong TTAP Driver (ví dụ tới thùng ReLoop) */
  navigate: (to: { lat: number; lng: number; name: string }) => void;
  onFinish: (r: MiniappResult) => void;
  onClose: () => void;
  toast: (msg: string) => void;
};

/** Xử lý một yêu cầu từ miniapp theo giao thức veo.* (bản TTAP Driver). */
export async function handleBridge(req: BridgeRequest, d: BridgeDeps): Promise<BridgeResponse> {
  const ok = (result?: unknown): BridgeResponse => ({ __veo: 1, id: req.id, result });
  const fail = (code: string, message: string): BridgeResponse => ({ __veo: 1, id: req.id, error: { code, message } });
  const p = (req.params ?? {}) as any;
  try {
    switch (req.method) {
      case 'getContext': {
        const ctx: HostContext = {
          appId: d.appId, role: 'driver', platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
          locale: 'vi', safeAreaTop: 0, ...d.context
        };
        return ok(ctx);
      }
      case 'login': {
        const list = await veo<{ miniapps: { id: string; granted: boolean }[] }>('GET', '/veo/miniapps');
        if (!list.miniapps.find((m) => m.id === d.appId)?.granted) {
          if (!(await d.askPermission())) return fail('user_denied', 'Anh/chị chưa cho phép ReLoop dùng tài khoản TTAP Driver');
          await veo('POST', `/veo/miniapps/${d.appId}/grants`);
        }
        return ok(await veo('POST', `/veo/miniapps/${d.appId}/link-token`));
      }
      case 'getLocation': {
        const pos = await currentPosition(!!p.fresh);
        if (p.fresh && pos.fallback) return fail('location_unavailable', 'Chưa có GPS. Bật quyền vị trí và thử lại.');
        return ok({ lat: pos.lat, lng: pos.lng });
      }
      case 'showToast': d.toast(String(p.message ?? '')); return ok();
      case 'scanQR': {
        const value = (await d.openCamera('qr', String(p.title ?? 'Quét mã QR'), p.hint, !!p.binOnly)).trim();
        return ok({ code: p.binOnly ? value : value.toUpperCase() });
      }
      case 'takePhoto': return ok({ base64: await d.openCamera('photo', String(p.title ?? 'Chụp ảnh')) });
      case 'storageGet': return ok({ value: await miniStorage.get(d.appId, String(p.key)) });
      case 'storageSet': await miniStorage.set(d.appId, String(p.key), String(p.value)); return ok();
      case 'storageRemove': await miniStorage.remove(d.appId, String(p.key)); return ok();
      case 'storageKeys': return ok({ keys: await miniStorage.keys(d.appId, String(p.prefix ?? '')) });
      case 'openNavigation': {
        d.navigate({ lat: Number(p.lat), lng: Number(p.lng), name: String(p.name ?? 'Điểm đến') });
        return ok();
      }
      case 'finish': d.onFinish(req.params as MiniappResult); return ok();
      case 'close': d.onClose(); return ok();
      default: return fail('not_supported', `Không hỗ trợ ${String(req.method)}`);
    }
  } catch (e: any) {
    return fail(e?.code ?? 'internal', e?.message ?? 'Lỗi app chủ');
  }
}

export function parseRequest(raw: unknown): BridgeRequest | null {
  try {
    const m = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return m && m.__veo === 1 && typeof m.id === 'string' && typeof m.method === 'string' ? (m as BridgeRequest) : null;
  } catch { return null; }
}
