import { Ionicons } from '@expo/vector-icons';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { kg, type Offer } from '../lib/api';
import { C, money } from '../lib/config';
import { RouteMap } from './RouteMap';
import { Button, ErrorText, Pill } from './ui';

// Tính lại từ hạn ban đầu sau mỗi lần mở khóa, không đếm số lần bộ hẹn giờ chạy.
export function useOfferSeconds(deadline: number, onExpire: () => void) {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  const expire = useRef(onExpire);
  useLayoutEffect(() => { expire.current = onExpire; }, [onExpire]);
  useEffect(() => {
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft(seconds);
      if (!seconds) { clearInterval(timer); expire.current(); }
    }, 200);
    return () => clearInterval(timer);
  }, [deadline]);
  return left;
}

/**
 * Đơn mới kiểu Grab (Figma D2s): bản đồ tuyến đón → trả, tên khách, cước, cách thanh toán,
 * biểu tượng "Có pin" kèm khai báo (FR-23), đếm ngược theo hạn của máy chủ. Hết giờ tự bỏ qua.
 */
export function OfferSheet({ offer, me, onAccept, onDecline }: {
  offer: Offer; me: { lat: number; lng: number } | null;
  onAccept: () => Promise<void>; onDecline: (auto: boolean) => void;
}) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = useRef(false);
  const t = offer.trip;

  function decline(auto: boolean) {
    if (done.current) return;
    done.current = true;
    onDecline(auto);
  }
  const left = useOfferSeconds(offer.deadline, () => decline(true));

  const map = useMemo(() => ({ me, from: { ...t.pickup, label: 'Đón' }, to: { ...t.dropoff, label: 'Trả' }, route: true }), [t.pickup, t.dropoff, me]);
  async function accept() {
    if (done.current) return;
    if (Date.now() >= offer.deadline) { decline(true); return; }
    setBusy(true); setErr(null);
    try { done.current = true; await onAccept(); } catch (e: any) { done.current = false; setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal transparent animationType="slide" visible onRequestClose={() => decline(false)}>
      <View style={st.scrim}>
        <View style={[st.sheet, { paddingBottom: 16 + insets.bottom }]} accessibilityViewIsModal>
          <View style={st.head}>
            <Text style={st.title} accessibilityRole="header">Đơn mới · {t.vehicleName}</Text>
            <View style={st.timer} accessibilityLabel={`Còn ${left} giây`}><Text style={st.timerText}>{left}s</Text></View>
          </View>
          <View style={st.track}><View style={[st.fill, { width: `${Math.min(100, left * 100000 / offer.ttlMs)}%` }]} /></View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 10 }}>
          <RouteMap data={map} style={st.map} />
          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={st.fare}>{money(t.total)}</Text>
              <Text style={st.muted}>{t.distanceKm} km · {t.customer.name}</Text>
            </View>
            <Pill label={t.paymentMethod === 'transfer' ? 'Chuyển khoản' : 'Tiền mặt'} tone={t.paymentMethod === 'transfer' ? 'blue' : 'gray'} />
          </View>
          <View style={st.place}><View style={[st.dot, { backgroundColor: C.green }]} /><Text style={st.placeText} numberOfLines={1}>{t.pickup.name}</Text></View>
          <View style={st.place}><View style={[st.dot, { backgroundColor: C.red }]} /><Text style={st.placeText} numberOfLines={1}>{t.dropoff.name}</Text></View>
          {t.hasBattery && t.battery && (
            <View style={st.battery}>
              <Ionicons name="battery-charging" size={20} color={C.greenDark} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: C.greenDark }}>Có pin ReLoop · {t.battery.totalCount} viên ≈{kg(t.battery.estimatedGrams)}</Text>
                <Text style={st.muted}>{t.battery.items.map((i) => `${i.quantity} ${i.typeName.replace('Pin ', '')}`).join(', ')} · thưởng theo số cân</Text>
              </View>
            </View>
          )}
          </ScrollView>
          <ErrorText>{err}</ErrorText>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Bỏ qua" variant="outline" style={{ flex: 1 }} onPress={() => decline(false)} disabled={busy} />
            <Button title="Nhận chuyến" style={{ flex: 1.6 }} onPress={accept} loading={busy} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(16,35,26,0.45)', justifyContent: 'flex-end' },
  sheet: { maxHeight: '94%', backgroundColor: C.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 18, fontWeight: '800', color: C.ink },
  timer: { minWidth: 44, height: 32, borderRadius: 16, backgroundColor: C.dark, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  timerText: { color: C.white, fontWeight: '800' },
  track: { height: 5, borderRadius: 3, backgroundColor: C.greenSoft, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.green },
  map: { height: 170, borderRadius: 16 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  fare: { fontSize: 26, fontWeight: '800', color: C.ink },
  muted: { fontSize: 13, color: C.muted },
  place: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  placeText: { fontSize: 14, color: C.ink, flex: 1 },
  battery: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: C.greenSoft, borderRadius: 14, padding: 10 }
});
