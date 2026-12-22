import { Linking, Platform } from 'react-native';
import { myPosition } from '../lib/location';
import { miniStorage } from '../lib/miniStorage';
import { api, type Point } from '../lib/api';
// Chỉ dùng kiểu dữ liệu của giao thức (không kéo mã chạy của SDK vào app chủ)
import type { BridgeRequest, BridgeResponse, HostContext, MiniappResult } from '../../../../packages/miniapp-sdk/src/protocol';

export type BridgeDeps = {
  appId: string;
  entry: HostContext['entry'];
  pickup?: Point;
  submissionId?: string;
  safeAreaTop: number;
  scanBin: () => Promise<string | undefined>;
  /** Hiện bảng hỏi quyền của TTAP; trả về true nếu người dùng bấm "Cho phép" */
  askPermission: () => Promise<boolean>;
  onFinish: (r: MiniappResult) => void;
  onClose: () => void;
  toast: (msg: string) => void;
};

/** Xử lý một yêu cầu từ miniapp theo giao thức veo.* */
export async function handleBridge(req: BridgeRequest, d: BridgeDeps): Promise<BridgeResponse> {
  const ok = (result?: unknown): BridgeResponse => ({ __veo: 1, id: req.id, result });
  const fail = (code: string, message: string): BridgeResponse => ({ __veo: 1, id: req.id, error: { code, message } });
  try {
    switch (req.method) {
      case 'getContext': {
        const ctx: HostContext = {
          appId: d.appId, role: 'customer', platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
          locale: 'vi', entry: d.entry, pickup: d.pickup, submissionId: d.submissionId, safeAreaTop: d.safeAreaTop
        };
        return ok(ctx);
      }
      case 'login': {
        const list = await api<{ miniapps: { id: string; granted: boolean }[] }>('GET', '/veo/miniapps');
        const granted = list.miniapps.find((m) => m.id === d.appId)?.granted;
        if (!granted) {
          const allow = await d.askPermission();
          if (!allow) return fail('user_denied', 'Bạn chưa cho phép miniapp dùng tài khoản TTAP');
          await api('POST', `/veo/miniapps/${d.appId}/grants`);
        }
        return ok(await api('POST', `/veo/miniapps/${d.appId}/link-token`));
      }
      case 'getLocation': {
        if (!(req.params as { fresh?: boolean } | undefined)?.fresh && d.pickup) return ok({ lat: d.pickup.lat, lng: d.pickup.lng });
        const pos = await myPosition(true);
        return pos ? ok(pos) : fail('location_unavailable', 'Chưa có GPS. Bật quyền vị trí và thử lại.');
      }
      case 'scanQR': {
        const code = await d.scanBin();
        return code ? ok({ code }) : fail('cancelled', 'Đã hủy quét');
      }
      case 'showToast':
        d.toast(String((req.params as any)?.message ?? ''));
        return ok();
      // Bộ nhớ riêng của miniapp, mỗi mục một khóa (SecureStore trên điện thoại)
      case 'storageGet': return ok({ value: await miniStorage.get(d.appId, String((req.params as any).key)) });
      case 'storageSet': await miniStorage.set(d.appId, String((req.params as any).key), String((req.params as any).value)); return ok();
      case 'storageRemove': await miniStorage.remove(d.appId, String((req.params as any).key)); return ok();
      case 'storageKeys': return ok({ keys: await miniStorage.keys(d.appId, String((req.params as any).prefix ?? '')) });
      case 'openNavigation': {
        const { lat, lng } = req.params as any;
        await Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`);
        return ok();
      }
      case 'finish':
        d.onFinish(req.params as MiniappResult);
        return ok();
      case 'close':
        d.onClose();
        return ok();
      default:
        return fail('not_supported', `Không hỗ trợ ${String(req.method)}`);
    }
  } catch (e: any) {
    return fail('internal', e?.message ?? 'Lỗi app chủ');
  }
}

export function parseRequest(raw: unknown): BridgeRequest | null {
  try {
    const m = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return m && m.__veo === 1 && typeof m.id === 'string' && typeof m.method === 'string' ? (m as BridgeRequest) : null;
  } catch {
    return null;
  }
}
