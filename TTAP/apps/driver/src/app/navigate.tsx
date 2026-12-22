import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NavMap, type NavMapEvent, type NavMapHandle } from '../components/NavMap';
import { Button } from '../components/ui';
import { C, FALLBACK_POSITION } from '../lib/config';
import { bearing, distM, fetchRoutes, fmtDist, fmtMin, move, pointAt, progress, routeTags, type LatLng, type Route } from '../lib/navigation';

type Pos = LatLng & { heading: number; speed: number; acc: number };
type Status = 'loading' | 'nav' | 'rerouting' | 'arrived';
const OFF_ROUTE_M = 35;        // lệch tuyến quá 35 m (2 lần liên tiếp) thì tìm đường mới
const ARRIVE_M = 25;
const REROUTE_GAP_MS = 8000;

/**
 * Dẫn đường ngay trong TTAP Driver (không mở app bản đồ khác):
 * - Bản đồ xoay theo hướng xe, mũi tên xe luôn chỉ lên trên.
 * - Gợi ý tuyến nhanh nhất và ngắn nhất, chạm để đổi tuyến.
 * - Hướng dẫn từng chỗ rẽ bằng chữ và giọng nói.
 * - Đi lệch tuyến thì tự tìm đường mới từ vị trí hiện tại.
 * - Không có GPS (bản web, máy ảo) hoặc bật "Mô phỏng": xe tự chạy dọc tuyến, có nút "Đi lạc" để thử tìm đường mới.
 */
