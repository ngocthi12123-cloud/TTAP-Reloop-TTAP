import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RouteMap } from '../components/RouteMap';
import { Button, Card, ErrorText, Pill, Row } from '../components/ui';
import { ApiError, kg, veo, type DriverTrip } from '../lib/api';
import { C, money } from '../lib/config';
import { savedScan, syncScan } from '../lib/syncScan';
import { currentPosition } from '../lib/location';

const say = (t: string, m: string) => (Platform.OS === 'web' ? window.alert(`${t}\n${m}`) : Alert.alert(t, m));

/**
 * Figma D3p (đi đón khách), D3 đến nơi + biểu tượng ReLoop chấm đỏ, D9 (đang chở, có bản đồ), hoàn tất.
 * Chuyến có pin chỉ bắt đầu được khi đã xử lý khai báo trong miniapp ReLoop (quét túi hoặc báo cáo sai).
 */
export default function Trip() {
  const router = useRouter();
  const [trip, setTrip] = useState<DriverTrip | null>(null);
  const [done, setDone] = useState<DriverTrip | null>(null);
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  const updating = useRef(false);
  const pending = useRef(false);
  const epoch = useRef(0);
  const [queued, setQueued] = useState<string | null>(null);
  const lastBattery = useRef<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (updating.current || pending.current || done) return;
    const id = epoch.current;
    pending.current = true;
    try {
      const current = () => veo<{ trip: DriverTrip | null }>('GET', '/veo/driver/trips/current');
      let { trip: next } = await current();
      if (id !== epoch.current) return;
      const batteryId = next?.battery?.id;
      const previous = lastBattery.current;
      lastBattery.current = batteryId ?? null;
      if (!next) {
        if (previous && await savedScan(previous) && id === epoch.current)
          say('Chuyến đã kết thúc', 'Chưa xác nhận nhận pin. Kiểm tra lượt gửi trong ReLoop trước khi giữ túi.');
        if (id === epoch.current) router.replace('/');
        return;
      }
      setTrip(next);
      const scan = batteryId ? await savedScan(batteryId) : null;
      if (id !== epoch.current) return;
      setQueued(scan?.body.qrCode ?? null);
      if (scan) {
        const result = await syncScan(scan);
        if (id !== epoch.current) return;
        setQueued(null);
        setErr(result.result === 'rejected' ? result.message : null);
        if (result.result === 'accepted') {
          next = (await current()).trip;
          if (id !== epoch.current) return;
          if (!next) { router.replace('/'); return; }
          setTrip(next);
        }
      }
      setSyncError(null);
    } catch (e: any) { if (id === epoch.current) setSyncError(e.message); }
    finally { if (id === epoch.current) pending.current = false; }
  }, [done, router]);

  useFocusEffect(useCallback(() => {
    load();
    const timer = setInterval(load, 4000);
    return () => { clearInterval(timer); epoch.current++; pending.current = false; };
  }, [load]));
  useEffect(() => { const tick = () => currentPosition().then((p) => setMe({ lat: p.lat, lng: p.lng })); tick(); const t = setInterval(tick, 10_000); return () => clearInterval(t); }, []);

  const t = done ?? trip;
  const toDropoff = t?.status === 'in_progress' || t?.status === 'completed';
  const map = useMemo(() => !t ? { me } : toDropoff
    ? { me, from: { ...t.pickup, label: 'Đón' }, to: { ...t.dropoff, label: 'Trả' }, route: true }
    : { me, from: me ? { ...me, label: 'Bạn' } : null, to: { ...t.pickup, label: 'Đón khách' }, route: !!me }, [t, me, toDropoff]);

  async function step(s: 'arrived' | 'start' | 'complete') {
    if (!t || updating.current) return;
    epoch.current++; pending.current = false; updating.current = true;
    setBusy(true); setSyncError(null); setErr(null);
    try {
      const r = await veo<DriverTrip>('POST', `/veo/driver/trips/${t.id}/${s}`);
      if (s === 'complete') setDone(r); else setTrip(r);
    } catch (e) {
      const ae = e as ApiError;
      if (ae.code === 'battery_pending') setErr('Khách có gửi pin: mở ReLoop để kiểm tra khai báo, quét tem túi hoặc báo cáo sai khai báo trước khi bắt đầu chuyến.');
      else setErr(ae.message);
    } finally { updating.current = false; setBusy(false); }
  }

  function openReloop() {
    if (!t?.battery) return;
    if (queued && t.battery.status === 'waiting_driver') { void load(); return; }
    router.push({ pathname: '/reloop', params: { start: 'check', submissionId: t.battery.id, dest: JSON.stringify(t.dropoff), pickup: JSON.stringify(t.pickup) } });
  }

  if (!t) return <SafeAreaView style={st.center}>{syncError ? <><ErrorText>{syncError}</ErrorText><Button title="Kiểm tra lại chuyến" onPress={load} /></> : <ActivityIndicator color={C.green} />}</SafeAreaView>;
  const pinWaiting = t.battery?.status === 'waiting_driver';
  const transfer = t.paymentMethod === 'transfer';
  const awaiting = transfer && !t.paid;

  // ---------- Hoàn tất ----------
  if (done) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <View style={{ alignItems: 'center', gap: 8, paddingVertical: 16 }}>
          <View style={st.okIcon}><Ionicons name="checkmark" size={36} color={C.white} /></View>
          <Text style={st.h1}>Hoàn thành chuyến {done.code}</Text>
          <Text style={st.muted}>{done.dropoff.name}</Text>
        </View>
        <Card>
          <Row label="Cước chuyến" value={money(done.fare)} />
          {done.discount > 0 && <Row label="Mã giảm (TTAP bù vào ví)" value={`−${money(done.discount)}`} />}
          <Row label={transfer ? 'Khách chuyển khoản' : 'Thu tiền mặt của khách'} value={money(done.total)} strong />
          <Pill label={transfer ? (done.paid ? 'Đã nhận chuyển khoản' : 'Chờ khách chuyển khoản VietQR') : 'Tiền mặt'} tone={transfer ? (done.paid ? 'green' : 'amber') : 'gray'} />
          {transfer && <Text style={st.muted}>{done.paid ? 'Thu nhập đã được cộng vào ví. Không thu thêm tiền mặt.' : 'Chờ xác nhận chuyển khoản của chuyến cũ.'}</Text>}
        </Card>
        {done.battery?.qrCode && (
          <Card style={{ backgroundColor: C.greenSoft }}>
            <Text style={{ fontWeight: '800', color: C.greenDark }}>Túi pin {done.battery.qrCode} đang trên xe</Text>
            <Text style={st.muted}>Thả vào thùng ReLoop trong 24 giờ để nhận thưởng theo số cân.</Text>
            <Button title="Tìm thùng gần nhất" variant="primary" small onPress={() => router.replace({ pathname: '/reloop', params: { start: 'deposit' } })} />
          </Card>
        )}
        <Button title="Về trang chủ" variant="outline" onPress={() => router.replace('/')} />
      </ScrollView>
    </SafeAreaView>
  );

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <RouteMap data={map} style={{ flex: 1 }} />
      <SafeAreaView edges={['top']} style={st.topBar} pointerEvents="box-none">
        <Pressable accessibilityRole="button" accessibilityLabel="Về trang chủ" onPress={() => router.replace('/')} style={st.round}><Ionicons name="chevron-back" size={22} color={C.ink} /></Pressable>
        <View style={st.stage}><Text style={st.stageText}>{t.status === 'assigned' ? 'Đi đón khách' : t.status === 'arrived' ? 'Đã đến điểm đón' : 'Đang chở khách'}</Text></View>
        {t.hasBattery ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Mở ReLoop${pinWaiting ? ', có khai báo pin cần kiểm tra' : ''}`} onPress={openReloop} style={st.round}>
            <Ionicons name="battery-charging" size={22} color={C.green} />
            {pinWaiting && <View style={st.redDot} />}
          </Pressable>
        ) : <View style={{ width: 46 }} />}
      </SafeAreaView>

      <SafeAreaView edges={['bottom']} style={st.panel}>
        <View style={st.grab} />
        <Text style={st.label}>{toDropoff ? '2. Trả khách' : '1. Đón khách'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={[st.pinDot, { backgroundColor: toDropoff ? C.red : C.green }]} />
          <View style={{ flex: 1 }}>
            <Text style={st.place} numberOfLines={2}>{toDropoff ? t.dropoff.name : t.pickup.name}</Text>
            <Text style={st.muted}>{t.customer.name} · {t.distanceKm} km · {t.vehicleName}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={st.fare}>{money(t.total)}</Text>
            <Pill label={transfer ? (awaiting ? 'Chờ trả trước' : 'Đã thanh toán') : 'Tiền mặt'} tone={transfer ? (awaiting ? 'amber' : 'green') : 'gray'} />
          </View>
        </View>

        {t.hasBattery && t.battery && (
          <Pressable accessibilityRole="button" onPress={openReloop} style={[st.pinCard, pinWaiting && { borderColor: C.red }]}>
            <Ionicons name="battery-charging" size={20} color={C.greenDark} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: C.ink }}>Khách gửi pin · {t.battery.totalCount} viên ≈{kg(t.battery.estimatedGrams)}</Text>
              <Text style={st.muted}>{pinWaiting && queued ? `Tem ${queued} đang chờ gửi. Ứng dụng sẽ tự thử lại.` : pinWaiting ? 'Khi gặp khách: kiểm tra khai báo rồi quét tem túi' : t.battery.qrCode ? `Đã nhận túi ${t.battery.qrCode}` : t.battery.statusLabel}</Text>
            </View>
            {pinWaiting ? <View style={st.badge}><Text style={st.badgeText}>{queued ? 'Chờ gửi' : 'Kiểm tra'}</Text></View> : <Ionicons name="checkmark-circle" size={22} color={C.green} />}
          </Pressable>
        )}

        <View style={st.actions}>
          {[
            { icon: 'chatbubble-ellipses', label: t.unreadMessages ? `Chat (${t.unreadMessages})` : 'Chat', on: () => router.push({ pathname: '/chat', params: { tripId: t.id } }) },
            { icon: 'call', label: 'Gọi', on: () => veo<{ peer: { phone: string } }>('GET', `/veo/trips/${t.id}/messages`).then((r) => Linking.openURL(`tel:${r.peer.phone}`)).catch(() => say('Gọi khách', 'Máy này không gọi điện được.')) },
            { icon: 'shield-checkmark', label: 'Hỗ trợ', on: () => say('Hỗ trợ an toàn', 'Gọi 113 khi khẩn cấp. Tổng đài TTAP: 1900 0000.') },
            { icon: 'ellipsis-horizontal', label: 'Xem thêm', on: () => setMore((m) => !m) }
          ].map((a) => (
            <Pressable key={a.label} accessibilityRole="button" accessibilityLabel={a.label} onPress={a.on} style={st.action}>
              <View style={st.actionIcon}><Ionicons name={a.icon as any} size={20} color={C.greenDark} /></View>
              <Text style={st.actionText}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
        {more && (
          <Card style={{ backgroundColor: C.greenBg }}>
            <Row label="Mã chuyến" value={t.code} />
            <Row label="Điểm đón" value={t.pickup.name} />
            <Row label="Điểm trả" value={t.dropoff.name} />
            {t.discount > 0 && <Row label="Mã giảm" value={`−${money(t.discount)} (TTAP bù)`} />}
          </Card>
        )}
        {awaiting && !toDropoff && <Text style={{fontSize:13,color:C.amber,lineHeight:19}}>Chờ khách thanh toán QR hoặc đổi sang tiền mặt. Trạng thái tự cập nhật.</Text>}
        <ErrorText>{syncError ?? err}</ErrorText>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Điều hướng" icon="navigate" variant="outline" style={{ flex: 1 }} onPress={() => {
            // Dẫn đường ngay trong app (màn /navigate), không mở app bản đồ khác
            const to = toDropoff ? t.dropoff : t.pickup;
            const from = toDropoff ? (me ?? t.pickup) : me;
            router.push({ pathname: '/navigate', params: { lat: String(to.lat), lng: String(to.lng), name: to.name, label: toDropoff ? 'Trả khách' : 'Đón khách',
              ...(from ? { fromLat: String(from.lat), fromLng: String(from.lng) } : {}) } });
          }} />
          {t.status === 'assigned' && <Button title="Đã đến" style={{ flex: 1.4 }} loading={busy} onPress={() => step('arrived')} />}
          {t.status === 'arrived' && (pinWaiting
            ? <Button title={queued ? 'Gửi lại tem' : 'Kiểm tra pin'} style={{ flex: 1.4 }} onPress={openReloop} />
            : <Button title={awaiting ? 'Chờ thanh toán' : 'Bắt đầu chuyến'} disabled={awaiting} style={{ flex: 1.4 }} loading={busy} onPress={() => step('start')} />)}
          {t.status === 'in_progress' && <Button title="Hoàn thành" style={{ flex: 1.4 }} loading={busy} onPress={() => step('complete')} />}
        </View>
      </SafeAreaView>
    </View>
  );
}

const st = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: C.bg },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12 },
  round: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 3 },
  redDot: { position: 'absolute', top: 2, right: 2, width: 14, height: 14, borderRadius: 7, backgroundColor: C.red, borderWidth: 2, borderColor: C.white },
  stage: { backgroundColor: C.dark, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  stageText: { color: C.white, fontWeight: '800' },
  panel: { backgroundColor: C.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, gap: 12, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, elevation: 8 },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.line },
  label: { fontSize: 12, fontWeight: '800', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  pinDot: { width: 12, height: 12, borderRadius: 6 },
  place: { fontSize: 16, fontWeight: '800', color: C.ink },
  muted: { fontSize: 13, color: C.muted },
  fare: { fontSize: 18, fontWeight: '800', color: C.ink },
  pinCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.greenBg, borderRadius: 14, padding: 10, borderWidth: 1.5, borderColor: C.greenSoft },
  badge: { backgroundColor: C.red, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: C.white, fontWeight: '800', fontSize: 12 },
  actions: { flexDirection: 'row', justifyContent: 'space-between' },
  action: { alignItems: 'center', gap: 4, flex: 1 },
  actionIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 12, fontWeight: '600', color: C.ink },
  okIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 20, fontWeight: '800', color: C.ink }
});
