import type { BridgeEvent, BridgeRequest, BridgeResponse, HostContext, MethodName, Methods, MiniappResult } from './protocol.js';
export * from './protocol.js';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class VeoError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (msg: string) => void };
    __veoReceive?: (raw: string) => void;
  }
}

/** Kênh gửi tới app chủ: WebView của React Native, hoặc iframe khi chạy app chủ bản web. */
function transport(): ((msg: string) => void) | null {
  if (typeof window === 'undefined') return null;
  if (window.ReactNativeWebView) return (m) => window.ReactNativeWebView!.postMessage(m);
  if (window.parent && window.parent !== window) return (m) => window.parent.postMessage(m, '*');
  return null;
}

export type MockHost = { [K in MethodName]?: (params: Methods[K]['params']) => Promise<Methods[K]['result']> };

/**
 * Tạo SDK. Khi miniapp mở ngoài app chủ (trình duyệt thường), dùng `mock` để chạy thử.
 */
export function createVeoSdk(opts: { mock?: MockHost; timeoutMs?: number } = {}) {
  const pending = new Map<string, Pending>();
  const listeners = new Set<(e: BridgeEvent) => void>();
  const send = transport();
  const timeoutMs = opts.timeoutMs ?? 60_000;

  const receive = (raw: unknown) => {
    let msg: BridgeResponse | BridgeEvent;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : (raw as any); } catch { return; }
    if (!msg || (msg as any).__veo !== 1) return;
    if ('event' in msg) { listeners.forEach((l) => l(msg as BridgeEvent)); return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new VeoError(msg.error.code, msg.error.message));
    else p.resolve(msg.result);
  };
  if (typeof window !== 'undefined') {
    window.__veoReceive = receive;
    window.addEventListener('message', (e) => receive(e.data));
  }

  function call<K extends MethodName>(method: K, params?: Methods[K]['params']): Promise<Methods[K]['result']> {
    if (!send) {
      const fn = opts.mock?.[method] as ((p: any) => Promise<any>) | undefined;
      if (fn) return fn(params);
      return Promise.reject(new VeoError('not_supported', `Chức năng ${method} chỉ có khi mở trong app TTAP`));
    }
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const req: BridgeRequest = { __veo: 1, id, method, params };
    return new Promise((resolve, reject) => {
      // Màn camera chờ người dùng thao tác nên được chờ lâu hơn
      const wait = method === 'scanQR' || method === 'takePhoto' ? 10 * 60_000 : timeoutMs;
      const timer = setTimeout(() => { pending.delete(id); reject(new VeoError('timeout', 'App TTAP không phản hồi')); }, wait);
      pending.set(id, { resolve, reject, timer });
      send(JSON.stringify(req));
    });
  }

  return {
    /** true khi đang chạy bên trong app TTAP */
    inHost: !!send,
    getContext: (): Promise<HostContext> => call('getContext'),
    login: () => call('login'),
    getLocation: (fresh = false) => call('getLocation', { fresh }),
    showToast: (message: string) => call('showToast', { message }),
    scanQR: (title: string, hint?: string, binOnly = false) => call('scanQR', { title, hint, binOnly }),
    takePhoto: (title: string) => call('takePhoto', { title }),
    storage: {
      get: async (key: string) => (await call('storageGet', { key })).value,
      set: (key: string, value: string) => call('storageSet', { key, value }),
      remove: (key: string) => call('storageRemove', { key }),
      keys: async (prefix: string) => (await call('storageKeys', { prefix })).keys
    },
    openNavigation: (p: { lat: number; lng: number; name: string }) => call('openNavigation', p),
    finish: (result: MiniappResult) => call('finish', result),
    close: () => call('close'),
    on: (fn: (e: BridgeEvent) => void) => { listeners.add(fn); return () => listeners.delete(fn); }
  };
}
export type VeoSdk = ReturnType<typeof createVeoSdk>;
