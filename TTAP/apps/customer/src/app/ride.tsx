import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, kg, money, promoDiscount, type FareOption, type HeldBattery, type Promo, type Trip } from '../lib/api';
import { COLORS } from '../lib/config';
import { useSession } from '../lib/session';
import { Button, ErrorText } from '../components/ui';
import { RouteMap } from '../components/RouteMap';

type Estimate = { distanceKm: number; durationMin: number; options: FareOption[] };
type Method = 'cash' | 'transfer';

/** K4 – chọn loại xe, cách thanh toán (Tiền mặt / Chuyển khoản VietQR), mã giảm; "Gửi pin cũ" khi khu vực có thùng (FR-04). */
export default function Ride() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { draft, setDraft } = useSession();
  const [est, setEst] = useState<Estimate | null>(null);
  const [sel, setSel] = useState<FareOption['vehicleType']>('bike');
  const [reloopRetry, setReloopRetry] = useState(0);
  const pointKey = `${draft.pickup.lat},${draft.pickup.lng}/${reloopRetry}`;
  const [lookup, setLookup] = useState<{ point: string; show: boolean; areaName?: string | null; held?: HeldBattery | null; failed?: boolean } | null>(null);
  const reloop = lookup?.point === pointKey ? lookup : null;
  const held = reloop?.held;
  const [regularPoint, setRegularPoint] = useState<string | null>(null);
  const regular = regularPoint === pointKey;
  const [method, setMethod] = useState<Method>('cash');
  const [allPromos, setPromos] = useState<Promo[] | null>(null);
  // undefined = tự chọn theo giá, null = khách đã chủ động bỏ mã.
  const [choice, setPromo] = useState<Promo | null | undefined>(undefined);
  const [sheet, setSheet] = useState<'pay' | 'promo' | null>(null);
  // Lượt pin "Chờ ghép" từ chuyến trước: mặc định tự gửi kèm chuyến này
  const [attachHeld, setAttachHeld] = useState(true);
  const submitting = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [quoteRetry, setQuoteRetry] = useState(0);
  useEffect(() => {
    if (!draft.dropoff) return;
    let active = true;
    api<Estimate>('POST', '/veo/fare-estimate', { pickup: draft.pickup, dropoff: draft.dropoff })
      .then(r => { if (active) { setEst(r); setErr(null); } })
      .catch(e => { if (active) { setEst(null); setErr(e.message); } });
    setPromos(null);
    api<{ promos: Promo[] }>('GET', '/veo/promos').then(r => { if (active) setPromos(r.promos); }).catch(() => {
      if (active) { setPromos([]); setErr('Chưa tải được mã giảm. Hãy kiểm tra giá trước khi đặt.'); }
    });
    return () => { active = false; };
  }, [draft.pickup, draft.dropoff, quoteRetry]);

  // Giá xe và khả năng gửi pin phục hồi độc lập. Chỉ ghép lượt chờ sau khi đọc đủ hai kết quả.
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const check = async () => {
      try {
        const [area, wait] = await Promise.all([
          api<{ show: boolean; areaName: string | null; unavailable?: boolean }>('GET', `/veo/reloop/availability?lat=${draft.pickup.lat}&lng=${draft.pickup.lng}`),
          api<{ submission: HeldBattery | null; unavailable?: boolean }>('GET', '/veo/reloop/held')
        ]);
        if (area.unavailable || wait.unavailable || typeof area.show !== 'boolean' || wait.submission === undefined) throw new Error();
        if (active) {
          setLookup({ point: pointKey, show: area.show, areaName: area.areaName, held: wait.submission });
          setRegularPoint(null);
        }
      } catch {
        if (!active) return;
        setLookup({ point: pointKey, show: false, failed: true });
        timer = setTimeout(check, Math.min(30000, 4000 * 2 ** attempts++));
      }
    };
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, [draft.pickup.lat, draft.pickup.lng, pointKey]);

  const chosen = est?.options.find((o) => o.vehicleType === sel);
  const scope = sel === 'bike' ? 'bike' : 'car';
  const promos = (allPromos ?? []).filter(p => p.vehicleScope === 'all' || p.vehicleScope === scope);
  const best = chosen ? promos.reduce<Promo | null>((prev, next) =>
    !prev || promoDiscount(next, chosen.fare) > promoDiscount(prev, chosen.fare) ? next : prev, null) : null;
  const promo = choice === null ? null : promos.find(p => p.code === choice?.code) ?? best;
  const discount = chosen && promo ? promoDiscount(promo, chosen.fare) : 0;
  const total = chosen ? chosen.fare - discount : 0;
  const battery = draft.battery;
  // Chỉ gửi kèm lượt Chờ ghép khi điểm đón trong khu vực có thùng ReLoop
  const heldOn = !battery && !!held && !!reloop?.show && attachHeld;
  const map = useMemo(() => ({ from: { ...draft.pickup, label: 'Đón' }, to: draft.dropoff ? { ...draft.dropoff, label: 'Đến' } : null, route: true }), [draft.pickup, draft.dropoff]);

  function openReloop() {
    router.push({ pathname: '/miniapp', params: { entry: 'booking', ...(battery ? { submissionId: battery.submissionId } : {}) } });
  }

  async function book() {
    if (!draft.dropoff || submitting.current || (!uncertain && allPromos === null)) return;
    if (!uncertain && !battery && (!reloop || reloop.failed) && !regular) {
      setRegularPoint(pointKey);
      return;
    }
    submitting.current = true;
    setBusy(true); setErr(null);
    async function resume() {
      const { trip } = await api<{ trip: Trip | null }>('GET', '/veo/trips/current');
      if (!trip || !['searching', 'assigned', 'arrived', 'in_progress'].includes(trip.status)) return false;
      if (trip.battery?.submissionId === draft.battery?.submissionId) setDraft(d => ({ ...d, battery: null }));
      router.replace('/trip');
      return true;
    }
    try {
      if (uncertain) {
        if (await resume()) return;
        setUncertain(false);
        setErr('Chưa có chuyến đang hoạt động. Kiểm tra lại thông tin rồi bấm đặt xe nếu cần.');
        return;
      }
      await api<Trip>('POST', '/veo/trips', {
        pickup: draft.pickup, dropoff: draft.dropoff, vehicleType: sel, paymentMethod: method,
        ...(promo ? { promoCode: promo.code } : {}),
        ...(battery ? { reloopSubmissionId: battery.submissionId } : heldOn ? { reloopSubmissionId: held!.submissionId } : { skipHeldBattery: true })
      });
      setDraft((d) => ({ ...d, battery: null }));
      router.replace('/trip');
    } catch (e: any) {
      if (e instanceof ApiError && (e.code === 'network' || e.code === 'active_trip_exists' || e.status >= 500)) {
        setUncertain(true);
        try { if (await resume()) return; } catch { /* giữ cờ kiểm tra, không tự đặt lại */ }
        setErr('Chưa xác nhận được chuyến. Bấm kiểm tra lại để tìm chuyến đã đặt.');
      } else setErr(e.message);
    } finally { submitting.current = false; setBusy(false); }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#fff' }} edges={['top']}>
      <View>
        <RouteMap data={map} style={{ height: 220 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => router.back()} style={s.back}><Ionicons name="chevron-back" size={22} color={COLORS.ink} /></Pressable>
      </View>
      <ScrollView style={s.sheet} contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
        <View style={s.headRow}>
          <Text style={s.title} accessibilityRole="header">Chọn loại xe</Text>
          {est && <Text style={s.muted}>{est.distanceKm.toLocaleString('vi-VN')} km · khoảng {est.durationMin} phút</Text>}
        </View>
        <View style={s.places}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Điểm đón ${draft.pickup.name}, chạm để đổi`} onPress={() => router.push({ pathname: '/destination', params: { field: 'pickup' } })} style={s.placeRow}>
            <View style={[s.pdot, { backgroundColor: COLORS.green }]} /><Text style={s.placeText} numberOfLines={1}>{draft.pickup.name}</Text><Ionicons name="create-outline" size={16} color={COLORS.subtle} />
          </Pressable>
          <View style={s.placeSep} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Điểm đến ${draft.dropoff?.name}, chạm để đổi`} onPress={() => router.push({ pathname: '/destination', params: { field: 'dropoff' } })} style={s.placeRow}>
            <View style={[s.pdot, { backgroundColor: COLORS.red }]} /><Text style={s.placeText} numberOfLines={1}>{draft.dropoff?.name}</Text><Ionicons name="create-outline" size={16} color={COLORS.subtle} />
          </Pressable>
        </View>

        {est?.options.map((o) => {
          const on = o.vehicleType === sel;
          return (
            <Pressable key={o.vehicleType} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setSel(o.vehicleType)} style={[s.opt, on && s.optOn]}>
              <View style={s.optIcon}><Ionicons name={o.vehicleType === 'bike' ? 'bicycle' : 'car-outline'} size={24} color={COLORS.green} /></View>
              <View style={{ flex: 1 }}><Text style={s.optName}>{o.name}</Text><Text style={s.small}>{o.note}</Text></View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.price}>{money(o.fare - (on ? discount : 0))}</Text>
                {on && discount > 0 && <Text style={s.strike}>{money(o.fare)}</Text>}
              </View>
            </Pressable>
          );
        })}

        {(!reloop || reloop.failed) && (
          <View style={s.reloop}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={s.reloopTitle}>{reloop?.failed ? 'Chưa kiểm tra được dịch vụ gửi pin' : 'Đang kiểm tra ReLoop…'}</Text>
              <Text style={s.reloopSub}>{battery ? `Đã giữ khai báo ${battery.code} · ${battery.totalCount} viên.`
                : 'Nếu đặt xe thường, lượt pin chờ ghép sẽ được giữ cho chuyến sau.'}</Text>
              {reloop?.failed && <Pressable accessibilityRole="button" onPress={() => setReloopRetry(n => n + 1)} style={{ paddingVertical: 8 }}>
                <Text style={s.reloopAction}>Thử lại ReLoop</Text>
              </Pressable>}
            </View>
          </View>
        )}
        {reloop && !reloop.failed && !reloop.show && !held && !battery && <Text style={s.small}>Điểm đón này chưa hỗ trợ gửi pin.</Text>}
        {!battery && held && (
          <View style={[s.reloop, heldOn && s.reloopOn, { alignItems: 'flex-start' }]}>
            <View style={[s.reloopIcon, { backgroundColor: '#B54708' }]}><Ionicons name="time-outline" size={22} color="#fff" /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.reloopTitle}>Pin chờ ghép · {held.code} · {held.totalCount} viên</Text>
              <Text style={s.reloopSub}>
                {!reloop?.show ? 'Sẽ tự gửi kèm khi bạn đặt xe ở khu vực có thùng ReLoop'
                  : heldOn ? `Tự gửi kèm chuyến này · +${held.estimatedPoints} điểm Eco · ưu tiên tài xế ReLoop trong 3 km`
                  : 'Không gửi kèm lần này · vẫn giữ “Chờ ghép” cho chuyến sau'}
              </Text>
            </View>
            {reloop?.show && (
              <Switch accessibilityLabel="Gửi kèm pin chờ ghép cho chuyến này" value={attachHeld} onValueChange={setAttachHeld}
                trackColor={{ false: COLORS.line, true: COLORS.green }} thumbColor="#fff" {...({ activeThumbColor: '#fff' } as object)} />
            )}
          </View>
        )}

        {(battery || (reloop?.show && !held)) && (
          battery ? (
            <Pressable accessibilityRole="button" onPress={openReloop} style={[s.reloop, s.reloopOn]}>
              <View style={s.reloopIcon}><Ionicons name="battery-charging-outline" size={22} color="#fff" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.reloopTitle}>Kèm pin · {battery.totalCount} viên · ≈{kg(battery.estimatedGrams)} kg</Text>
                <Text style={s.reloopSub}>+{battery.estimatedPoints} điểm Eco dự kiến · {battery.code}</Text>
              </View>
              <Text style={s.reloopAction}>Sửa</Text>
            </Pressable>
          ) : (
            <Pressable accessibilityRole="button" onPress={openReloop} style={s.reloop}>
              <View style={s.reloopIcon}><Ionicons name="battery-charging-outline" size={22} color="#fff" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.reloopTitle}>Gửi pin cũ</Text>
                <Text style={s.reloopSub}>Khu vực {reloop?.areaName} có thùng ReLoop · tài xế mang túi</Text>
              </View>
              <View style={s.addPill}><Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Thêm</Text></View>
            </Pressable>
          )
        )}

        {method === 'transfer' && <Text style={s.muted}>TTAP sẽ hiện mã QR khi có tài xế nhận chuyến. Hãy thanh toán trước khi xe khởi hành.</Text>}
        <View style={s.payRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Chọn cách thanh toán" onPress={() => setSheet('pay')} style={s.payBtn}>
            <Ionicons name={method === 'cash' ? 'cash-outline' : 'qr-code-outline'} size={20} color={COLORS.green} />
            <Text style={s.payText}>{method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản · VietQR'}</Text>
            <Ionicons name="chevron-down" size={16} color={COLORS.muted} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Chọn mã giảm" onPress={() => setSheet('promo')} style={s.payBtn}>
            <Ionicons name="pricetag-outline" size={20} color={COLORS.green} />
            <Text style={s.payText} numberOfLines={1}>{promo ? `−${money(discount)}` : promos.length ? `${promos.length} mã giảm` : 'Mã giảm'}</Text>
          </Pressable>
        </View>

        <ErrorText>{err}</ErrorText>
        {!chosen && err ? <Button title="Tải lại giá chuyến" onPress={() => { setErr(null); setQuoteRetry(v => v + 1); }} />
          : <Button title={uncertain ? 'Kiểm tra chuyến đã đặt' : chosen && regular && !battery && (!reloop || reloop.failed) ? `Xác nhận đặt xe không kèm pin · ${money(total)}` : chosen ? `Đặt ${chosen.name} · ${money(total)}${battery || heldOn ? ' · kèm pin' : ''}` : 'Đang tính giá…'} onPress={book} loading={busy} disabled={!chosen || (!uncertain && allPromos === null)} />}
      </ScrollView>

      <Modal transparent visible={!!sheet} animationType="slide" onRequestClose={() => setSheet(null)}>
        <Pressable style={s.scrim} onPress={() => setSheet(null)} accessibilityLabel="Đóng">
          <Pressable style={[s.modal, { paddingBottom: 20 + insets.bottom }]} onPress={() => {}} accessibilityViewIsModal>
            {sheet === 'pay' && (
              <>
                <Text style={s.title}>Cách thanh toán</Text>
                {([
                  { id: 'cash', icon: 'cash-outline', label: 'Tiền mặt', sub: 'Trả trực tiếp cho tài xế khi đến nơi' },
                  { id: 'transfer', icon: 'qr-code-outline', label: 'Chuyển khoản · VietQR', sub: 'Thanh toán khi có tài xế, trước khi bắt đầu chuyến' }
                ] as const).map((m) => (
                  <Pressable key={m.id} accessibilityRole="radio" accessibilityState={{ selected: method === m.id }} onPress={() => { setMethod(m.id); setSheet(null); }} style={[s.opt, method === m.id && s.optOn]}>
                    <View style={s.optIcon}><Ionicons name={m.icon} size={22} color={COLORS.green} /></View>
                    <View style={{ flex: 1 }}><Text style={s.optName}>{m.label}</Text><Text style={s.small}>{m.sub}</Text></View>
                    {method === m.id && <Ionicons name="checkmark-circle" size={22} color={COLORS.green} />}
                  </Pressable>
                ))}
              </>
            )}
            {sheet === 'promo' && (
              <>
                <Text style={s.title}>Mã giảm của bạn</Text>
                {!promos.length && <Text style={s.muted}>Chưa có mã phù hợp với loại xe này.</Text>}
                {promos.map((p) => {
                  const on = promo?.code === p.code;
                  return (
                    <Pressable key={p.code} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { setPromo(on ? null : p); setSheet(null); }} style={[s.opt, on && s.optOn]}>
                      <View style={s.optIcon}><Ionicons name="pricetag" size={20} color={COLORS.green} /></View>
                      <View style={{ flex: 1 }}><Text style={s.optName}>{p.title}</Text><Text style={s.small}>{p.code} · HSD {new Date(p.validTo).toLocaleDateString('vi-VN')}{p.source === 'reloop' ? ' · từ điểm Eco' : ''}</Text></View>
                      {chosen && <Text style={s.price}>−{money(promoDiscount(p, chosen.fare))}</Text>}
                    </Pressable>
                  );
                })}
                {promo && <Button title="Bỏ mã giảm" variant="ghost" onPress={() => { setPromo(null); setSheet(null); }} />}
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  back: { position: 'absolute', left: 16, top: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', elevation: 3, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8 },
  sheet: { flex: 1, marginTop: -20, backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 16 },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  title: { fontSize: 18, fontWeight: '800', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted },
  places: { borderWidth: 1.5, borderColor: COLORS.line, borderRadius: 14, paddingHorizontal: 12 },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  placeSep: { height: 1, backgroundColor: COLORS.line, marginLeft: 20 },
  pdot: { width: 10, height: 10, borderRadius: 5 },
  placeText: { flex: 1, fontSize: 14, color: COLORS.ink },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 14, borderWidth: 2, borderColor: COLORS.line },
  optOn: { borderColor: COLORS.green, backgroundColor: COLORS.greenBg },
  optIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: COLORS.greenSoft, alignItems: 'center', justifyContent: 'center' },
  optName: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  small: { fontSize: 12, color: COLORS.muted },
  price: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  strike: { fontSize: 12, color: COLORS.subtle, textDecorationLine: 'line-through' },
  reloop: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 14, backgroundColor: COLORS.greenBg, borderWidth: 1.5, borderColor: COLORS.greenSoft },
  reloopOn: { borderColor: COLORS.green, backgroundColor: COLORS.greenSoft },
  reloopIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center' },
  reloopTitle: { fontSize: 15, fontWeight: '800', color: COLORS.greenDark },
  reloopSub: { fontSize: 12, color: COLORS.muted },
  reloopAction: { fontWeight: '800', color: COLORS.green, fontSize: 14 },
  addPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: COLORS.green },
  payRow: { flexDirection: 'row', gap: 8 },
  payBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1.5, borderColor: COLORS.line },
  payText: { flex: 1, fontWeight: '700', color: COLORS.ink, fontSize: 14 },
  scrim: { flex: 1, backgroundColor: 'rgba(16,35,26,0.45)', justifyContent: 'flex-end' },
  modal: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 10 }
});
