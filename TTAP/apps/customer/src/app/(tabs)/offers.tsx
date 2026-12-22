import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card, ErrorText, Pill } from '../../components/ui';
import { api, money, type Promo } from '../../lib/api';
import { COLORS } from '../../lib/config';

/** Tab Ưu đãi: mã giảm của khách (kể cả mã đổi từ điểm Eco), lối vào kho voucher ReLoop. */
export default function Offers() {
  const router = useRouter();
  const [promos, setPromos] = useState<Promo[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    api<{ promos: Promo[] }>('GET', '/veo/promos').then((r) => { setPromos(r.promos); setErr(null); }).catch((e) => setErr(e.message));
  }, []));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }} edges={['top']}>
      <Text style={s.title} accessibilityRole="header">Ưu đãi</Text>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 }}>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/miniapp', params: { entry: 'home' } })} style={s.banner}>
          <View style={s.bannerIcon}><Ionicons name="leaf" size={22} color="#fff" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.bannerTitle}>Đổi điểm Eco lấy voucher</Text>
            <Text style={s.bannerSub}>Gửi pin cũ qua chuyến xe, đổi điểm lấy mã giảm chuyến và quà đối tác</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#fff" />
        </Pressable>
        <Text style={s.section}>Mã giảm của bạn</Text>
        <ErrorText>{err}</ErrorText>
        {promos?.length === 0 && <Text style={s.muted}>Chưa có mã giảm. Mã đổi từ điểm Eco sẽ hiện ở đây và tự áp khi đặt xe.</Text>}
        {promos?.map((p) => (
          <Card key={p.code} style={s.ticket}>
            <View style={s.ticketLeft}><Text style={s.ticketValue}>{p.discountVnd ? `−${Math.round(p.discountVnd / 1000)}K` : `−${p.discountPct}%`}</Text></View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={s.bold}>{p.title}</Text>
              <Text style={s.muted}>{p.code} · HSD {new Date(p.validTo).toLocaleDateString('vi-VN')}{p.maxVnd ? ` · tối đa ${money(p.maxVnd)}` : ''}</Text>
              {p.source === 'reloop' && <Pill label="Từ điểm Eco ReLoop" tone="green" />}
            </View>
          </Card>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '800', color: COLORS.ink, paddingHorizontal: 16, paddingTop: 12 },
  banner: { backgroundColor: COLORS.green, borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  bannerIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  bannerTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  bannerSub: { color: '#CDEBDC', fontSize: 13 },
  section: { fontSize: 12, fontWeight: '700', color: COLORS.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  ticket: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ticketLeft: { width: 64, height: 64, borderRadius: 14, backgroundColor: COLORS.greenSoft, alignItems: 'center', justifyContent: 'center' },
  ticketValue: { fontSize: 18, fontWeight: '800', color: COLORS.greenDark },
  bold: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted }
});
