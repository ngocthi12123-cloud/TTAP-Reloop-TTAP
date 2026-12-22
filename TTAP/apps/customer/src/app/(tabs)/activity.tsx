import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card, ErrorText, Pill } from '../../components/ui';
import { api, money, type Trip } from '../../lib/api';
import { COLORS } from '../../lib/config';

const ST: Record<string, [string, 'gray' | 'blue' | 'green' | 'red' | 'amber']> = {
  searching: ['Đang tìm tài xế', 'amber'], assigned: ['Tài xế đang đến', 'blue'], arrived: ['Tài xế đã đến', 'blue'], in_progress: ['Đang đi', 'blue'],
  completed: ['Hoàn thành', 'green'], cancelled: ['Đã hủy', 'gray'], no_driver: ['Không có tài xế', 'red']
};

/** Tab Hoạt động: chuyến đang đi và lịch sử chuyến, trạng thái thanh toán, pin gửi kèm. */
export default function Activity() {
  const router = useRouter();
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setTrips((await api<{ trips: Trip[] }>('GET', '/veo/trips')).trips); setErr(null); } catch (e: any) { setErr(e.message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  function open(t: Trip) {
    if (['searching', 'assigned', 'arrived', 'in_progress'].includes(t.status)) router.push('/trip');
    else if (t.status === 'completed' && t.paymentMethod === 'transfer' && !t.paid) router.push({ pathname: '/pay', params: { tripId: t.id } });
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }} edges={['top']}>
      <Text style={s.title} accessibilityRole="header">Hoạt động</Text>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        <ErrorText>{err}</ErrorText>
        {trips?.length === 0 && <Text style={s.muted}>Chưa có chuyến nào. Đặt chuyến đầu tiên ở Trang chủ.</Text>}
        {trips?.map((t) => {
          const st = ST[t.status] ?? [t.status, 'gray'];
          const unpaid = ['assigned','arrived','completed'].includes(t.status) && t.paymentMethod === 'transfer' && !t.paid;
          return (
            <Pressable key={t.id} accessibilityRole="button" onPress={() => open(t)}>
              <Card>
                <View style={s.row}>
                  <Ionicons name={t.vehicleType === 'bike' ? 'bicycle' : 'car-outline'} size={20} color={COLORS.green} />
                  <Text style={[s.bold, { flex: 1 }]} numberOfLines={1}>{t.dropoff.name}</Text>
                  <Text style={s.bold}>{money(t.total)}</Text>
                </View>
                <Text style={s.muted} numberOfLines={1}>Từ {t.pickup.name}</Text>
                <View style={[s.row, { flexWrap: 'wrap' }]}>
                  <Text style={s.small}>{new Date(t.createdAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })} · {t.code}</Text>
                  <Pill label={st[0]} tone={st[1]} />
                  <Pill label={t.paymentMethod === 'transfer' ? (t.refundStatus === 'reversed' ? 'Đã hoàn tác' : t.refundStatus === 'pending' ? 'Chờ hoàn tiền' : t.paid ? 'Đã chuyển khoản' : unpaid ? 'Chưa chuyển khoản' : 'Chuyển khoản') : 'Tiền mặt'} tone={unpaid ? 'amber' : 'gray'} />
                  {t.hasBattery && <Pill label="Kèm pin" tone="green" />}
                </View>
              </Card>
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '800', color: COLORS.ink, paddingHorizontal: 16, paddingTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bold: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted },
  small: { fontSize: 12, color: COLORS.muted }
});
