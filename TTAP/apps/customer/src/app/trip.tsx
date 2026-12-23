import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, kg, money, type Trip } from '../lib/api';
import { COLORS } from '../lib/config';
import { Button, Card, ErrorText, Pill } from '../components/ui';
import { RouteMap } from '../components/RouteMap';

const STATUS: Record<Trip['status'], { title: string; sub: string }> = {
  searching: { title: 'Đang tìm tài xế…', sub: 'Thường mất dưới 1 phút' },
  assigned: { title: 'Tài xế đang đến điểm đón', sub: '' },
  arrived: { title: 'Tài xế đã đến điểm đón', sub: '' },
  in_progress: { title: 'Đang trên đường tới điểm đến', sub: '' },
  completed: { title: 'Bạn đã đến nơi', sub: 'Cảm ơn bạn đã đi cùng TTAP' },
  cancelled: { title: 'Chuyến đã hủy', sub: '' },
  no_driver: { title: 'Chưa tìm được tài xế', sub: 'Hãy thử đặt lại sau ít phút' }
};
const PIN_TONE: Record<string, 'gray' | 'blue' | 'green' | 'red' | 'amber'> = { waiting_driver: 'gray', picked_up: 'blue', rejected: 'red', draft: 'amber', deposited: 'green', completed: 'green', on_hold: 'amber' };

