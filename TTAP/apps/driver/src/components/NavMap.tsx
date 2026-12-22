import { forwardRef, useImperativeHandle, useMemo, useRef, type ComponentType } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as WebViewBase } from 'react-native-webview';
import { MAP_BASE_URL } from '../lib/mapHtml';
import { navMapHtml } from '../lib/navMapHtml';

const WebView = WebViewBase as unknown as ComponentType<any>;
export type NavMapHandle = { send: (d: object) => void };
export type NavMapEvent = { type: 'ready' } | { type: 'pick'; index: number } | { type: 'pan' };

/** Bản đồ dẫn đường (điện thoại): WebView chạy Leaflet, app đẩy vị trí và tuyến qua injectJavaScript. */
export const NavMap = forwardRef<NavMapHandle, { onEvent: (e: NavMapEvent) => void; style?: StyleProp<ViewStyle> }>(function NavMap({ onEvent, style }, ref) {
  const wv = useRef<{ injectJavaScript: (js: string) => void }>(null);
  const html = useMemo(() => navMapHtml(), []);
  useImperativeHandle(ref, () => ({ send: (d) => wv.current?.injectJavaScript(`window.nav && window.nav(${JSON.stringify(d)}); true;`) }), []);
  return (
    <View style={[{ backgroundColor: '#E9EFEB', overflow: 'hidden' }, style]} accessibilityLabel="Bản đồ dẫn đường">
      <WebView ref={wv} originWhitelist={['*']} source={{ html, baseUrl: MAP_BASE_URL }} applicationNameForUserAgent="TTAPDriver/1.0 (ReLoop student project)"
        javaScriptEnabled scrollEnabled={false} style={{ flex: 1, backgroundColor: '#E9EFEB' }}
        onMessage={(e: { nativeEvent: { data: string } }) => { try { onEvent(JSON.parse(e.nativeEvent.data)); } catch { /* bỏ qua */ } }} />
    </View>
  );
});
