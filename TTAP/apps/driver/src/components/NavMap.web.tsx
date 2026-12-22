import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { navMapHtml } from '../lib/navMapHtml';
import type { NavMapEvent, NavMapHandle } from './NavMap';

/** Bản đồ dẫn đường (bản web): iframe chạy Leaflet. */
export const NavMap = forwardRef<NavMapHandle, { onEvent: (e: NavMapEvent) => void; style?: StyleProp<ViewStyle> }>(function NavMap({ onEvent, style }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => navMapHtml(), []);
  const cb = useRef(onEvent); cb.current = onEvent;
  useImperativeHandle(ref, () => ({ send: (d) => frame.current?.contentWindow?.postMessage(JSON.stringify({ __nav: d }), '*') }), []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      try { const m = JSON.parse(e.data); if (m.__navmap) cb.current(m.__navmap); } catch { /* bỏ qua */ }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  return (
    <View style={[{ backgroundColor: '#E9EFEB', overflow: 'hidden' }, style]} accessibilityLabel="Bản đồ dẫn đường">
      <iframe ref={frame} srcDoc={html} title="Bản đồ dẫn đường" sandbox="allow-scripts" style={{ border: 0, width: '100%', height: '100%' }} />
    </View>
  );
});
