import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { SafeAreaView } from 'react-native-safe-area-context';
import { OfferSheet, useOfferSeconds } from '../../components/OfferSheet';
import { ReloopShiftBar, type Shift } from '../../components/ReloopShiftBar';
import { RouteMap } from '../../components/RouteMap';
import { Button, Card, ErrorText } from '../../components/ui';
import { veo, type DriverTrip, type Offer, type OffersResponse } from '../../lib/api';
import { C, money } from '../../lib/config';
import { currentPosition } from '../../lib/location';
import { onPosition, startTracking, stopTracking } from '../../lib/tracker';
import { useSession } from '../../lib/session';
import { Avatar } from '../../components/Avatar';

type Today = { total: number; tripIncome: number; reloopPaid: number; trips: number; online: boolean };
const say = (t: string, m: string) => (Platform.OS === 'web' ? window.alert(`${t}\n${m}`) : Alert.alert(t, m));

/** Figma D2 / D2s – Trang chủ tài xế: bật kết nối, tìm chuyến, đơn mới, hôm nay, lối vào ReLoop. */
export default function Home() {
  const router = useRouter();
  const { user, refreshUser } = useSession();
  const [online, setOnline] = useState(!!user?.online);
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [trip, setTrip] = useState<DriverTrip | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const action = useRef(false);
  const revision = useRef(0);
  const [pollError, setPollError] = useState(false);
  const [checking, setChecking] = useState(false);
  const [askBag, setAskBag] = useState<{ offer: Offer; emptyTags: number; loadPct: number } | null>(null);
  const syncTrip = useCallback(async () => {
    const seq = ++revision.current;
    const { trip } = await veo<{ trip: DriverTrip | null }>('GET', '/veo/driver/trips/current');
    if (seq === revision.current) {
      setTrip(trip);
      if (trip) { setOffer(null); setAskBag(null); }
    }
    return trip;
  }, []);

  const statusVersion = useRef(0);
  const toggling = useRef(false);
  const loadToday = useCallback(() => {
    const version = ++statusVersion.current;
    veo<Today>('GET', '/veo/driver/earnings?period=day').then(t => {
      if (version !== statusVersion.current) return;
      setToday(t);
      if (!toggling.current) setOnline(t.online);
    }).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { loadToday(); syncTrip().catch(() => setPollError(true)); }, [loadToday, syncTrip]));
  // Không có GPS (chạy trên web, chưa cho quyền): dùng vị trí lần trước của tài xế trên máy chủ thay vì một điểm cố định
  const where = useCallback(async () => {
    const p = await currentPosition();
    return p.fallback && user?.lat != null && user?.lng != null ? { lat: user.lat, lng: user.lng } : { lat: p.lat, lng: p.lng };
  }, [user?.lat, user?.lng]);
  useEffect(() => { where().then(setMe); }, [where]);

  // Đang trực tuyến: gửi vị trí liên tục để được ghép đơn theo chỗ đang đứng; ngoại tuyến thì dừng.
  // Giữ màn hình sáng khi trực tuyến: Expo Go không chạy nền, tắt màn hình là không nhận được đơn.
  useEffect(() => {
    if (!online) return;
    let active = true;
    onPosition(setMe);
    startTracking().catch(() => {
      if (active) setErr('Chưa theo dõi được GPS. Kiểm tra quyền vị trí và bật lại kết nối tài xế.');
    });
    const tag = 'online-' + Date.now();
    const awake = activateKeepAwakeAsync(tag);
    awake.catch(() => {});
    return () => {
      active = false;
      onPosition(null); stopTracking();
      awake.then(() => deactivateKeepAwake(tag)).catch(() => {});
    };
  }, [online]);

  // Quay lại app (mở khóa máy, chuyển từ app khác): cập nhật ngay chuyến đang chạy và hôm nay
  const [wake, setWake] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      setWake((w) => w + 1);
      loadToday();
      syncTrip().catch(() => setPollError(true));
    });
    return () => sub.remove();
  }, [loadToday, syncTrip]);

  // Chỉ một yêu cầu đang chờ. Không để dữ liệu cũ mở lại đơn đã nhận hoặc bị hủy.
  useEffect(() => {
    if (!online || trip) return;
    let alive = true, pending = false;
    const poll = async () => {
      if (pending || action.current) return;
      pending = true;
      const started = Date.now();
      const seq = revision.current;
      try {
        if (checking) {
          await syncTrip();
          if (alive) { setChecking(false); setPollError(false); }
          return;
        }
        const r = await veo<OffersResponse>('GET', '/veo/driver/offers');
        if (!alive || action.current || seq !== revision.current) return;
        const now = Date.now();
        // Hạn tính theo giờ máy chủ và nửa thời gian khứ hồi, không cần hai máy cùng giờ.
        const offset = (started + now) / 2 - r.serverNowMs;
        const valid = r.offers.map(o => ({ ...o, deadline: o.expiresAtMs + offset, ttlMs: r.ttlMs }))
          .filter(o => o.deadline > now);
        setPollError(false);
        if (askBag) {
          if (!valid.some(o => o.offerId === askBag.offer.offerId)) setAskBag(null);
          return;
        }
        setOffer(cur => {
          const same = cur && valid.find(o => o.offerId === cur.offerId);
          return same ? { ...same, deadline: Math.min(cur.deadline, same.deadline) } : valid[0] ?? null;
        });
      } catch { if (alive) setPollError(true); }
      finally { pending = false; }
    };
    poll();
    const t = setInterval(poll, 2000);
    return () => { alive = false; clearInterval(t); };
  }, [online, trip, wake, askBag, checking, syncTrip]);

  async function toggle(next: boolean) {
    if (toggling.current) return;
    toggling.current = true;
    statusVersion.current++;
    setBusy(true); setErr(null);
    try {
      const pos = await where();
      setMe(pos);
      await veo('PATCH', '/veo/driver/status', { online: next, lat: pos.lat, lng: pos.lng });
      setOnline(next); setPollError(false); refreshUser().catch(() => {});
      if (!next) { setOffer(null); setAskBag(null); setChecking(false); }
    } catch (e: any) { setErr(e.message); }
    finally { statusVersion.current++; toggling.current = false; setBusy(false); loadToday(); }
  }

  function expire() {
    setAskBag(null); setOffer(null);
    setErr('Đã hết thời gian nhận chuyến. Đang kiểm tra đơn mới.');
  }

  async function accept() {
    if (!offer || action.current) return;
    action.current = true;
    revision.current++;
    try {
      if (offer.trip.hasBattery) {
        const sh = await veo<Shift>('GET', '/veo/driver/reloop-shift').catch(() => null);
        if (Date.now() >= offer.deadline) { expire(); return; }
        const loadPct = sh?.maxGrams ? Math.round(((sh.loadGrams ?? 0) / sh.maxGrams) * 100) : 0;
        if (sh?.available && sh.acceptingPins && ((sh.emptyTags ?? 0) <= 1 || loadPct >= 80)) {
          setOffer(null); setAskBag({ offer, emptyTags: sh.emptyTags ?? 0, loadPct });
          return;
        }
      }
    } finally { action.current = false; }
    await doAccept(offer, false);
  }

  async function doAccept(o: Offer, bagFull: boolean) {
    if (action.current) return;
    if (Date.now() >= o.deadline) { expire(); return; }
    action.current = true;
    revision.current++;
    setAskBag(null); setErr(null);
    try {
      const t = await veo<DriverTrip>('POST', `/veo/driver/offers/${o.offerId}/accept`, bagFull ? { bagFull: true } : undefined);
      revision.current++;
      setOffer(null); setTrip(t);
      if (bagFull) say('Đã nhận chuyến không kèm pin', 'Khách được báo, lượt pin chuyển "Chờ ghép". Khi có túi mới hãy bật lại nhận pin.');
      router.push('/trip');
    } catch (e: any) {
      setOffer(null);
      // POST có thể đã thành công trước khi mất mạng. Chỉ đọc lại, không gửi lặp.
      try {
        const current = await syncTrip();
        if (current) { router.push('/trip'); return; }
        setErr(e.message);
      } catch { setChecking(true); setPollError(true); }
    } finally { action.current = false; }
  }

  async function decline(auto: boolean) {
    if (!offer || action.current) return;
    if (auto) { expire(); return; }
    action.current = true;
    revision.current++;
    setOffer(null);
    try { await veo('POST', `/veo/driver/offers/${offer.offerId}/decline`); }
    catch { setErr('Chưa xác nhận được thao tác bỏ qua. Đang kiểm tra lại.'); }
    finally { action.current = false; }
  }

  const map = useMemo(() => ({ me }), [me]);
  const pinWaiting = trip?.battery?.status === 'waiting_driver';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
      <View style={st.top}>
        <Avatar user={user} size={42} />
        <View style={{ flex: 1 }}>
          <Text style={st.name}>{user?.name}</Text>
          <Text style={st.muted}>{user?.vehicleName} · {user?.plate} · ★ {user?.rating ?? '5.0'}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={online ? 'Ngắt kết nối' : 'Bật kết nối'} onPress={() => toggle(!online)} disabled={busy}
          style={[st.power, { backgroundColor: online ? C.green : C.white, borderColor: online ? C.green : C.line }]}>
          <Ionicons name="power" size={22} color={online ? C.white : C.muted} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View>
          <RouteMap data={map} style={{ height: 260 }} />
          <View style={[st.status, { backgroundColor: online ? C.green : C.dark }]}>
            <View style={[st.statusDot, { backgroundColor: online ? C.lime : C.subtle }]} />
            <Text style={st.statusText}>{online ? (trip ? 'Đang có chuyến' : 'Đang trực tuyến · tìm chuyến') : 'Đang ngoại tuyến'}</Text>
          </View>
          {online && !trip && <View style={st.keep}><Text style={st.keepText}>Giữ app mở để nhận đơn · màn hình sẽ không tự tắt</Text></View>}
        </View>

        <View style={{ padding: 16, gap: 12 }}>
          {trip && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/trip')} style={st.tripBanner}>
              <Ionicons name="navigate" size={22} color={C.white} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.white, fontWeight: '800' }}>{trip.status === 'in_progress' ? 'Đang chở khách' : 'Đang đi đón khách'} · {trip.code}</Text>
                <Text style={{ color: '#CDEBDC', fontSize: 13 }} numberOfLines={1}>{trip.status === 'in_progress' ? trip.dropoff.name : trip.pickup.name}</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={C.white} />
            </Pressable>
          )}
          <ReloopShiftBar onOpenReloop={() => router.push('/reloop')} />
          {!online && <Button title="Bật kết nối để nhận chuyến" icon="power" onPress={() => toggle(true)} loading={busy} />}
          {online && !trip && (checking || pollError) && (
            <Card>
              <Text style={st.muted}>{checking ? 'Đang xác nhận chuyến vừa nhận. Không cần nhận lại.' : 'Đang kết nối lại với máy chủ nhận đơn…'}</Text>
              <Button title="Kiểm tra lại" variant="outline" onPress={() => setWake(n => n + 1)} />
            </Card>
          )}
          <ErrorText>{err}</ErrorText>

          <Card>
            <View style={st.rowBetween}><Text style={st.h2}>Hôm nay</Text><Pressable onPress={() => router.push('/earnings')}><Text style={st.link}>Chi tiết ›</Text></Pressable></View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Stat label="Thu nhập" value={today ? money(today.total) : '…'} />
              <Stat label="Chuyến" value={today ? String(today.trips) : '…'} />
              <Stat label="Thưởng ReLoop" value={today ? money(today.reloopPaid) : '…'} />
            </View>
          </Card>

          <Text style={st.section}>Tiện ích</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`ReLoop thu gom pin${pinWaiting ? ', có khai báo cần kiểm tra' : ''}`}
              onPress={() => router.push(pinWaiting && trip?.battery ? { pathname: '/reloop', params: { start: 'check', submissionId: trip.battery.id } } : '/reloop')} style={st.tile}>
              <View style={st.tileIcon}><Ionicons name="battery-charging" size={24} color={C.green} />{pinWaiting && <View style={st.redDot} />}</View>
              <Text style={st.tileText}>ReLoop</Text>
              <Text style={st.tileSub}>Thu gom pin</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.push('/wallet')} style={st.tile}>
              <View style={st.tileIcon}><Ionicons name="wallet" size={22} color={C.green} /></View>
              <Text style={st.tileText}>Ví</Text><Text style={st.tileSub}>Rút tiền</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => say('Hỗ trợ tài xế', 'Gọi tổng đài 1900 0000.')} style={st.tile}>
              <View style={st.tileIcon}><Ionicons name="headset" size={22} color={C.green} /></View>
              <Text style={st.tileText}>Hỗ trợ</Text><Text style={st.tileSub}>24/7</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {offer && <OfferSheet key={offer.offerId} offer={offer} me={me} onAccept={accept} onDecline={decline} />}
      <Modal transparent visible={!!askBag} animationType="fade" onRequestClose={() => { /* phải chọn một trong hai */ }}>
        <View style={st.scrim}>
          <View style={st.ask} accessibilityViewIsModal>
            <View style={st.askIcon}><Ionicons name="bag-handle" size={28} color={C.amber} /></View>
            <Text style={st.askTitle}>Túi thu gom còn chỗ không?</Text>
            {askBag && <BagTimer key={askBag.offer.offerId} deadline={askBag.offer.deadline} onExpire={expire} />}
            <Text style={st.askText}>
              Đơn này khách gửi pin. Anh/chị {askBag && askBag.emptyTags <= 1 ? `chỉ còn ${askBag.emptyTags} túi trống` : `đang chở ${askBag?.loadPct}% tải pin`}.
              Nếu túi đã đầy, vẫn nhận chuyến nhưng không nhận pin: khách được báo, pin để chuyến sau.
            </Text>
            <Button title="Còn chỗ · nhận chuyến kèm pin" onPress={() => askBag && doAccept(askBag.offer, false)} />
            <Button title="Túi đầy · nhận chuyến, không nhận pin" variant="outline" onPress={() => askBag && doAccept(askBag.offer, true)} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function BagTimer({ deadline, onExpire }: { deadline: number; onExpire: () => void }) {
  const left = useOfferSeconds(deadline, onExpire);
  return <Text style={{ color: C.amber, fontWeight: '700' }}>Còn {left} giây để nhận chuyến</Text>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <View style={st.stat}><Text style={st.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text><Text style={st.muted}>{label}</Text></View>;
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, backgroundColor: C.white, borderBottomWidth: 1, borderBottomColor: C.line },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '800', color: C.ink },
  muted: { fontSize: 12, color: C.muted },
  power: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  status: { position: 'absolute', left: 16, top: 12, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  statusText: { color: C.white, fontWeight: '700', fontSize: 13 },
  keep: { position: 'absolute', left: 16, bottom: 10, backgroundColor: 'rgba(15,42,31,0.8)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  keepText: { color: '#fff', fontSize: 12 },
  scrim: { flex: 1, backgroundColor: 'rgba(16,35,26,0.5)', justifyContent: 'center', padding: 22 },
  ask: { backgroundColor: C.white, borderRadius: 22, padding: 20, gap: 12 },
  askIcon: { alignSelf: 'center', width: 56, height: 56, borderRadius: 28, backgroundColor: C.amberSoft, alignItems: 'center', justifyContent: 'center' },
  askTitle: { fontSize: 19, fontWeight: '800', color: C.ink, textAlign: 'center' },
  askText: { fontSize: 14, color: C.muted, lineHeight: 20, textAlign: 'center' },
  tripBanner: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.green, borderRadius: 16, padding: 14 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h2: { fontSize: 17, fontWeight: '800', color: C.ink },
  link: { color: C.green, fontWeight: '700' },
  stat: { flex: 1, backgroundColor: C.greenBg, borderRadius: 12, padding: 10, gap: 2 },
  statValue: { fontSize: 16, fontWeight: '800', color: C.ink },
  section: { fontSize: 12, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  tile: { flex: 1, backgroundColor: C.white, borderRadius: 16, padding: 12, alignItems: 'center', gap: 4 },
  tileIcon: { width: 46, height: 46, borderRadius: 14, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' },
  redDot: { position: 'absolute', top: -2, right: -2, width: 14, height: 14, borderRadius: 7, backgroundColor: C.red, borderWidth: 2, borderColor: C.white },
  tileText: { fontWeight: '800', color: C.ink },
  tileSub: { fontSize: 11, color: C.muted }
});
