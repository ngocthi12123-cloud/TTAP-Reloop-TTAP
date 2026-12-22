import { useEffect, useLayoutEffect, useRef } from 'react';
import { handleBridge, parseRequest, type BridgeDeps } from './miniappBridge';

/** Bản web của khung miniapp: iframe + postMessage (dùng khi chạy app TTAP trên trình duyệt). */
export function MiniappContainer({ url, deps }: { url: string; deps: BridgeDeps }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const depsRef = useRef(deps);
  useLayoutEffect(() => { depsRef.current = deps; }, [deps]);
  const origin = new URL(url).origin;

  useEffect(() => {
    async function onMessage(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow || e.origin !== origin) return;
      const req = parseRequest(e.data);
      if (!req) return;
      const res = await handleBridge(req, depsRef.current);
      frame.current?.contentWindow?.postMessage(JSON.stringify(res), origin);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin]);

  return (
    <iframe
      ref={frame}
      src={url}
      title="Miniapp"
      allow="camera"
      sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
      style={{ flex: 1, border: 0, width: '100%', height: '100%', background: '#F2F8F4' }}
    />
  );
}
