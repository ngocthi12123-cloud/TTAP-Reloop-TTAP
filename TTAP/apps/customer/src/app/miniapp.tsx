import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../lib/api';
import { API_URL, COLORS, MINIAPP_URL } from '../lib/config';
import { useSession } from '../lib/session';
import { MiniappContainer } from '../components/MiniappContainer';
import { BinScanner } from '../components/BinScanner';
import { Button } from '../components/ui';

type Scope = { id: string; label: string };

/**
 * Khung miniapp do TTAP vẽ: thanh tiêu đề "··· ✕" cố định, WebView cách ly bên dưới,
 * bảng hỏi quyền của TTAP khi miniapp xin liên kết tài khoản lần đầu.
 */
export default function MiniappScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ entry?: string; submissionId?: string }>();
  const entry = params.entry === 'booking' ? 'booking' : params.entry === 'notice' ? 'notice' : 'home';
  const { draft, setDraft } = useSession();
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [scanning, setScanning] = useState(false);
  const scanner = useRef<((code?: string) => void) | null>(null);
  useEffect(() => () => { scanner.current?.(); scanner.current = null; }, []);
  function scanned(code?: string) {
    const finish = scanner.current;
    scanner.current = null;
    setScanning(false);
    finish?.(code);
  }
  const [asking, setAsking] = useState(false);
  const answer = useRef<((v: boolean) => void) | null>(null);

  useEffect(() => {
    api<{ miniapps: { id: string; scopes: Scope[] }[] }>('GET', '/veo/miniapps')
      .then((r) => setScopes(r.miniapps.find((m) => m.id === 'reloop')?.scopes ?? []))
      .catch(() => {});
  }, []);

  // Miniapp gọi API ReLoop; ở bản chạy thử ReLoop chạy chung máy chủ với TTAP
  const url = useMemo(() => `${MINIAPP_URL}${MINIAPP_URL.includes('?') ? '&' : '?'}api=${encodeURIComponent(API_URL)}`, []);

  const deps = {
    appId: 'reloop',
    entry: entry as 'booking' | 'home' | 'notice',
    pickup: draft.pickup,
    submissionId: params.submissionId,
    safeAreaTop: 0,
    scanBin: () => new Promise<string | undefined>((resolve) => {
      if (scanner.current) return resolve(undefined);
      scanner.current = resolve;
      setScanning(true);
    }),
    askPermission: () => new Promise<boolean>((resolve) => { answer.current = resolve; setAsking(true); }),
    onFinish: (r: any) => {
      if (r?.type === 'battery_declared') {
        setDraft((d) => ({ ...d, battery: { submissionId: r.submissionId, code: r.code, totalCount: r.totalCount, estimatedGrams: r.estimatedGrams, estimatedPoints: r.estimatedPoints } }));
      } else if (r?.type === 'battery_removed') {
        setDraft((d) => ({ ...d, battery: null }));
      }
      router.back();
    },
    onClose: () => router.back(),
    toast: (m: string) => (Platform.OS === 'web' ? window.alert(m) : Alert.alert('ReLoop', m))
  };

  function respond(v: boolean) {
    setAsking(false);
    answer.current?.(v);
    answer.current = null;
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: insets.top }}>
      <View style={s.bar}>
        <View style={s.logo}><Ionicons name="battery-charging-outline" size={16} color="#fff" /></View>
        <Text style={s.title}>ReLoop Battery</Text>
        <View style={s.capsule}>
          <Pressable accessibilityRole="button" accessibilityLabel="Tùy chọn miniapp" style={s.capBtn} onPress={() => deps.toast('Miniapp đối tác · đã được TTAP xác minh')}>
            <Ionicons name="ellipsis-horizontal" size={18} color={COLORS.ink} />
          </Pressable>
          <View style={s.capSep} />
          <Pressable accessibilityRole="button" accessibilityLabel="Đóng miniapp" style={s.capBtn} onPress={() => router.back()}>
            <Ionicons name="close" size={18} color={COLORS.ink} />
          </Pressable>
        </View>
      </View>

      <MiniappContainer url={url} deps={deps} />

      {scanning && <BinScanner onResult={scanned} />}
      {asking && (
        <View style={s.scrim} accessibilityViewIsModal>
          <View style={s.sheet}>
            <View style={s.veoRow}><View style={s.veo}><Text style={{ color: '#fff', fontWeight: '800' }}>T</Text></View><Text style={s.veoText}>TTAP · bảo vệ thông tin của bạn</Text></View>
            <Text style={s.sheetTitle} accessibilityRole="header">ReLoop Battery muốn dùng một số thông tin của bạn</Text>
            {scopes.map((sc) => (
              <View key={sc.id} style={s.scope}><Ionicons name="checkmark-circle" size={20} color={COLORS.green} /><Text style={s.scopeText}>{sc.label}</Text></View>
            ))}
            <Text style={s.note}>ReLoop không thấy tên, số điện thoại, số dư ví hay các chuyến không gửi pin. Đổi ý trong Tài khoản.</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Từ chối" variant="outline" style={{ flex: 1 }} onPress={() => respond(false)} />
              <Button title="Cho phép" style={{ flex: 1.4 }} onPress={() => respond(true)} />
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: COLORS.line, backgroundColor: '#fff' },
  logo: { width: 26, height: 26, borderRadius: 8, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: COLORS.ink },
  capsule: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 999, height: 34 },
  capBtn: { width: 44, height: 34, alignItems: 'center', justifyContent: 'center' },
  capSep: { width: 1, height: 18, backgroundColor: '#D1D5DB' },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(17,24,39,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 32, gap: 12 },
  veoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  veo: { width: 28, height: 28, borderRadius: 8, backgroundColor: COLORS.indigo, alignItems: 'center', justifyContent: 'center' },
  veoText: { fontSize: 13, fontWeight: '600', color: COLORS.muted },
  sheetTitle: { fontSize: 19, fontWeight: '700', color: COLORS.ink, lineHeight: 26 },
  scope: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  scopeText: { fontSize: 14, color: COLORS.ink, flex: 1 },
  note: { fontSize: 13, color: '#374151', lineHeight: 19, backgroundColor: '#F9FAFB', padding: 10, borderRadius: 12 }
});
