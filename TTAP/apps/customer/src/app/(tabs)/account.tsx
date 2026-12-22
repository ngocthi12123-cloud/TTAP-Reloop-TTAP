import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../lib/api';
import { COLORS } from '../../lib/config';
import { useSession } from '../../lib/session';
import { getSaved, type Saved } from '../../lib/location';
import { Button, Card, ErrorText } from '../../components/ui';
import { AccountForms } from '../../components/AccountForms';

/** Tài khoản: quyền miniapp (thu hồi = ReLoop không lấy được phiên mới), đăng xuất. */
export default function Account() {
  const router = useRouter();
  const { user, logout, draft, refreshUser } = useSession();
  const [saved, setSavedState] = useState<Saved>({});
  useFocusEffect(useCallback(() => { getSaved().then(setSavedState); }, []));
  const [granted, setGranted] = useState<boolean | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ miniapps: { id: string; granted: boolean }[] }>('GET', '/veo/miniapps').then((r) => setGranted(!!r.miniapps.find((m) => m.id === 'reloop')?.granted)).catch((e) => setErr(e.message));
  }, []);

  async function toggle(v: boolean) {
    setErr(null);
    try {
      await api(v ? 'POST' : 'DELETE', '/veo/miniapps/reloop/grants');
      setGranted(v);
    } catch (e: any) { setErr(e.message); }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }} edges={['top']}>
      <View style={s.top}>
        <Text style={s.title} accessibilityRole="header">Tài khoản</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <Card>
          <Text style={s.name}>{user?.name}</Text>
          <Text style={s.muted}>{user?.phone}{user?.email ? ` · ${user.email}` : ''}</Text>
        </Card>
        {user && <AccountForms user={user} onSaved={refreshUser} />}
        <Card>
          <Text style={s.bold}>Địa điểm đã lưu</Text>
          {(['home', 'work'] as const).map((k) => (
            <Pressable key={k} accessibilityRole="button" onPress={() => router.push({ pathname: '/pick-map', params: { field: 'dropoff', lat: String(saved[k]?.lat ?? draft.pickup.lat), lng: String(saved[k]?.lng ?? draft.pickup.lng), saveAs: k } })}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
              <Ionicons name={k === 'home' ? 'home-outline' : 'briefcase-outline'} size={20} color={COLORS.green} />
              <View style={{ flex: 1 }}><Text style={s.bold}>{k === 'home' ? 'Nhà' : 'Công ty'}</Text><Text style={s.muted} numberOfLines={1}>{saved[k]?.name ?? 'Chưa đặt · chạm để chọn trên bản đồ'}</Text></View>
              <Ionicons name="create-outline" size={18} color={COLORS.subtle} />
            </Pressable>
          ))}
        </Card>
        <Card>
          <Text style={s.bold}>Miniapp đã liên kết</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={s.icon}><Ionicons name="battery-charging-outline" size={18} color="#fff" /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.bold}>ReLoop Battery · Gửi pin cũ</Text>
              <Text style={s.muted}>{granted === null ? '…' : granted ? 'Đang cho phép dùng mã tài khoản, mã chuyến, vị trí giao nhận' : 'Đã tắt · ReLoop không nhận được dữ liệu mới'}</Text>
            </View>
            <Switch accessibilityLabel="Cho phép ReLoop" value={!!granted} onValueChange={toggle} trackColor={{ true: COLORS.indigo }} />
          </View>
          <Text style={s.small}>Tắt ReLoop hoặc yêu cầu xóa dữ liệu: mở ReLoop › Quyền riêng tư.</Text>
        </Card>
        <ErrorText>{err}</ErrorText>
        <Button title="Đăng xuất" variant="outline" onPress={logout} />
        <Text style={[s.muted, { textAlign: 'center' }]}>TTAP 3.2.1</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 12 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '800', color: COLORS.ink },
  name: { fontSize: 20, fontWeight: '700', color: COLORS.ink },
  bold: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted, lineHeight: 19 },
  small: { fontSize: 12, color: COLORS.muted },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center' }
});
