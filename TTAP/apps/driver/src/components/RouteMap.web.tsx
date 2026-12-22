import { useEffect, useMemo, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { mapHtml, type MapData } from '../lib/mapHtml';

/** Bản đồ tuyến đường (bản web): iframe chạy Leaflet. */
export function RouteMap({ data, style }: { data: MapData; style?: StyleProp<ViewStyle> }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => mapHtml(data), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { frame.current?.contentWindow?.postMessage(JSON.stringify({ __map: data }), '*'); }, [data]);
  return (
    <View style={[{ backgroundColor: '#E9EFEB', overflow: 'hidden' }, style]} accessibilityLabel="Bản đồ tuyến đường">
      <iframe ref={frame} onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ __map: data }), '*')} srcDoc={html} title="Bản đồ" sandbox="allow-scripts" style={{ border: 0, width: '100%', height: '100%' }} />
    </View>
  );
}
