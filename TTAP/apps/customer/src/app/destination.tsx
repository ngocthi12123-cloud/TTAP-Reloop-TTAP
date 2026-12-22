import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type Place, type Point, type Trip } from '../lib/api';
import { COLORS } from '../lib/config';
import { addressOf, getSaved, label, myPosition, type Saved } from '../lib/location';
import { useSession } from '../lib/session';
import { ErrorText } from '../components/ui';

type Field = 'pickup' | 'dropoff';
type Row =
  | { kind: 'gps' } | { kind: 'map' }
  | { kind: 'saved'; which: 'home' | 'work'; p?: Point }
  | { kind: 'section'; title: string }
  | { kind: 'place'; p: Place; icon: keyof typeof Ionicons.glyphMap };

const km = (a: Point, b: Point) => {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
};

/**
 * Figma K2 – chọn điểm đón và điểm đến tự do:
 * vị trí hiện tại (GPS), gõ tìm địa chỉ bất kỳ, kéo ghim trên bản đồ, địa điểm đã lưu (Nhà, Công ty), chuyến gần đây.
 */
export default function Destination() {
  const router = useRouter();
  const params = useLocalSearchParams<{ field?: Field }>();
  const { draft, setDraft } = useSession();
  const [active, setActive] = useState<Field>(params.field === 'pickup' ? 'pickup' : 'dropoff');
  const [q, setQ] = useState('');
  const [result, setResult] = useState<{ query: string; places: Place[] } | null>(null);
  const query = q.trim() ? `/veo/places?q=${encodeURIComponent(q.trim())}&lat=${draft.pickup.lat}&lng=${draft.pickup.lng}` : '';
  const places = result?.query === query ? result.places : [];
  const loading = !!query && result?.query !== query;
  const [recent, setRecent] = useState<Place[]>([]);
  const [saved, setSavedState] = useState<Saved>({});
  const [locating, setLocating] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dropRef = useRef<{ focus: () => void } | null>(null);
  const pickRef = useRef<{ focus: () => void } | null>(null);

  useFocusEffect(useCallback(() => {
    getSaved().then(setSavedState);
    api<{ trips: Trip[] }>('GET', '/veo/trips').then((r) => {
      const seen = new Set<string>(); const out: Place[] = [];
      for (const t of r.trips) {
        const k = `${t.dropoff.lat.toFixed(4)},${t.dropoff.lng.toFixed(4)}`;
        if (seen.has(k)) continue; seen.add(k);
        out.push({ id: `recent:${k}`, name: t.dropoff.name.split(',')[0], address: t.dropoff.name.split(',').slice(1).join(',').trim(), lat: t.dropoff.lat, lng: t.dropoff.lng });
      }
      setRecent(out.slice(0, 4));
    }).catch(() => {});
  }, []));

  // Gõ tới đâu gợi ý tới đó (chờ 300 ms sau lần gõ cuối)
  useEffect(() => {
    if (!query) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const { places } = await api<{ places: Place[] }>('GET', query);
        if (current) { setResult({ query, places }); setErr(null); }
      } catch (e: any) {
        if (current) { setResult({ query, places: [] }); setErr(e.message); }
      }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [query]);

  function focus(f: Field) { setActive(f); setQ(''); }

  function choose(p: Point) {
    if (active === 'pickup') {
      setDraft((d) => ({ ...d, pickup: p, pickupSource: 'manual' }));
      setQ('');
      if (!draft.dropoff) { setActive('dropoff'); setTimeout(() => dropRef.current?.focus(), 50); }
      else router.push('/ride');
    } else {
      setDraft((d) => ({ ...d, dropoff: p }));
      router.push('/ride');
    }
  }

  async function useGps() {
    setLocating(true); setErr(null);
    try {
      const at = await myPosition();
      if (!at) { setErr('Chưa lấy được vị trí. Hãy bật định vị và cho TTAP quyền vị trí, hoặc chọn trên bản đồ.'); return; }
      const place = await addressOf(at.lat, at.lng);
      setDraft((d) => ({ ...d, pickup: { name: label(place), lat: at.lat, lng: at.lng }, pickupSource: 'gps' }));
      setQ('');
      if (!draft.dropoff) { setActive('dropoff'); setTimeout(() => dropRef.current?.focus(), 50); }
    } catch (e: any) { setErr(e.message); } finally { setLocating(false); }
  }

  function swap() {
    if (!draft.dropoff) return;
    setDraft((d) => ({ ...d, pickup: d.dropoff!, dropoff: d.pickup, pickupSource: 'manual' }));
  }

  const openMap = (saveAs?: 'home' | 'work') => {
    const at = active === 'dropoff' && draft.dropoff ? draft.dropoff : draft.pickup;
    router.push({ pathname: '/pick-map', params: { field: saveAs ? 'dropoff' : active, lat: String(at.lat), lng: String(at.lng), ...(saveAs ? { saveAs } : {}) } });
  };

  const rows: Row[] = [];
  if (active === 'pickup') rows.push({ kind: 'gps' });
  rows.push({ kind: 'map' });
  if (!q.trim()) {
    rows.push({ kind: 'saved', which: 'home', p: saved.home }, { kind: 'saved', which: 'work', p: saved.work });
    if (recent.length) { rows.push({ kind: 'section', title: 'Gần đây' }); recent.forEach((p) => rows.push({ kind: 'place', p, icon: 'time-outline' })); }
  } else {
    rows.push({ kind: 'section', title: loading ? 'Đang tìm…' : places.length ? 'Kết quả' : 'Không tìm thấy, thử gõ tên đường hoặc chọn trên bản đồ' });
    places.forEach((p) => rows.push({ kind: 'place', p, icon: p.source === 'popular' ? 'star-outline' : 'location-outline' }));
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }} edges={['top']}>
      <View style={s.top}>
        <View style={s.titleRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => router.back()} style={s.back}><Ionicons name="chevron-back" size={24} color={COLORS.ink} /></Pressable>
          <Text style={s.title} accessibilityRole="header">{active === 'pickup' ? 'Chọn điểm đón' : 'Bạn muốn đi đâu?'}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={s.rail}><View style={[s.dot, { backgroundColor: COLORS.green }]} /><View style={s.line} /><View style={[s.dot, { backgroundColor: COLORS.red }]} /></View>
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[s.field, active === 'pickup' && s.fieldActive]}>
              <Text style={[s.fieldLabel, active === 'pickup' && { color: COLORS.green }]}>ĐIỂM ĐÓN{draft.pickupSource === 'gps' ? ' · vị trí hiện tại' : ''}</Text>
              <TextInput ref={pickRef as any} accessibilityLabel="Điểm đón" style={s.input} onFocus={() => focus('pickup')}
                value={active === 'pickup' ? q : draft.pickup.name} onChangeText={setQ}
                placeholder={active === 'pickup' ? draft.pickup.name : ''} placeholderTextColor={COLORS.subtle} numberOfLines={1} />
            </View>
            <View style={[s.field, active === 'dropoff' && s.fieldActive]}>
              <Text style={[s.fieldLabel, active === 'dropoff' && { color: COLORS.green }]}>ĐIỂM ĐẾN</Text>
              <TextInput ref={dropRef as any} accessibilityLabel="Điểm đến" style={s.input} autoFocus={active === 'dropoff'} onFocus={() => focus('dropoff')}
                value={active === 'dropoff' ? q : draft.dropoff?.name ?? ''} onChangeText={setQ}
                placeholder={active === 'dropoff' ? (draft.dropoff?.name ?? 'Gõ địa chỉ, tên đường, tòa nhà…') : 'Chọn điểm đến'} placeholderTextColor={COLORS.subtle} numberOfLines={1} />
            </View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Đổi điểm đón và điểm đến" onPress={swap} disabled={!draft.dropoff} style={[s.swap, !draft.dropoff && { opacity: 0.35 }]}>
            <Ionicons name="swap-vertical" size={20} color={COLORS.green} />
          </Pressable>
        </View>
      </View>
      <ErrorText>{err}</ErrorText>
      <FlatList
        data={rows}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(r, i) => (r.kind === 'place' ? r.p.id : `${r.kind}-${i}`)}
        renderItem={({ item: r }) => {
          if (r.kind === 'section') return <Text style={s.section}>{r.title}</Text>;
          if (r.kind === 'gps') return (
            <Pressable accessibilityRole="button" onPress={useGps} style={s.row}>
              <View style={s.icon}>{locating ? <ActivityIndicator color={COLORS.green} /> : <Ionicons name="locate" size={20} color={COLORS.green} />}</View>
              <View style={{ flex: 1 }}><Text style={s.rowTitle}>Dùng vị trí hiện tại</Text><Text style={s.rowSub}>Lấy từ GPS điện thoại</Text></View>
            </Pressable>
          );
          if (r.kind === 'map') return (
            <Pressable accessibilityRole="button" onPress={() => openMap()} style={s.row}>
              <View style={s.icon}><Ionicons name="map-outline" size={20} color={COLORS.green} /></View>
              <View style={{ flex: 1 }}><Text style={s.rowTitle}>Chọn trên bản đồ</Text><Text style={s.rowSub}>Kéo bản đồ để đặt ghim đúng chỗ {active === 'pickup' ? 'đón' : 'đến'}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.subtle} />
            </Pressable>
          );
          if (r.kind === 'saved') {
            const title = r.which === 'home' ? 'Nhà' : 'Công ty';
            return (
              <Pressable accessibilityRole="button" onPress={() => (r.p ? choose(r.p) : openMap(r.which))} onLongPress={() => openMap(r.which)} style={s.row}>
                <View style={s.icon}><Ionicons name={r.which === 'home' ? 'home-outline' : 'briefcase-outline'} size={20} color={COLORS.ink} /></View>
                <View style={{ flex: 1 }}><Text style={s.rowTitle}>{title}</Text><Text style={s.rowSub} numberOfLines={1}>{r.p ? r.p.name : `Thêm địa chỉ ${title.toLowerCase()}`}</Text></View>
                {r.p ? <Text style={s.km}>{km(draft.pickup, r.p).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km</Text> : <Ionicons name="add-circle-outline" size={20} color={COLORS.green} />}
              </Pressable>
            );
          }
          return (
            <Pressable accessibilityRole="button" onPress={() => choose({ name: label(r.p), lat: r.p.lat, lng: r.p.lng })} style={s.row}>
              <View style={s.icon}><Ionicons name={r.icon} size={20} color={COLORS.green} /></View>
              <View style={{ flex: 1 }}><Text style={s.rowTitle} numberOfLines={1}>{r.p.name}</Text><Text style={s.rowSub} numberOfLines={1}>{r.p.address}</Text></View>
              <Text style={s.km}>{km(draft.pickup, r.p).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km</Text>
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  top: { padding: 16, gap: 10, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 19, fontWeight: '700', color: COLORS.ink },
  rail: { alignItems: 'center', width: 14 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  line: { width: 2, height: 46, backgroundColor: COLORS.line, marginVertical: 3 },
  field: { backgroundColor: COLORS.bg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 2, borderColor: COLORS.bg },
  fieldActive: { backgroundColor: '#fff', borderColor: COLORS.green },
  fieldLabel: { fontSize: 11, fontWeight: '700', color: COLORS.muted },
  input: { fontSize: 15, color: COLORS.ink, paddingVertical: 4, minHeight: 28 },
  swap: { width: 40, height: 40, borderRadius: 20, backgroundColor: COLORS.greenSoft, alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 12, fontWeight: '700', color: COLORS.muted, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4, textTransform: 'uppercase', letterSpacing: 0.4 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: COLORS.line, minHeight: 60 },
  icon: { width: 38, height: 38, borderRadius: 19, backgroundColor: COLORS.greenBg, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 15, fontWeight: '600', color: COLORS.ink },
  rowSub: { fontSize: 13, color: COLORS.muted },
  km: { fontSize: 13, color: COLORS.muted }
});
