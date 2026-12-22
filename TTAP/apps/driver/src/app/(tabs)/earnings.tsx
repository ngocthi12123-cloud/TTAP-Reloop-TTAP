import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Header, Pill } from '../../components/ui';
import { veo } from '../../lib/api';
import { C, money } from '../../lib/config';

type E = { period: string; total: number; tripIncome: number; reloopPaid: number; trips: number; recentTrips: { code: string; fare: number; income: number; paymentMethod: string; at: string; dropoff: string }[] };
const P = { day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này' } as const;

/** Figma D20 – Thu nhập: chuyến xe (80% cước) + thưởng ReLoop đã chi về ví. */
export default function Earnings() {
  const router = useRouter();
  const [period, setPeriod] = useState<keyof typeof P>('day');
  const [e, setE] = useState<E | null>(null);
  useFocusEffect(useCallback(() => { veo<E>('GET', `/veo/driver/earnings?period=${period}`).then(setE).catch(() => {}); }, [period]));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
      <Header title="Thu nhập" back={false} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <View style={st.tabs}>
          {(Object.keys(P) as (keyof typeof P)[]).map((k) => (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: period === k }} onPress={() => setPeriod(k)} style={[st.tab, period === k && st.tabOn]}>
              <Text style={[st.tabText, period === k && { color: C.white }]}>{P[k]}</Text>
            </Pressable>
          ))}
        </View>
        <View style={st.hero}>
          <Text style={st.heroSub}>Tổng thu nhập · {P[period].toLowerCase()}</Text>
          <Text style={st.heroNum}>{e ? money(e.total) : '…'}</Text>
          <Text style={st.heroSub}>{e?.trips ?? 0} chuyến hoàn thành</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Card style={{ flex: 1 }}><Text style={st.muted}>Chuyến xe</Text><Text style={st.big}>{e ? money(e.tripIncome) : '…'}</Text><Text style={st.muted}>80% cước</Text></Card>
          <Card style={{ flex: 1 }}><Text style={st.muted}>Thưởng ReLoop</Text><Text style={st.big}>{e ? money(e.reloopPaid) : '…'}</Text><Text style={st.muted}>đã chi về ví</Text></Card>
        </View>
        <Button title="Thu nhập ReLoop chi tiết" icon="battery-charging" variant="soft" onPress={() => router.push({ pathname: '/reloop', params: { start: 'home' } })} />
        <Text style={st.section}>Chuyến gần đây</Text>
        <Card style={{ paddingVertical: 4 }}>
          {!e?.recentTrips.length && <Text style={[st.muted, { padding: 8 }]}>Chưa có chuyến nào trong kỳ này.</Text>}
          {e?.recentTrips.map((t) => (
            <View key={t.code} style={st.item}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: C.ink }} numberOfLines={1}>{t.code} · {t.dropoff}</Text>
                <Text style={st.muted}>{new Date(t.at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })} · cước {money(t.fare)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text style={{ fontWeight: '800', color: C.greenDark }}>+{money(t.income)}</Text>
                <Pill label={t.paymentMethod === 'transfer' ? 'Chuyển khoản' : 'Tiền mặt'} tone={t.paymentMethod === 'transfer' ? 'blue' : 'gray'} />
              </View>
            </View>
          ))}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  tabs: { flexDirection: 'row', backgroundColor: C.white, borderRadius: 12, padding: 4, gap: 4 },
  tab: { flex: 1, minHeight: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: C.green },
  tabText: { fontWeight: '700', color: C.muted },
  hero: { backgroundColor: C.green, borderRadius: 20, padding: 16, gap: 4 },
  heroSub: { color: '#CDEBDC', fontSize: 13 },
  heroNum: { color: C.white, fontSize: 34, fontWeight: '800' },
  muted: { fontSize: 12, color: C.muted },
  big: { fontSize: 18, fontWeight: '800', color: C.ink },
  section: { fontSize: 12, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line }
});
