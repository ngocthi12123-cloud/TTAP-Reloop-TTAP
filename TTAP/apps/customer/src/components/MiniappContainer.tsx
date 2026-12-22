import { handleBridge, parseRequest, type BridgeDeps } from './miniappBridge';
import { Pressable, Text, View } from 'react-native';
import { useRef, useState, type ComponentType } from 'react';
import { WebView as WebViewBase, type WebViewMessageEvent } from 'react-native-webview';

// Kiểu của react-native-webview 14 chưa khớp RN 0.88 (props bị suy ra thành never) nên nới kiểu ở đây; chạy vẫn bình thường.
const WebView = WebViewBase as unknown as ComponentType<any>;
type WebViewHandle = { injectJavaScript: (js: string) => void };

/**
 * Khung chạy miniapp trên điện thoại: WebView cách ly + JS Bridge.
 * Miniapp gửi yêu cầu bằng window.ReactNativeWebView.postMessage,
 * app chủ trả lời bằng cách gọi window.__veoReceive trong WebView.
 */
export function MiniappContainer({ url, deps }: { url: string; deps: BridgeDeps }) {
  const ref = useRef<WebViewHandle>(null);
  const [failed, setFailed] = useState(false);
  const origin = new URL(url).origin;
  const allowed = (value: string) => {
    try { return new URL(value).origin === origin; } catch { return false; }
  };

  async function onMessage(e: WebViewMessageEvent) {
    if (!allowed(e.nativeEvent.url)) return;
    const req = parseRequest(e.nativeEvent.data);
    if (!req) return;
    const source = ref.current;
    const res = await handleBridge(req, deps);
    if (ref.current !== source) return;
    ref.current?.injectJavaScript(`window.__veoReceive && window.__veoReceive(${JSON.stringify(JSON.stringify(res))}); true;`);
  }

  if (failed) return (
    <View style={{ flex: 1, padding: 24, justifyContent: 'center', gap: 14, backgroundColor: '#F2F8F4' }}>
      <Text accessibilityRole="header" style={{ color: '#183C2B', fontSize: 20, fontWeight: '800' }}>Chưa mở được ReLoop</Text>
      <Text style={{ color: '#365B49', lineHeight: 22 }}>Kiểm tra mạng và máy chủ ReLoop. Nếu vừa quét thùng, hãy xem lại lệnh đang chờ trước khi quét tiếp.</Text>
      <Pressable accessibilityRole="button" onPress={() => setFailed(false)}
        style={{ backgroundColor: '#0E7A4F', borderRadius: 14, padding: 16, alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '700' }}>Tải lại ReLoop</Text>
      </Pressable>
    </View>
  );

  return (
    <WebView
      ref={ref}
      source={{ uri: url }}
      onMessage={onMessage}
      onShouldStartLoadWithRequest={({ url: target, isTopFrame }: { url: string; isTopFrame?: boolean }) =>
        isTopFrame === false || target === 'about:blank' || allowed(target)}
      onError={() => setFailed(true)}
      onContentProcessDidTerminate={() => setFailed(true)}
      onRenderProcessGone={() => setFailed(true)}
      originWhitelist={['http://*', 'https://*']}
      setSupportMultipleWindows={false}
      javaScriptEnabled
      domStorageEnabled
      style={{ flex: 1, backgroundColor: '#F2F8F4' }}
    />
  );
}
