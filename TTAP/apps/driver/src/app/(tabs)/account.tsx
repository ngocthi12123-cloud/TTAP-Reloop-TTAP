import { DriverAreas } from '../../components/DriverAreas';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Header, Pill, Row } from '../../components/ui';
import { veo } from '../../lib/api';
import { C } from '../../lib/config';
import { miniStorage } from '../../lib/miniStorage';
import { useSession } from '../../lib/session';
import { AccountForms } from '../../components/AccountForms';
import { Avatar } from '../../components/Avatar';
import { DocGrid, useDocUpload } from '../../components/DocPicker';

type Mini = { id: string; name: string; description: string; granted: boolean; scopes: { id: string; label: string }[] };
const ask = (title: string, msg: string) => new Promise<boolean>((resolve) => {
  if (Platform.OS === 'web') return resolve(window.confirm(`${title}\n${msg}`));
  Alert.alert(title, msg, [{ text: 'Hủy', style: 'cancel', onPress: () => resolve(false) }, { text: 'Đồng ý', style: 'destructive', onPress: () => resolve(true) }]);
});

/** Figma D23 – Tài khoản: hồ sơ, xe, miniapp đã cấp quyền (thu hồi), đăng xuất. */
export default function Account() {
  const router = useRouter();
  const { user, logout, refreshUser } = useSession();
  const [minis, setMinis] = useState<Mini[]>([]);
  const docs = useDocUpload(() => { refreshUser().catch(() => {}); });
  useFocusEffect(useCallback(() => { veo<{ miniapps: Mini[] }>('GET', '/veo/miniapps').then((r) => setMinis(r.miniapps)).catch(() => {}); }, []));

  async function revoke(m: Mini) {
    if (!(await ask(`Thu hồi quyền ${m.name}?`, 'Miniapp sẽ phải xin lại quyền lần sau. Dữ liệu miniapp lưu trên máy (lượt quét chờ gửi…) sẽ bị xóa.'))) return;
    await veo('DELETE', `/veo/miniapps/${m.id}/grants`);
    await miniStorage.clear(m.id);
    setMinis((l) => l.map((x) => (x.id === m.id ? { ...x, granted: false } : x)));
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
      <Header title="Tài khoản" back={false} />
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar user={user} size={64} editable onChanged={() => { refreshUser().catch(() => {}); }} />
          <View style={{ flex: 1 }}>
            <Text style={st.name} numberOfLines={2}>{user?.name}</Text>
            <Text style={st.muted}>{user?.phone} · ★ {user?.rating ?? '5.0'}</Text>
            <Text style={st.hint}>Chạm ảnh để đổi ảnh đại diện</Text>
          </View>
        </Card>
        {user && <DriverAreas key={user.id} user={user} onSaved={refreshUser} />}
        {user && <AccountForms user={user} onSaved={refreshUser} />}
        <Card>
          <Text style={st.h2}>Giấy tờ đã nộp</Text>
          <Text style={st.muted}>Chạm từng ô để chụp lại khi giấy tờ hết hạn, mờ hoặc đổi mới. Ảnh mới gửi TTAP xem lại, anh/chị vẫn chạy bình thường.</Text>
          <DocGrid photos={{}} uploaded={user?.documents ?? []} onPick={docs.pickAndUpload} busyKind={docs.busyKind} />
          {docs.err && <Text style={{ color: C.red, fontSize: 13 }} accessibilityRole="alert">{docs.err}</Text>}
          {docs.saved && <Text style={{ color: C.green, fontSize: 13, fontWeight: '700' }}>Đã gửi ảnh mới cho TTAP.</Text>}
        </Card>
        <Card>
          <Text style={st.h2}>Phương tiện</Text>
          <Row label="Loại xe" value={user?.vehicleName ?? '—'} />
          <Row label="Biển số" value={user?.plate ?? '—'} />
          <Text style={st.muted}>Đổi xe hoặc biển số: liên hệ hỗ trợ 1900 0000 để TTAP duyệt lại giấy tờ.</Text>
        </Card>
        <Text style={st.section}>Miniapp đã cấp quyền</Text>
        {minis.map((m) => (
          <Card key={m.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={st.miniIcon}><Ionicons name="battery-charging" size={20} color={C.white} /></View>
              <View style={{ flex: 1 }}><Text style={{ fontWeight: '800', color: C.ink }}>{m.name}</Text><Text style={st.muted}>{m.description}</Text></View>
              <Pill label={m.granted ? 'Đã cấp' : 'Chưa cấp'} tone={m.granted ? 'green' : 'gray'} />
            </View>
            {m.granted && m.scopes.map((s) => <Text key={s.id} style={st.muted}>• {s.label}</Text>)}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button title="Mở" small variant="soft" style={{ flex: 1 }} onPress={() => router.push('/reloop')} />
              {m.granted && <Button title="Thu hồi quyền" small variant="outline" style={{ flex: 1 }} onPress={() => revoke(m)} />}
            </View>
          </Card>
        ))}
        <Pressable accessibilityRole="button" onPress={async () => { if (await ask('Đăng xuất?', 'Anh/chị sẽ ngắt kết nối và không nhận chuyến mới.')) logout(); }} style={st.logout}>
          <Ionicons name="log-out-outline" size={20} color={C.red} /><Text style={{ color: C.red, fontWeight: '800' }}>Đăng xuất</Text>
        </Pressable>
        <Text style={[st.muted, { textAlign: 'center' }]}>TTAP Driver 3.2.1</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 18, fontWeight: '800', color: C.ink },
  h2: { fontSize: 16, fontWeight: '800', color: C.ink },
  muted: { fontSize: 13, color: C.muted },
  hint: { fontSize: 12, color: C.green, fontWeight: '700', marginTop: 2 },
  section: { fontSize: 12, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  miniIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  logout: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.white, borderRadius: 14, minHeight: 52 }
});
