import { forwardRef, useImperativeHandle, useMemo, useRef, type ComponentType } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as WebViewBase } from 'react-native-webview';
import { MAP_BASE_URL } from '../lib/mapHtml';
import { pickMapHtml } from '../lib/pickMapHtml';

const WebView = WebViewBase as unknown as ComponentType<any>;
export type PickMapHandle = { moveTo: (p: { lat: number; lng: number }) => void };
export type PickMapEvent = { type: 'moving' } | { type: 'center'; lat: number; lng: number };
type Props = { start: { lat: number; lng: number }; color: string; onEvent: (e: PickMapEvent) => void; style?: StyleProp<ViewStyle> };

/** Bản đồ chọn điểm bằng ghim (điện thoại) */
export const PickMap = forwardRef<PickMapHandle, Props>(function PickMap({ start, color, onEvent, style }, ref) {
  const wv = useRef<{ injectJavaScript: (js: string) => void }>(null);
  const html = useMemo(() => pickMapHtml(start, color), []); // eslint-disable-line react-hooks/exhaustive-deps
  useImperativeHandle(ref, () => ({ moveTo: (p) => wv.current?.injectJavaScript(`window.pick && window.pick(${JSON.stringify({ center: p, zoom: 17 })}); true;`) }), []);
  return (
    <View style={[{ backgroundColor: '#E9EFEB', overflow: 'hidden' }, style]} accessibilityLabel="Bản đồ chọn điểm, kéo để đặt ghim">
      <WebView ref={wv} originWhitelist={['*']} source={{ html, baseUrl: MAP_BASE_URL }} applicationNameForUserAgent="TTAP/1.0 (ReLoop student project)"
        javaScriptEnabled style={{ flex: 1, backgroundColor: '#E9EFEB' }}
        onMessage={(e: { nativeEvent: { data: string } }) => { try { onEvent(JSON.parse(e.nativeEvent.data)); } catch { /* bỏ qua */ } }} />
    </View>
  );
});