export default function Navigate() {
  useKeepAwake();
  const router = useRouter();
  const p = useLocalSearchParams<{ lat: string; lng: string; name?: string; label?: string; fromLat?: string; fromLng?: string }>();
  const [dest] = useState<LatLng>(() => ({ lat: Number(p.lat), lng: Number(p.lng) }));
  const map = useRef<NavMapHandle>(null);
  const mapReady = useRef(false);

  const [routes, setRoutes] = useState<Route[]>([]);
  const [sel, setSel] = useState(0);
  const [fix, setFix] = useState<{ position: Pos; at: number; segment: number; route?: Route } | null>(null);
  const pos = fix?.position ?? null;
  const [phase, setStatus] = useState<Status>('loading');
  const route = routes[sel];
  const pr = useMemo(() => route && fix
    ? progress(route, fix.position, route === fix.route ? fix.segment : 0) : null, [route, fix]);
  const status: Status = phase === 'nav' && pr && pos && (pr.remaining < ARRIVE_M || distM(pos, dest) < ARRIVE_M)
    ? 'arrived' : phase;
  const [mode, setMode] = useState<'follow' | 'overview'>('overview');
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [voice, setVoice] = useState(true);
  const [sim, setSim] = useState(Platform.OS === 'web');
  const [gpsError, setGpsError] = useState<string | null>(null);

  const routesRef = useRef(routes);
  const selRef = useRef(sel);
  const posRef = useRef(pos);
  const statusRef = useRef(status);
  const hint = useRef(0);
  const requestId = useRef(0);
  useLayoutEffect(() => {
    routesRef.current = routes; selRef.current = sel;
    posRef.current = pos; statusRef.current = status;
  }, [routes, sel, pos, status]);
  const setPos = useCallback((position: Pos) => {
    if (statusRef.current === 'arrived') return;
    setFix({ position, at: Date.now(), segment: hint.current, route: routesRef.current[selRef.current] });
  }, []);
  const offCount = useRef(0);
  const lastReroute = useRef(0);
  const spoken = useRef('');
  const compass = useRef<number | null>(null);
  const simState = useRef({ dist: 0, stray: 0, strayBrg: 0 });

  const say = useCallback((text: string) => {
    if (!voice || !text) return;
    Speech.stop(); Speech.speak(text, { language: 'vi-VN', rate: 1.0 });
  }, [voice]);

  // ---------- Tìm tuyến ----------
  const plan = useCallback(async (from: LatLng, reason: 'start' | 'reroute' | 'alternatives') => {
    const request = ++requestId.current;
    setStatus(reason === 'start' ? 'loading' : 'rerouting');
    const r = await fetchRoutes(from, dest, true);
    if (request !== requestId.current) return;
    setOffline(r.offline);
    setRoutes(r.routes); setSel(0); hint.current = 0; offCount.current = 0;
    simState.current = { dist: 0, stray: 0, strayBrg: 0 };
    lastReroute.current = Date.now();
    setStatus('nav');
    if (reason === 'reroute') {
      const msg = `Bạn đã đi lệch tuyến. Đã tìm đường mới, còn ${fmtMin(r.routes[0].duration)}.`;
      setNotice(msg); say(msg);
    }
    if (reason === 'alternatives') { setMode('overview'); setNotice(r.routes.length > 1 ? 'Chạm vào tuyến để chọn đường khác' : 'Không có tuyến thay thế cho chặng này'); }
    if (reason === 'start' && r.routes.length > 1) setNotice('Có nhiều tuyến: chọn bên dưới hoặc chạm tuyến xám trên bản đồ');
  }, [dest, say]);

  // ---------- Nguồn vị trí: GPS thật ----------
  useEffect(() => {
    if (sim) return;
    let subPos: Location.LocationSubscription | null = null, subHead: Location.LocationSubscription | null = null, alive = true;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!alive) return;
      if (perm.status !== 'granted') { setGpsError('Chưa có quyền vị trí: đang dùng chế độ mô phỏng.'); setSim(true); return; }
      subHead = await Location.watchHeadingAsync((h) => { compass.current = h.trueHeading >= 0 ? h.trueHeading : h.magHeading; }).catch(() => null);
      if (!alive) { subHead?.remove(); return; }
      subPos = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 2 }, (l) => {
        if (!alive) return;
        const prev = posRef.current;
        const here = { lat: l.coords.latitude, lng: l.coords.longitude };
        const speed = l.coords.speed ?? 0;
        // Đang chạy: dùng hướng di chuyển của GPS; đứng yên: dùng la bàn
        const heading = speed > 2 && (l.coords.heading ?? -1) >= 0 ? l.coords.heading!
          : prev && distM(prev, here) > 4 ? bearing(prev, here) : compass.current ?? prev?.heading ?? 0;
        setPos({ ...here, heading, speed, acc: l.coords.accuracy ?? 20 });
      });
      if (!alive) subPos.remove();
    })().catch((e) => { if (!alive) return; setGpsError(`Không đọc được GPS (${e.message}). Đang dùng mô phỏng.`); setSim(true); });
    return () => { alive = false; subPos?.remove(); subHead?.remove(); };
  }, [sim, setPos]);

  // ---------- Nguồn vị trí: mô phỏng chạy xe 40 km/h ----------
  useEffect(() => {
    if (!sim) return;
    const initial = setTimeout(() => {
      if (posRef.current) return;
      const s = p.fromLat ? { lat: Number(p.fromLat), lng: Number(p.fromLng) } : FALLBACK_POSITION;
      setPos({ ...s, heading: bearing(s, dest), speed: 0, acc: 5 });
    }, 0);
    const t = setInterval(() => {
      const r = routesRef.current[selRef.current];
      if (!r || statusRef.current !== 'nav') return;
      const s = simState.current, cur = posRef.current!;
      if (s.stray > 0) {           // đang "đi lạc": chạy thẳng lệch khỏi tuyến
        s.stray--;
        const n = move(cur, s.strayBrg, 11);
        setPos({ ...n, heading: s.strayBrg, speed: 11, acc: 5 });
      } else {
        s.dist += 11;
        const n = pointAt(r, s.dist);
        setPos({ lat: n.lat, lng: n.lng, heading: n.brg, speed: 11, acc: 5 });
      }
    }, 1000);
    return () => { clearTimeout(initial); clearInterval(t); };
  }, [sim, dest, p.fromLat, p.fromLng, setPos]);

  // Có vị trí đầu tiên thì tìm tuyến
  const planned = useRef(false);
  useEffect(() => { if (pos && !planned.current) { planned.current = true; plan(pos, 'start'); } }, [pos, plan]);

  useEffect(() => {
    if (status === 'arrived' && spoken.current !== 'arrived') {
      spoken.current = 'arrived';
      say(`Đã đến ${p.name ?? 'nơi'}.`);
    }
  }, [status, p.name, say]);

  // ---------- Mỗi lần có vị trí mới: tiến độ, lệch tuyến, tới nơi ----------
  useEffect(() => {
    if (!pr || !pos || status !== 'nav') return;
    hint.current = pr.seg;
    const limit = Math.max(OFF_ROUTE_M, (pos.acc ?? 0) * 1.5);
    offCount.current = pr.off > limit ? offCount.current + 1 : 0;
    if (!offline && offCount.current >= 2 && Date.now() - lastReroute.current > REROUTE_GAP_MS) { plan(pos, 'reroute'); return; }
    // Đọc hướng dẫn khi tới gần chỗ rẽ (khoảng 300 m và 60 m)
    if (pr.next) {
      const zone = pr.toNext < 60 ? 'now' : pr.toNext < 300 ? 'soon' : '';
      const key = `${pr.next.idx}:${zone}`;
      if (zone && spoken.current !== key) {
        spoken.current = key;
        say(zone === 'now' ? pr.next.text : `${fmtDist(pr.toNext).replace('m', 'mét').replace('km', 'ki lô mét')} nữa, ${pr.next.text.toLowerCase()}`);
      }
    }
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Đẩy dữ liệu sang bản đồ ----------
  const pushRoutes = useCallback((fit: boolean) => {
    if (!mapReady.current) return;
    map.current?.send({ routes: routesRef.current.map((r) => r.coords), selected: selRef.current, dest, mode, fit, me: posRef.current });
  }, [dest, mode]);
  useEffect(() => { pushRoutes(true); }, [routes, sel, mode, pushRoutes]);
  useEffect(() => { if (pos && mapReady.current) map.current?.send({ me: pos, mode }); }, [pos, mode]);
  // Chọn xong tuyến (hoặc 6 giây không chọn) thì chuyển sang dẫn đường xoay bản đồ
  useEffect(() => {
    if (status !== 'nav' || mode !== 'overview' || routes.length === 0) return;
    const t = setTimeout(() => setMode('follow'), 6000);
    return () => clearTimeout(t);
  }, [status, mode, routes, sel]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), 5000); return () => clearTimeout(t); }, [notice]);
  useEffect(() => () => { requestId.current++; planned.current = false; Speech.stop(); }, []);

  function onMap(e: NavMapEvent) {
    if (e.type === 'ready') { mapReady.current = true; pushRoutes(true); if (posRef.current) map.current?.send({ me: posRef.current, mode }); }
    if (e.type === 'pick' && routesRef.current[e.index]) { setSel(e.index); hint.current = 0; simState.current.dist = 0; setNotice(`Đã chọn tuyến ${fmtMin(routesRef.current[e.index].duration)}`); }
  }
  function pick(i: number) { setSel(i); hint.current = 0; simState.current.dist = 0; }
  function stray() {
    const cur = posRef.current; if (!cur) return;
    simState.current.stray = 8;
    simState.current.strayBrg = (cur.heading + 90) % 360;
    setNotice('Mô phỏng: rẽ nhầm đường…');
  }

  const tags = routeTags(routes);
  const eta = pr && fix ? new Date(fix.at + pr.remainingSec * 1000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <NavMap ref={map} onEvent={onMap} style={StyleSheet.absoluteFill} />

      {/* Hướng dẫn rẽ */}
      <SafeAreaView edges={['top']} style={st.topWrap} pointerEvents="box-none">
        {status === 'loading' && <View style={st.banner}><ActivityIndicator color="#fff" /><Text style={st.bannerText}>Đang tìm đường…</Text></View>}
        {status === 'rerouting' && <View style={[st.banner, { backgroundColor: C.amber }]}><ActivityIndicator color="#fff" /><Text style={st.bannerText}>Đang tìm đường mới…</Text></View>}
        {status === 'arrived' && <View style={st.banner}><MaterialCommunityIcons name="flag-checkered" size={34} color="#fff" /><Text style={st.bannerText}>Đã đến {p.name ?? 'nơi'}</Text></View>}
        {status === 'nav' && pr?.next && (
          <View style={st.banner} accessibilityLiveRegion="polite">
            <MaterialCommunityIcons name={pr.next.icon} size={44} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={st.dist}>{fmtDist(pr.toNext)}</Text>
              <Text style={st.bannerText} numberOfLines={2}>{pr.next.text}</Text>
            </View>
          </View>
        )}
        {status === 'nav' && pr?.after && pr.toNext < 400 && (
          <View style={st.then}><Text style={st.thenText}>Sau đó </Text><MaterialCommunityIcons name={pr.after.icon} size={18} color="#fff" /><Text style={st.thenText} numberOfLines={1}> {pr.after.text}</Text></View>
        )}
        {notice && <View style={st.notice}><Text style={st.noticeText}>{notice}</Text></View>}
        {offline && <View style={[st.notice, { backgroundColor: C.amberSoft }]}><Text style={[st.noticeText, { color: C.amber }]}>Không kết nối được máy chủ tìm đường: đang chỉ hướng theo đường thẳng.</Text></View>}
        {gpsError && <View style={[st.notice, { backgroundColor: C.amberSoft }]}><Text style={[st.noticeText, { color: C.amber }]}>{gpsError}</Text></View>}
      </SafeAreaView>

      {/* Nút nổi bên phải */}
      <View style={st.fabs}>
        <Pressable accessibilityRole="button" accessibilityLabel={voice ? 'Tắt giọng nói' : 'Bật giọng nói'} onPress={() => { setVoice((v) => !v); Speech.stop(); }} style={st.fab}>
          <Ionicons name={voice ? 'volume-high' : 'volume-mute'} size={22} color={C.ink} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={mode === 'follow' ? 'Xem toàn tuyến' : 'Tiếp tục dẫn đường'} onPress={() => setMode((m) => (m === 'follow' ? 'overview' : 'follow'))} style={st.fab}>
          <Ionicons name={mode === 'follow' ? 'map-outline' : 'navigate'} size={22} color={C.green} />
        </Pressable>
      </View>

      {/* Bảng dưới */}
      <SafeAreaView edges={['bottom']} style={st.panel}>
        {status === 'arrived' ? (
          <>
            <Text style={st.h}>{p.label ? `${p.label}: ` : ''}{p.name}</Text>
            <Button title="Xong" onPress={() => router.back()} />
          </>
        ) : (
          <>
            <View style={st.row}>
              <View style={{ flex: 1 }}>
                <Text style={st.big}>{pr ? fmtMin(pr.remainingSec) : '…'} <Text style={st.muted}>· {pr ? fmtDist(pr.remaining) : ''} · đến lúc {eta}</Text></Text>
                <Text style={st.muted} numberOfLines={1}>{p.label ? `${p.label} · ` : ''}{p.name}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Thoát dẫn đường" onPress={() => router.back()} style={st.exit}>
                <Ionicons name="close" size={22} color={C.red} />
              </Pressable>
            </View>
            {mode === 'overview' && routes.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {routes.map((r, i) => (
                  <Pressable key={i} accessibilityRole="radio" accessibilityState={{ selected: i === sel }} onPress={() => pick(i)} style={[st.chip, i === sel && st.chipOn]}>
                    <Text style={[st.chipTitle, i === sel && { color: '#fff' }]}>{fmtMin(r.duration)} · {fmtDist(r.distance)}</Text>
                    <Text style={[st.chipSub, i === sel && { color: '#CDEBDC' }]} numberOfLines={1}>{tags[i] || r.summary || `Tuyến ${i + 1}`}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {mode === 'overview'
                ? <Button title="Dẫn đường" icon="navigate" style={{ flex: 1.5 }} onPress={() => setMode('follow')} disabled={!routes.length} />
                : <Button title="Toàn tuyến" icon="map-outline" variant="outline" style={{ flex: 1 }} onPress={() => setMode('overview')} />}
              <Button title="Đường khác" icon="git-branch-outline" variant="outline" style={{ flex: 1 }} disabled={!pos || status !== 'nav'} onPress={() => pos && plan(pos, 'alternatives')} />
            </View>
            {(sim || __DEV__) && (
              <View style={st.simRow}>
                <Text style={st.muted}>{sim ? 'Mô phỏng chạy xe 40 km/h' : 'GPS thật'}</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {sim && <Button title="Đi lạc" small variant="soft" onPress={stray} disabled={status !== 'nav'} />}
                  {Platform.OS !== 'web' && <Button title={sim ? 'Dùng GPS' : 'Mô phỏng'} small variant="ghost" onPress={() => { setGpsError(null); setSim((v) => !v); }} />}
                </View>
              </View>
            )}
          </>
        )}
      </SafeAreaView>
    </View>
  );
}

const st = StyleSheet.create({
  topWrap: { position: 'absolute', top: 0, left: 0, right: 0, padding: 10, gap: 6 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.dark, borderRadius: 18, padding: 14, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 10, elevation: 6 },
  dist: { color: C.lime, fontSize: 26, fontWeight: '800' },
  bannerText: { color: '#fff', fontSize: 17, fontWeight: '700', flexShrink: 1 },
  then: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', backgroundColor: C.dark2, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, maxWidth: '90%' },
  thenText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  notice: { backgroundColor: C.greenSoft, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  noticeText: { color: C.greenDark, fontSize: 13, fontWeight: '600' },
  fabs: { position: 'absolute', right: 12, top: '42%', gap: 10 },
  fab: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 4 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12, gap: 10, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, elevation: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  big: { fontSize: 22, fontWeight: '800', color: C.green },
  h: { fontSize: 18, fontWeight: '800', color: C.ink },
  muted: { fontSize: 13, color: C.muted, fontWeight: '500' },
  exit: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center' },
  chip: { borderWidth: 1.5, borderColor: C.line, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, minWidth: 150 },
  chipOn: { backgroundColor: C.green, borderColor: C.green },
  chipTitle: { fontWeight: '800', color: C.ink, fontSize: 15 },
  chipSub: { color: C.muted, fontSize: 12 },
  simRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: C.line, paddingTop: 8 }
});