/** K5 / K6 – theo dõi chuyến: tìm tài xế (FR-22), bản đồ, trạng thái pin (FR-27), thanh toán trước khi đi. */
export default function TripScreen() {
  const router = useRouter();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const openedPay = useRef('');

  const [syncError, setSyncError] = useState<string | null>(null);
  const retryLoad = useRef<null | (() => Promise<void>)>(null);
  const action = useRef(false);
  const epoch = useRef(0);
  useFocusEffect(useCallback(() => {
    let alive = true, pending = false;
    const load = async () => {
      if (pending || action.current) return;
      const id = epoch.current;
      pending = true;
      try {
        const { trip } = await api<{ trip: Trip | null }>('GET', '/veo/trips/current');
        if (alive && id === epoch.current) {
          setTrip(trip); setSyncError(trip ? null : 'Không tìm thấy chuyến gần đây.');
        }
      } catch (e: any) {
        if (alive && id === epoch.current) setSyncError(e.message);
      } finally { pending = false; }
    };
    retryLoad.current = load;
    void load();
    const timer = setInterval(load, 3000);
    return () => { alive = false; retryLoad.current = null; clearInterval(timer); };
  }, []));

  async function callDriver() {
    if (!trip) return;
    try {
      const r = await api<{ peer: { phone: string } }>('GET', `/veo/trips/${trip.id}/messages`);
      await Linking.openURL(`tel:${r.peer.phone}`);
    } catch (e: any) { setErr(e.message ?? 'Không gọi được'); }
  }

  async function cancel() {
    if (!trip || action.current) return;
    action.current = true; epoch.current++;
    setBusy(true); setErr(null);
    try { setTrip(await api<Trip>('POST', `/veo/trips/${trip.id}/cancel`)); } catch (e: any) { setErr(e.message); } finally { action.current = false; setBusy(false); }
  }

  // One automatic prompt per matched trip. Back returns to tracking and keeps a manual button.
  useEffect(() => {
    if (trip && ['assigned','arrived'].includes(trip.status) && trip.paymentMethod === 'transfer'
        && !trip.paid && openedPay.current !== trip.id && !action.current) {
      openedPay.current = trip.id;
      router.push({ pathname: '/pay', params: { tripId: trip.id } });
    }
  }, [trip, router]);

  const map = useMemo(() => {
    if (!trip) return {};
    const d = trip.driver?.lat != null ? { lat: trip.driver.lat, lng: trip.driver.lng! } : null;
    return ['assigned', 'arrived'].includes(trip.status) && d
      ? { me: null, from: { ...d, label: 'Tài xế' }, to: { ...trip.pickup, label: 'Đón' }, route: true }
      : { me: trip.status === 'in_progress' ? d : null, from: { ...trip.pickup, label: 'Đón' }, to: { ...trip.dropoff, label: 'Đến' }, route: true };
  }, [trip?.status, trip?.driver?.lat, trip?.driver?.lng, trip?.pickup, trip?.dropoff]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!trip) return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text>{syncError ?? 'Đang tải…'}</Text>
    {syncError && <Button title="Kiểm tra lại" onPress={() => void retryLoad.current?.()} />}</SafeAreaView>;
  const st = STATUS[trip.status];
  const done = ['completed', 'cancelled', 'no_driver'].includes(trip.status);
  const transfer = trip.paymentMethod === 'transfer';
  const needsPayment = transfer && !trip.paid && ['assigned','arrived','completed'].includes(trip.status);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }} edges={['top']}>
      <View>
        <RouteMap data={map} style={{ height: 240 }} />
        <View style={s.status}><Text style={s.statusText}>{st.title}</Text></View>
      </View>
      <ScrollView style={s.sheet} contentContainerStyle={{ gap: 12, paddingBottom: 28 }}>
        {st.sub ? <Text style={s.muted}>{st.sub}</Text> : null}
        {trip.batterySyncPending && (
          <Text style={s.heldText} accessibilityRole="alert">Đang xác nhận lượt gửi với ReLoop. Bạn giữ pin và chờ cập nhật trước khi giao cho tài xế nhé.</Text>
        )}
        {trip.status === 'searching' && trip.hasBattery && !trip.batterySyncPending && (
          <Text style={s.muted}>Chuyến có gửi pin: TTAP ưu tiên tài xế ReLoop đang bật nhận pin trong bán kính 3 km. Nếu không có, bạn vẫn có xe từ tài xế gần nhất và pin được giữ cho chuyến sau.</Text>
        )}

        {trip.batteryHeld && (
          <View style={s.held} accessibilityRole="alert">
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <View style={s.heldIcon}><Text style={{ color: '#fff', fontWeight: '800' }}>!</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={s.heldTitle}>Tài xế hiện tại không nhận thu gom pin</Text>
                <Text style={s.heldText}>{trip.batteryHeld.reason}.</Text>
              </View>
            </View>
            <Text style={s.heldText}>
              Chuyến xe vẫn đi bình thường. Lượt gửi{trip.batteryHeld.code ? ` ${trip.batteryHeld.code}` : ''} đã chuyển về “Chờ ghép” và sẽ tự gửi kèm lần đặt xe sau khi có tài xế ReLoop. Bạn cứ giữ túi pin nhé.
            </Text>
            <Button title="Xem lựa chọn khác" variant="outline" small
              onPress={() => router.push({ pathname: '/miniapp', params: { entry: 'notice', submissionId: trip.batteryHeld!.submissionId } })} />
          </View>
        )}

        {trip.driver && (
          <View style={s.driver}>
            <View style={s.avatar}><Text style={{ fontWeight: '800', color: COLORS.indigo, fontSize: 18 }}>{trip.driver.name.split(' ').map((w) => w[0]).slice(-2).join('')}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={s.bold}>{trip.driver.name}</Text>
              <Text style={s.muted}>{trip.driver.rating.toLocaleString('vi-VN')}★ · {trip.driver.vehicleName}</Text>
            </View>
            <View style={s.plate}><Text style={{ fontWeight: '700' }}>{trip.driver.plate}</Text></View>
          </View>
        )}
        {trip.driver && ['assigned', 'arrived', 'in_progress'].includes(trip.status) && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Nhắn tin tài xế${trip.unreadMessages ? `, ${trip.unreadMessages} tin mới` : ''}`}
              onPress={() => router.push({ pathname: '/chat', params: { tripId: trip.id } })} style={s.talk}>
              <Ionicons name="chatbubble-ellipses" size={20} color={COLORS.greenDark} /><Text style={s.talkText}>Nhắn tin</Text>
              {!!trip.unreadMessages && <View style={s.unread}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{trip.unreadMessages}</Text></View>}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Gọi tài xế" onPress={callDriver} style={s.talk}>
              <Ionicons name="call" size={20} color={COLORS.greenDark} /><Text style={s.talkText}>Gọi</Text>
            </Pressable>
          </View>
        )}

        {trip.battery && (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/miniapp', params: { entry: 'home' } })}>
            <Card style={{ backgroundColor: COLORS.greenSoft }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="battery-charging-outline" size={20} color={COLORS.green} />
                <Text style={[s.bold, { flex: 1, color: COLORS.greenDark }]}>Gửi pin · {trip.battery.totalCount} viên · ≈{kg(trip.battery.estimatedGrams)} kg</Text>
              </View>
              <Pill label={trip.battery.statusLabel} tone={PIN_TONE[trip.battery.status] ?? 'green'} />
              <Text style={{ fontSize: 13, color: COLORS.greenDark }}>
                {trip.battery.status === 'picked_up' ? `Tài xế đã nhận pin · túi ${trip.battery.qrCode}. Điểm Eco cộng sau khi thùng cân.`
                  : trip.battery.status === 'rejected' ? 'Tài xế không nhận pin. Chuyến xe vẫn tiếp tục.'
                  : ['deposited', 'completed', 'on_hold'].includes(trip.battery.status) ? 'Túi pin đã vào thùng. Xem kết quả cân trong ReLoop.'
                  : 'Tài xế sẽ đưa túi và quét tem khi đón bạn.'}
              </Text>
            </Card>
          </Pressable>
        )}

        <Card style={{ backgroundColor: COLORS.greenBg }}>
          <Text style={s.small}>{trip.code} · {trip.vehicleName} · {trip.distanceKm.toLocaleString('vi-VN')} km</Text>
          <Text style={s.bold}>{trip.pickup.name} → {trip.dropoff.name}</Text>
          {trip.discount > 0 && <View style={s.line}><Text style={s.muted}>Cước {money(trip.fare)} · mã {trip.promoCode}</Text><Text style={s.muted}>−{money(trip.discount)}</Text></View>}
          <View style={s.line}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name={transfer ? 'qr-code-outline' : 'cash-outline'} size={18} color={COLORS.green} />
              <Text style={s.bold}>{transfer ? 'Chuyển khoản · VietQR' : 'Tiền mặt'}</Text>
            </View>
            <Text style={[s.bold, { fontSize: 18 }]}>{money(trip.total)}</Text>
          </View>
          {transfer && !done && <Pill label={trip.paid ? 'Đã thanh toán' : trip.status==='searching' ? 'Chờ tài xế nhận chuyến' : 'Chờ thanh toán'} tone={trip.paid ? 'green' : 'amber'} />}
          {trip.refundStatus && <Text style={s.muted}>{trip.refundStatus === 'reversed'
            ? 'Đã hoàn tác thanh toán thử nghiệm. Không phát sinh chuyển tiền.'
            : 'Đã ghi nhận yêu cầu hoàn tiền. Hãy liên hệ hỗ trợ để đối soát.'}</Text>}
          {trip.status === 'completed' && (transfer
            ? <Pill label={trip.paid ? 'Đã thanh toán' : 'Chưa thanh toán'} tone={trip.paid ? 'green' : 'amber'} />
            : <Text style={s.muted}>Trả {money(trip.total)} tiền mặt cho tài xế.</Text>)}
        </Card>
        {needsPayment && <Button title={`Thanh toán VietQR · ${money(trip.total)}`} onPress={() => router.push({ pathname: '/pay', params: { tripId: trip.id } })} />}
        <ErrorText>{syncError ?? err}</ErrorText>

        {transfer && trip.paid && !done && trip.total > 0 && <Text style={s.muted}>Nếu hủy chuyến sau khi trả trước, TTAP sẽ ghi nhận yêu cầu hoàn tiền.</Text>}
        {!done && ['searching', 'assigned', 'arrived'].includes(trip.status) && <Button title="Hủy chuyến" variant="outline" onPress={cancel} loading={busy} />}
        {done && <Button title="Về trang chủ" onPress={() => router.replace('/')} />}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  status: { position: 'absolute', left: 16, right: 16, top: 12, backgroundColor: COLORS.dark, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12 },
  statusText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  sheet: { flex: 1, marginTop: -20, backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 18 },
  driver: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: COLORS.greenSoft, alignItems: 'center', justifyContent: 'center' },
  plate: { backgroundColor: COLORS.greenBg, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  bold: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted, lineHeight: 19 },
  small: { fontSize: 12, color: COLORS.muted },
  talk: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: 14, backgroundColor: COLORS.greenSoft },
  talkText: { fontWeight: '800', color: COLORS.greenDark },
  unread: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: COLORS.red, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  held: { backgroundColor: '#FDF1E6', borderRadius: 16, padding: 14, gap: 8 },
  heldIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#B54708', alignItems: 'center', justifyContent: 'center' },
  heldTitle: { fontSize: 15, fontWeight: '800', color: '#B54708' },
  heldText: { fontSize: 13, lineHeight: 19, color: '#6B4B2E' }
});
