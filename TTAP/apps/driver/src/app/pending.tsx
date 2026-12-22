import { DriverAreas } from '../components/DriverAreas';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorText } from '../components/ui';
import { veo } from '../lib/api';
import { C } from '../lib/config';
import { useSession } from '../lib/session';
import { DocGrid, useDocUpload } from '../components/DocPicker';

/** Figma DR5 – Hồ sơ đang được duyệt. Bản demo có nút giả lập TTAP duyệt hồ sơ. */
export default function Pending() {
  const { user, refreshUser, logout } = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sent = user?.profile?.submittedAt ? new Date(user.profile.submittedAt) : new Date();

  // Quản trị duyệt trên web: tự chuyển sang trang chủ khi hồ sơ được duyệt
  useEffect(() => { const t = setInterval(() => { refreshUser().catch(() => {}); }, 5000); return () => clearInterval(t); }, [refreshUser]);
  const rejected = user?.driverStatus === 'rejected';
  const docs = useDocUpload(() => { refreshUser().catch(() => {}); });
  async function resubmit() {
    setBusy(true); setErr(null);
    try { await veo('POST', '/veo/driver/resubmit'); await refreshUser(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  async function approve() {
    setBusy(true); setErr(null);
    try { await veo('POST', '/veo/driver/demo-approve'); await refreshUser(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const support = () => (Platform.OS === 'web' ? window.alert('Tổng đài hỗ trợ tài xế: 1900 0000') : Alert.alert('Hỗ trợ', 'Gọi 1900 0000', [{ text: 'Đóng' }, { text: 'Gọi', onPress: () => Linking.openURL('tel:19000000') }]));

  const steps = [
    { t: 'Gửi hồ sơ', s: sent.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), done: true },
    { t: 'TTAP kiểm tra giấy tờ', s: rejected ? 'Cần bổ sung' : 'Đang xử lý · quản trị duyệt trên web', now: true },
    { t: 'Tập huấn an toàn online', s: '30 phút, làm trong app' },
    { t: 'Kích hoạt tài khoản, lên ca', s: 'Sau khi đạt tập huấn' }
  ];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 20, gap: 14 }}>
        <Text style={st.small}>Hồ sơ tài xế · {user?.phone}</Text>
        <Text style={st.h1} accessibilityRole="header">{rejected ? 'Hồ sơ chưa được duyệt' : 'Hồ sơ đang được duyệt'}</Text>
        {rejected && (
          <View style={[st.card, { backgroundColor: C.redSoft }]} accessibilityRole="alert">
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Ionicons name="alert-circle" size={22} color={C.red} /><Text style={{ fontWeight: '800', color: C.red, fontSize: 16 }}>TTAP cần anh/chị bổ sung</Text>
            </View>
            <Text style={{ color: C.ink, lineHeight: 20 }}>Lý do: {user?.reviewNote ?? 'Liên hệ hỗ trợ để biết thêm'}</Text>
            <Text style={st.small}>Bổ sung giấy tờ theo yêu cầu rồi bấm gửi lại, TTAP sẽ duyệt lại hồ sơ.</Text>
            <Button title="Đã bổ sung · Gửi lại hồ sơ" onPress={resubmit} loading={busy} />
          </View>
        )}
        {!rejected && <View style={st.card}>
          <View style={st.clock}><Ionicons name="time-outline" size={34} color="#D98A00" /></View>
          <Text style={st.h2}>TTAP đã nhận hồ sơ</Text>
          <Text style={st.muted}>TTAP kiểm tra giấy tờ trong 1–2 ngày làm việc và báo kết quả qua SMS tới {user?.phone}.</Text>
          <Text style={st.muted}>{user?.name} · {user?.vehicleName} · {user?.plate}</Text>
        </View>}
        {user && <DriverAreas key={user.id} user={user} onSaved={refreshUser} />}
        <View style={st.card}>
          <Text style={{ fontWeight: '800', color: C.ink }}>Ảnh giấy tờ đã gửi</Text>
          <Text style={st.small}>{rejected ? 'Chạm vào ô cần bổ sung để chụp lại, ảnh gửi ngay.' : 'Chạm để chụp lại nếu ảnh bị mờ.'}</Text>
          <DocGrid photos={{}} uploaded={user?.documents ?? []} onPick={docs.pickAndUpload} busyKind={docs.busyKind} />
          {docs.err && <ErrorText>{docs.err}</ErrorText>}
        </View>
        <View style={st.card}>
          {steps.map((x) => (
            <View key={x.t} style={st.step}>
              <Ionicons name={x.done ? 'checkmark-circle' : x.now ? 'ellipse' : 'ellipse-outline'} size={20} color={x.done ? C.green : x.now ? '#D98A00' : C.subtle} />
              <View style={{ flex: 1 }}><Text style={{ fontWeight: '700', color: C.ink }}>{x.t}</Text><Text style={st.small}>{x.s}</Text></View>
            </View>
          ))}
        </View>
        {!rejected && <View style={st.demo}>
          <Button title="Mô phỏng duyệt hồ sơ" onPress={approve} loading={busy} />
        </View>}
        <ErrorText>{err}</ErrorText>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Liên hệ hỗ trợ" variant="outline" onPress={support} style={{ flex: 1 }} />
          <Button title="Đăng xuất" variant="outline" onPress={logout} style={{ flex: 1 }} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  h1: { fontSize: 22, fontWeight: '800', color: C.ink },
  h2: { fontSize: 18, fontWeight: '800', color: C.ink, textAlign: 'center' },
  small: { fontSize: 12, color: C.muted },
  muted: { fontSize: 14, color: C.muted, textAlign: 'center', lineHeight: 20 },
  card: { backgroundColor: C.white, borderRadius: 16, padding: 16, gap: 10 },
  clock: { alignSelf: 'center', width: 64, height: 64, borderRadius: 32, backgroundColor: '#FFF4DF', alignItems: 'center', justifyContent: 'center' },
  step: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  demo: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.green, borderRadius: 16, padding: 12, gap: 8 }
});
