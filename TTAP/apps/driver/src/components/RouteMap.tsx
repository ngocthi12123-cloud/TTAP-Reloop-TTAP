import { useEffect, useMemo, useRef, type ComponentType } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as WebViewBase } from 'react-native-webview';
import { MAP_BASE_URL, mapHtml, type MapData } from '../lib/mapHtml';

const WebView = WebViewBase as unknown as ComponentType<any>;
// Định danh app trong User-Agent khi tải ô bản đồ (chính sách OpenStreetMap)
const APP_UA = 'TTAPDriver/1.0 (ReLoop student project)';

/** Bản đồ tuyến đường (điện thoại): WebView chạy Leaflet. */
export function RouteMap({ data, style }: { data: MapData; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<{ injectJavaScript: (js: string) => void }>(null);
  const html = useMemo(() => mapHtml(data), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ref.current?.injectJavaScript(`window.update && window.update(${JSON.stringify(data)}); true;`); }, [data]);
  return (
    <View style={[{ backgroundColor: '#E9EFEB', overflow: 'hidden' }, style]} accessibilityLabel="Bản đồ tuyến đường">
      <WebView ref={ref} onLoad={() => ref.current?.injectJavaScript(`window.update && window.update(${JSON.stringify(data)}); true;`)} originWhitelist={['*']} source={{ html, baseUrl: MAP_BASE_URL }} applicationNameForUserAgent={APP_UA} javaScriptEnabled scrollEnabled={false} style={{ flex: 1, backgroundColor: '#E9EFEB' }} />
    </View>
  );
}
