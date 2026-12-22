import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PickMap, type PickMapEvent, type PickMapHandle } from '../components/PickMap';
import { Button, ErrorText } from '../components/ui';
import type { Place } from '../lib/api';
import { COLORS } from '../lib/config';
import { addressOf, label, myPosition, setSaved } from '../lib/location';
import { useSession } from '../lib/session';

/** Chọn điểm đón / điểm đến bằng cách kéo bản đồ dưới ghim; lưu làm Nhà / Công ty. */
export default function PickOnMap() {
  const router = useRouter();
  const p = useLocalSearchParams<{ field: 'pickup' | 'dropoff'; lat: string; lng: string; saveAs?: 'home' | 'work' }>();
  const { draft, setDraft } = useSession();
  const map = useRef<PickMapHandle>(null);
  const [start] = useState(() => ({ lat: Number(p.lat) || draft.pickup.lat, lng: Number(p.lng) || draft.pickup.lng }));
  const [center, setCenter] = useState(start);
  const [place, setPlace] = useState<Place | null>(null);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pickup = p.field === 'pickup' && !p.saveAs;

  // Bản đồ dừng 0,4 giây thì tìm địa chỉ của ghim
  useEffect(() => {
    if (moving) return;
    let alive = true;
    const t = setTimeout(() => { addressOf(center.lat, center.lng).then((x) => { if (alive) { setPlace(x); setErr(null); } }).catch((e) => alive && setErr(e.message)); }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [center, moving]);

  function onMap(e: PickMapEvent) {
    if (e.type === 'moving') { setMoving(true); setPlace(null); }
    else { setMoving(false); setCenter({ lat: e.lat, lng: e.lng }); }
  }

  async function locate() {
    setErr(null);
    const at = await myPosition();
    if (at) map.current?.moveTo(at); else setErr('Chưa lấy được vị trí hiện tại. Hãy bật định vị cho TTAP.');
  }

  async function confirm(saveAs?: 'home' | 'work') {
    if (!place) return;
    setBusy(true);
    const point = { name: label(place), lat: center.lat, lng: center.lng };
    const as = saveAs ?? p.saveAs;
    if (as) await setSaved(as, point);
    setBusy(false);
    if (p.saveAs) { router.back(); return; }
    if (pickup) {
      setDraft((d) => ({ ...d, pickup: point, pickupSource: 'manual' }));
      router.back();
    } else {
      setDraft((d) => ({ ...d, dropoff: point }));
      router.replace('/ride');
    }
  }

  const title = p.saveAs ? `Đặt địa chỉ ${p.saveAs === 'home' ? 'Nhà' : 'Công ty'}` : pickup ? 'Chọn điểm đón' : 'Chọn điểm đến';
  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <PickMap ref={map} start={start} color={pickup ? COLORS.green : COLORS.red} onEvent={onMap} style={StyleSheet.absoluteFill} />
      <SafeAreaView edges={['top']} style={s.top} pointerEvents="box-none">
        <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => router.back()} style={s.round}><Ionicons name="chevron-back" size={22} color={COLORS.ink} /></Pressable>
        <View style={s.chip}><Text style={s.chipText}>{title}</Text></View>
        <View style={{ width: 46 }} />
      </SafeAreaView>
      <Pressable accessibilityRole="button" accessibilityLabel="Về vị trí của tôi" onPress={locate} style={[s.round, s.locate]}><Ionicons name="locate" size={22} color={COLORS.green} /></Pressable>
      <SafeAreaView edges={['bottom']} style={s.panel}>
        <Text style={s.hint}>Kéo bản đồ để đặt ghim vào đúng {pickup ? 'chỗ bạn đứng chờ' : 'nơi bạn muốn đến'}</Text>
        <View style={s.addr}>
          <Ionicons name="location" size={22} color={pickup ? COLORS.green : COLORS.red} />
          <View style={{ flex: 1 }}>
            {place && !moving ? (
              <>
                <Text style={s.name} numberOfLines={1}>{place.name}</Text>
                <Text style={s.sub} numberOfLines={2}>{place.address}</Text>
              </>
            ) : <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><ActivityIndicator color={COLORS.green} /><Text style={s.sub}>Đang tìm địa chỉ…</Text></View>}
          </View>
        </View>
        <ErrorText>{err}</ErrorText>
        <Button title={p.saveAs ? 'Lưu địa chỉ' : pickup ? 'Xác nhận điểm đón' : 'Xác nhận điểm đến'} onPress={() => confirm()} disabled={!place || moving} loading={busy} />
        {!p.saveAs && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title="Lưu làm Nhà" icon="home-outline" variant="ghost" small style={{ flex: 1 }} disabled={!place || moving} onPress={() => confirm('home')} />
            <Button title="Lưu làm Công ty" icon="briefcase-outline" variant="ghost" small style={{ flex: 1 }} disabled={!place || moving} onPress={() => confirm('work')} />
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12 },
  round: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 3 },
  chip: { backgroundColor: COLORS.dark, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { color: '#fff', fontWeight: '800' },
  locate: { position: 'absolute', right: 16, bottom: 260 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, gap: 10, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, elevation: 8 },
  hint: { fontSize: 13, color: COLORS.muted },
  addr: { flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 48 },
  name: { fontSize: 16, fontWeight: '800', color: COLORS.ink },
  sub: { fontSize: 13, color: COLORS.muted }
});
