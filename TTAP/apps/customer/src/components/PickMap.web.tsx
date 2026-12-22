import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { pickMapHtml } from '../lib/pickMapHtml';
import type { PickMapEvent, PickMapHandle } from './PickMap';

type Props = { start: { lat: number; lng: number }; color: string; onEvent: (e: PickMapEvent) => void; style?: StyleProp<ViewStyle> };

/** Bản đồ chọn điểm bằng ghim (bản web) */
export const PickMap = forwardRef<PickMapHandle, Props>(function PickMap({ start, color, onEvent, style }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => pickMapHtml(start, color), []); // eslint-disable-line react-hooks/exhaustive-deps
  const cb = useRef(onEvent); cb.current = onEvent;
  useImperativeHandle(ref, () => ({ moveTo: (p) => frame.current?.contentWindow?.postMessage(JSON.stringify({ __pickCmd: { center: p, zoom: 17 } }), '*') }), []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      try { const m = JSON.parse(e.data); if (m.__pick) cb.current(m.__pick); } catch { /* bỏ qua */ }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  return (
    <View style={[{ backgroundColor: '#E9EFEB', overflow: 'hidden' }, style]} accessibilityLabel="Bản đồ chọn điểm, kéo để đặt ghim">
      <iframe ref={frame} srcDoc={html} title="Bản đồ chọn điểm" sandbox="allow-scripts" style={{ border: 0, width: '100%', height: '100%' }} />
    </View>
  );
});
