import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MiniappContainer } from '../components/MiniappContainer';
import type { BridgeDeps } from '../components/miniappBridge';
import { Button } from '../components/ui';
import { veo, type Point } from '../lib/api';
import { openCamera } from '../lib/camera';
import { API_URL, C, MINIAPP_URL } from '../lib/config';

type Scope = { id: string; label: string };
const parse = (s?: string): Point | undefined => { try { return s ? JSON.parse(s) : undefined; } catch { return undefined; } };

/**
 * Khung miniapp ReLoop trong TTAP Driver (Figma: thanh app chủ "··· ✕", bảng quyền RP).
 * Mở từ biểu tượng ReLoop có chấm đỏ ở màn đón khách → vào thẳng màn kiểm tra khai báo (R1).
 */
export default function ReloopHost() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ start?: string; submissionId?: string; dest?: string; pickup?: string }>();
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [asking, setAsking] = useState(false);
  const [toastMsg, setToast] = useState<string | null>(null);
  const answer = useRef<((v: boolean) => void) | null>(null);

  useEffect(() => {
    veo<{ miniapps: { id: string; scopes: Scope[] }[] }>('GET', '/veo/miniapps')
      .then((r) => setScopes(r.miniapps.find((m) => m.id === 'reloop')?.scopes ?? [])).catch(() => {});
  }, []);
  useEffect(() => { if (!toastMsg) return; const t = setTimeout(() => setToast(null), 2800); return () => clearTimeout(t); }, [toastMsg]);

  // Ở bản chạy thử ReLoop chạy chung máy chủ với TTAP; miniapp nhận địa chỉ API qua tham số
  const url = useMemo(() => `${MINIAPP_URL}${MINIAPP_URL.includes('?') ? '&' : '?'}api=${encodeURIComponent(API_URL)}`, []);

  const deps: BridgeDeps = {
    appId: 'reloop',
    context: {
      entry: 'home',
      start: (['check', 'deposit', 'incident', 'home'].includes(params.start ?? '') ? params.start : 'home') as any,
      submissionId: params.submissionId || undefined,
      pickup: parse(params.pickup),
      destination: parse(params.dest)
    },
    askPermission: () => new Promise<boolean>((resolve) => { answer.current = resolve; setAsking(true); }),
    openCamera: (mode, title, hint, binOnly) => openCamera(router, mode, title, hint, binOnly),
    navigate: (to) => router.push({ pathname: '/navigate', params: { lat: String(to.lat), lng: String(to.lng), name: to.name, label: /cấp túi|Kho/i.test(to.name) ? 'Điểm cấp túi' : 'Thùng ReLoop' } }),
    onFinish: (r) => {
      if (r.type === 'declaration_checked') setToast(r.label);
      router.back();
    },
    onClose: () => router.back(),
    toast: (m) => setToast(m)
  };

  function respond(v: boolean) { setAsking(false); answer.current?.(v); answer.current = null; }

  return (
    <View style={{ flex: 1, backgroundColor: C.white, paddingTop: insets.top }}>
      <View style={s.bar}>
        <View style={s.logo}><Ionicons name="battery-charging" size={16} color="#fff" /></View>
        <Text style={s.title}>ReLoop Battery</Text>
        <View style={s.capsule}>
          <Pressable accessibilityRole="button" accessibilityLabel="Tùy chọn miniapp" style={s.capBtn}
            onPress={() => (Platform.OS === 'web' ? setToast('Miniapp đối tác · đã được TTAP xác minh') : Alert.alert('ReLoop Battery', 'Miniapp đối tác, đã được TTAP xác minh. Quản lý quyền trong Tài khoản › Miniapp đã cấp quyền.'))}>
            <Ionicons name="ellipsis-horizontal" size={18} color={C.ink} />
          </Pressable>
          <View style={s.capSep} />
          <Pressable accessibilityRole="button" accessibilityLabel="Đóng miniapp" style={s.capBtn} onPress={() => router.back()}>
            <Ionicons name="close" size={18} color={C.ink} />
          </Pressable>
        </View>
      </View>

      <MiniappContainer url={url} deps={deps} />

      {toastMsg && <View style={s.toast} pointerEvents="none"><Text style={{ color: '#fff', fontSize: 13 }}>{toastMsg}</Text></View>}

      {asking && (
        <View style={s.scrim} accessibilityViewIsModal>
          <View style={[s.sheet, { paddingBottom: 24 + insets.bottom }]}>
            <View style={s.veoRow}><View style={s.veo}><Text style={{ color: '#fff', fontWeight: '800' }}>T</Text></View><Text style={s.veoText}>TTAP Driver · bảo vệ thông tin của bạn</Text></View>
            <Text style={s.sheetTitle} accessibilityRole="header">ReLoop Battery muốn dùng các quyền sau</Text>
            {scopes.map((sc) => (
              <View key={sc.id} style={s.scope}><Ionicons name="checkmark-circle" size={20} color={C.green} /><Text style={s.scopeText}>{sc.label}</Text></View>
            ))}
            <Text style={s.note}>ReLoop không thấy họ tên, số điện thoại, số dư ví hay các chuyến không có pin. Thu hồi bất cứ lúc nào trong Tài khoản.</Text>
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
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: C.line, backgroundColor: '#fff' },
  logo: { width: 26, height: 26, borderRadius: 8, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: C.ink },
  capsule: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 999, height: 34 },
  capBtn: { width: 44, height: 34, alignItems: 'center', justifyContent: 'center' },
  capSep: { width: 1, height: 18, backgroundColor: C.line },
  toast: { position: 'absolute', bottom: 40, alignSelf: 'center', backgroundColor: C.dark, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, maxWidth: '90%' },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(16,35,26,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 12 },
  veoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  veo: { width: 28, height: 28, borderRadius: 8, backgroundColor: C.dark, alignItems: 'center', justifyContent: 'center' },
  veoText: { fontSize: 13, fontWeight: '600', color: C.muted },
  sheetTitle: { fontSize: 19, fontWeight: '800', color: C.ink, lineHeight: 26 },
  scope: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  scopeText: { fontSize: 14, color: C.ink, flex: 1 },
  note: { fontSize: 13, color: C.muted, lineHeight: 19, backgroundColor: C.greenBg, padding: 10, borderRadius: 12 }
});
