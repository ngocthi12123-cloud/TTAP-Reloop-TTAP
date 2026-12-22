import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type HeldBattery, type Notification, type Point, type Trip } from '../../lib/api';
import { COLORS } from '../../lib/config';
import { useSession } from '../../lib/session';
import { addressOf, getSaved, label, myPosition, type Saved } from '../../lib/location';
import { Ionicons } from '@expo/vector-icons';
import { Card, Pill } from '../../components/ui';

const SERVICES = [
  { key: 'bike', label: 'Xe máy', icon: 'bicycle' },
  { key: 'car4', label: 'Ô tô', icon: 'car-outline' },
  { key: 'ship', label: 'Giao hàng', icon: 'cube-outline' },
  { key: 'reloop', label: 'Gửi pin', icon: 'battery-charging-outline' }
] as const;

export default function Home() {
  const router = useRouter();
  const { user, draft, setDraft } = useSession();
  const [saved, setSavedState] = useState<Saved>({});
  const [recent, setRecent] = useState<Point[]>([]);
  const located = useRef(0);

  // Điểm đón mặc định là vị trí hiện tại (trừ khi khách đã tự chọn điểm đón)
  useEffect(() => {
    if (draft.pickupSource === 'manual' || Date.now() - located.current < 60_000) return;
    located.current = Date.now();
    (async () => {
      const at = await myPosition();
      if (!at) return;
      const place = await addressOf(at.lat, at.lng).catch(() => null);
      setDraft((d) => (d.pickupSource === 'manual' ? d : { ...d, pickup: { name: place ? label(place) : 'Vị trí hiện tại', lat: at.lat, lng: at.lng }, pickupSource: 'gps' }));
    })();
  }, [draft.pickupSource, setDraft]);

  useFocusEffect(useCallback(() => {
    getSaved().then(setSavedState);
    api<{ trips: Trip[] }>('GET', '/veo/trips').then((r) => {
      const seen = new Set<string>();
      setRecent(r.trips.map((t) => t.dropoff).filter((p) => { const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 2));
    }).catch(() => {});
  }, []));

  const goTo = (p: Point) => { setDraft((d) => ({ ...d, dropoff: p })); router.push('/ride'); };
  const kmFrom = (p: Point) => {
    const r = Math.PI / 180, x = (p.lng - draft.pickup.lng) * r * Math.cos(((p.lat + draft.pickup.lat) / 2) * r), y = (p.lat - draft.pickup.lat) * r;
    return `${(Math.sqrt(x * x + y * y) * 6371).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`;
  };
  const [notes, setNotes] = useState<Notification[]>([]);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [held, setHeld] = useState<HeldBattery | null>(null);
  useFocusEffect(useCallback(() => { api<{ submission: HeldBattery | null }>('GET', '/veo/reloop/held').then((r) => setHeld(r.submission)).catch(() => {}); }, []));

  useFocusEffect(useCallback(() => {
    let alive = true;
    const load = async () => {
      try {
        const [n, t] = await Promise.all([api<{ notifications: Notification[] }>('GET', '/veo/notifications'), api<{ trip: Trip | null }>('GET', '/veo/trips/current')]);
        if (!alive) return;
        setNotes(n.notifications.slice(0, 3));
        setTrip(t.trip && ['searching', 'assigned', 'arrived', 'in_progress'].includes(t.trip.status) ? t.trip : null);
      } catch { /* bỏ qua, thử lại ở lần sau */ }
    };
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.hello}>Xin chào</Text>
            <Text style={s.name}>{user?.name}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Tài khoản" onPress={() => router.push('/account')} style={s.avatar}>
            <Text style={{ color: '#fff', fontWeight: '800' }}>{user?.name.split(' ').map((w) => w[0]).slice(-2).join('')}</Text>
          </Pressable>
        </View>

        <View style={s.body}>
          <View style={s.searchCard}>
            <Pressable accessibilityRole="search" onPress={() => router.push('/destination')} style={s.search}>
              <Ionicons name="search" size={20} color={COLORS.indigo} />
              <Text style={s.searchText}>Bạn muốn đi đâu?</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Điểm đón: ${draft.pickup.name}. Chạm để đổi`} onPress={() => router.push({ pathname: '/destination', params: { field: 'pickup' } })} style={s.pickRow}>
              <View style={s.pickDot} />
              <Text style={s.pickText} numberOfLines={1}>Đón tại: {draft.pickupSource === 'gps' ? 'Vị trí hiện tại · ' : ''}{draft.pickup.name}</Text>
              <Text style={s.pickChange}>Đổi</Text>
            </Pressable>
          </View>

          {trip && (
            <Pressable onPress={() => router.push('/trip')} accessibilityRole="button">
              <Card style={{ borderWidth: 1.5, borderColor: COLORS.indigo }}>
                <Text style={s.bold}>Chuyến {trip.code} đang diễn ra</Text>
                <Text style={s.muted}>{trip.driver ? `${trip.driver.name} · ${trip.driver.plate}` : 'Đang tìm tài xế…'}</Text>
              </Card>
            </Pressable>
          )}

          {held && !trip && (
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/miniapp', params: { entry: 'notice', submissionId: held.submissionId } })} style={s.heldStrip}>
              <Ionicons name="battery-half-outline" size={22} color="#B54708" />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: '#B54708' }}>Pin {held.code} đang chờ ghép</Text>
                <Text style={{ fontSize: 12, color: '#6B4B2E' }} numberOfLines={2}>Tự gửi kèm lần đặt xe tới khi có tài xế ReLoop gần bạn · chạm để đổi</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#B54708" />
            </Pressable>
          )}

          <Card style={s.grid}>
            {SERVICES.map((sv) => (
              <Pressable key={sv.key} accessibilityRole="button" accessibilityLabel={sv.label} style={s.svc}
                onPress={() => sv.key === 'reloop' ? router.push({ pathname: '/miniapp', params: { entry: 'home' } }) : router.push('/destination')}>
                <View style={[s.svcIcon, sv.key === 'reloop' && { backgroundColor: COLORS.green }]}><Ionicons name={sv.icon} size={26} color={sv.key === 'reloop' ? '#fff' : COLORS.indigo} /></View>
                <Text style={[s.svcLabel, sv.key === 'reloop' && { color: COLORS.greenDark, fontWeight: '700' }]}>{sv.label}</Text>
              </Pressable>
            ))}
          </Card>

          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/miniapp', params: { entry: 'home' } })} style={s.banner}>
            <Text style={s.bannerTag}>MINIAPP · RELOOP BATTERY</Text>
            <Text style={s.bannerTitle}>Có pin cũ? Gửi kèm chuyến xe tới đây</Text>
            <Text style={s.bannerSub}>Tài xế mang túi chống cháy. Cân xong là cộng điểm Eco.</Text>
          </Pressable>

          <Card style={{ paddingVertical: 4 }}>
            {(['home', 'work'] as const).map((k) => (
              <Pressable key={k} accessibilityRole="button" style={s.placeRow}
                onPress={() => (saved[k] ? goTo(saved[k]!) : router.push({ pathname: '/pick-map', params: { field: 'dropoff', lat: String(draft.pickup.lat), lng: String(draft.pickup.lng), saveAs: k } }))}>
                <View style={s.placeIcon}><Ionicons name={k === 'home' ? 'home-outline' : 'briefcase-outline'} size={20} color={COLORS.ink} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.bold}>{k === 'home' ? 'Nhà' : 'Công ty'}</Text>
                  <Text style={s.muted} numberOfLines={1}>{saved[k]?.name ?? 'Chạm để đặt địa chỉ'}</Text>
                </View>
                {saved[k] ? <Text style={s.muted}>{kmFrom(saved[k]!)}</Text> : <Ionicons name="add-circle-outline" size={20} color={COLORS.green} />}
              </Pressable>
            ))}
            {recent.map((p) => (
              <Pressable key={`${p.lat},${p.lng}`} accessibilityRole="button" style={s.placeRow} onPress={() => goTo(p)}>
                <View style={s.placeIcon}><Ionicons name="time-outline" size={20} color={COLORS.ink} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.bold} numberOfLines={1}>{p.name.split(',')[0]}</Text>
                  <Text style={s.muted} numberOfLines={1}>{p.name.split(',').slice(1).join(',').trim() || 'Gần đây'}</Text>
                </View>
                <Text style={s.muted}>{kmFrom(p)}</Text>
              </Pressable>
            ))}
          </Card>

          <Text style={s.section}>Thông báo</Text>
          {notes.length === 0 && <Text style={s.muted}>Chưa có thông báo.</Text>}
          {notes.map((n) => {
            const heldNote = n.data?.kind === 'battery_held';
            const card = (
              <Card key={n.id} style={heldNote ? { backgroundColor: '#FDF1E6' } : undefined}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={[s.bold, { flex: 1 }, heldNote && { color: '#B54708' }]}>{n.title}</Text>
                  {n.source === 'reloop' && <Pill label="ReLoop" tone={heldNote ? 'amber' : 'green'} />}
                </View>
                <Text style={s.muted}>{n.body}</Text>
              </Card>
            );
            // Thông báo "Tài xế không nhận pin chuyến này" mở thẳng màn chọn cách xử lý trong ReLoop
            return heldNote ? (
              <Pressable key={n.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/miniapp', params: { entry: 'notice', submissionId: String(n.data?.submissionId ?? '') } })}>{card}</Pressable>
            ) : card;
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  heldStrip: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FDF1E6', borderRadius: 16, padding: 12 },
  header: { backgroundColor: COLORS.indigo, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48, flexDirection: 'row', alignItems: 'center' },
  hello: { color: '#CDEBDC', fontSize: 13 },
  name: { color: '#fff', fontSize: 20, fontWeight: '700' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  body: { marginTop: -28, paddingHorizontal: 16, gap: 14 },
  searchCard: { backgroundColor: '#fff', borderRadius: 16, shadowColor: '#111827', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  search: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, minHeight: 44, borderTopWidth: 1, borderTopColor: COLORS.line },
  pickDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.green },
  pickText: { flex: 1, fontSize: 13, color: COLORS.muted },
  pickChange: { fontSize: 13, fontWeight: '700', color: COLORS.green },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  placeIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: COLORS.bg, alignItems: 'center', justifyContent: 'center' },
  searchText: { fontSize: 16, color: COLORS.muted },
  grid: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 16 },
  svc: { alignItems: 'center', gap: 6, flex: 1, minHeight: 80 },
  svcIcon: { width: 54, height: 54, borderRadius: 16, backgroundColor: COLORS.indigoSoft, alignItems: 'center', justifyContent: 'center' },
  svcLabel: { fontSize: 13, color: COLORS.ink },
  banner: { backgroundColor: COLORS.green, borderRadius: 20, padding: 18, gap: 6 },
  bannerTag: { color: '#A7E8C6', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  bannerTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  bannerSub: { color: '#CDEBDC', fontSize: 13 },
  section: { fontSize: 15, fontWeight: '700', color: COLORS.ink, marginTop: 4 },
  bold: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted, lineHeight: 19 }
});
