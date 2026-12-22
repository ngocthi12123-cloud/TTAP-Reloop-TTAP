import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, money, type Payment } from '../lib/api';
import { COLORS } from '../lib/config';
import { Button, Card, ErrorText } from '../components/ui';
import { QrCode } from '../components/QrCode';

const say = (m: string) => (Platform.OS === 'web' ? window.alert(m) : Alert.alert('TTAP', m));
async function copy(text: string, label: string) {
  try {
    if (Platform.OS === 'web') await navigator.clipboard.writeText(text);
    else await Share.share({ message: text });   // điện thoại: dùng bảng chia sẻ để sao chép, không cần thêm thư viện
    if (Platform.OS === 'web') say(`Đã sao chép ${label}`);
  } catch { say(text); }
}

/**
 * Figma K5q – thanh toán chuyển khoản bằng VietQR: mã QR, số tài khoản, số tiền, nội dung.
 * Ngân hàng báo đã nhận (webhook) → màn tự chuyển sang "Đã thanh toán". Chỉ mô phỏng khi máy chủ cho phép.
 */
export default function Pay() {
  const router = useRouter();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const [p, setP] = useState<Payment | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const action = useRef(false);
  const seq = useRef(0);
  const [retry, setRetry] = useState(0);
  const [cashConfirm, setCashConfirm] = useState(false);
  const back = () => router.canGoBack() ? router.back() : router.replace('/trip');
  const finished = !!p && (p.paid || !p.vietqr);
  useEffect(() => {
    if (finished) return;
    let alive = true, pending = false;
    async function load() {
      if (pending || action.current) return;
      const id = ++seq.current;
      pending = true;
      try {
        const next = await api<Payment>('GET', `/veo/trips/${tripId}/payment`);
        if (alive && id === seq.current) { setP(next); setErr(null); }
      } catch (e: any) { if (alive && id === seq.current) setErr(e.message); }
      finally { pending = false; }
    }
    void load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [tripId, retry, finished]);

  async function submit(cash: boolean) {
    if (action.current || !p || p.paid) return;
    action.current = true; seq.current++;
    setBusy(true); setErr(null);
    try {
      if (cash) {
        await api('PATCH', `/veo/trips/${tripId}/payment-method`, { method:'cash' });
        back(); return;
      }
      if (p.canSimulate && p.vietqr?.demo) await api('POST', `/veo/trips/${tripId}/payment/simulate`);
      const x = await api<Payment>('GET', `/veo/trips/${tripId}/payment`);
      setP(x);
      if (!x.paid) setErr('Đang chờ xác nhận. Nếu bạn đã chuyển, vui lòng không chuyển thêm lần nữa.');
    } catch (e: any) { setErr(e.message); }
    finally { action.current=false; setBusy(false); setConfirm(false); setCashConfirm(false); }
  }

  if (!p) return <SafeAreaView style={[st.center,{padding:20,gap:16}]}>{err ? <>
    <ErrorText>{err}</ErrorText><Button title="Thử lại" onPress={()=>setRetry(i=>i+1)} />
  </> : <ActivityIndicator color={COLORS.green} />}<Button variant="ghost" title="Về chuyến" onPress={back} /></SafeAreaView>;
  const q = p.vietqr;
  const simulation = p.canSimulate && !!q?.demo;
  if (p.status==='cancelled' || p.status==='no_driver' || p.method==='cash' || (!p.paid && !q && !p.unavailable)) return (
    <SafeAreaView style={[st.center,{padding:24,gap:16}]}>
      <Text style={st.h1}>{p.method==='cash' ? 'Trả bằng tiền mặt' : 'Mã thanh toán đã đóng'}</Text>
      <Text style={st.muted}>{p.refundStatus==='pending' ? 'Đã ghi nhận yêu cầu hoàn tiền.' : 'Quay lại chuyến để xem trạng thái mới nhất.'}</Text>
      <Button title="Về chuyến" onPress={back}/>
    </SafeAreaView>
  );

  if (p.paid) return (
    <SafeAreaView style={[st.center, { padding: 24, gap: 12 }]}>
      <View style={st.ok}><Ionicons name="checkmark" size={40} color="#fff" /></View>
      <Text style={st.h1}>Đã thanh toán {money(p.amount)}</Text>
      <Text style={st.muted}>Chuyến {p.code} · chuyển khoản VietQR{p.paidAt ? ` lúc ${new Date(p.paidAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}</Text>
      <Button title="Về chuyến" style={{ alignSelf: 'stretch' }} onPress={back} />
    </SafeAreaView>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }} edges={['top', 'bottom']}>
      <View style={st.bar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={back} disabled={busy} style={st.back}><Ionicons name="chevron-back" size={24} color={COLORS.ink} /></Pressable>
        <Text style={st.title}>Thanh toán · {p.code}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Card style={{ alignItems: 'center', gap: 10 }}>
          {p.status !== 'completed' && <Text style={{fontSize:16,fontWeight:'700',color:COLORS.ink}}>Thanh toán trước khi khởi hành</Text>}
          <View style={st.brand}><Text style={st.brandV}>Viet</Text><Text style={st.brandQR}>QR</Text><Text style={st.napas}>· NAPAS 247</Text></View>
          {q && <QrCode value={q.payload} size={232} />}
          {q?.demo && <Text style={st.demo}>Mã minh họa · Không chuyển tiền thật</Text>}
          <Text style={st.amount}>{money(p.amount)}</Text>
          <Text style={st.muted}>{p.unavailable ? 'TTAP chưa thể xác minh chuyển khoản. Vui lòng đổi sang tiền mặt.' : simulation ? 'Chọn Xác nhận thanh toán để thử luồng QR.' : q?.demo ? 'Chưa cấu hình ngân hàng. Hãy chọn tiền mặt.' : 'Quét bằng ứng dụng ngân hàng. Kiểm tra số tiền và nội dung.'}</Text>
        </Card>
        {q && !q.demo && (
          <Card>
            <Line label="Ngân hàng" value={q.bankName} />
            <Line label="Số tài khoản" value={q.account} onCopy={() => copy(q.account.replace(/\s/g, ''), 'số tài khoản')} />
            <Line label="Chủ tài khoản" value={q.accountName} />
            <Line label="Số tiền" value={money(p.amount)} onCopy={() => copy(String(p.amount), 'số tiền')} />
            <Line label="Nội dung" value={q.memo} onCopy={() => copy(q.memo, 'nội dung')} />
          </Card>
        )}
        <View style={st.note}><Ionicons name="information-circle" size={18} color={COLORS.amber} /><Text style={{ flex: 1, color: COLORS.amber, fontSize: 13 }}>{p.status==='completed' ? 'Không thanh toán lại nếu đã chuyển khoản.' : 'Tài xế có thể bắt đầu khi TTAP xác nhận thanh toán. Tiền chỉ vào ví tài xế sau khi hoàn thành chuyến.'}</Text></View>
        <ErrorText>{err}</ErrorText>
        {q && (simulation || !q.demo) && <Button title={simulation ? 'Xác nhận thanh toán' : 'Kiểm tra thanh toán'} loading={busy} onPress={() => simulation ? setConfirm(true) : void submit(false)} />}
        <Button title="Đổi sang trả tiền mặt" variant="ghost" onPress={()=>setCashConfirm(true)} disabled={busy} />
      </ScrollView>

      <Modal transparent visible={confirm || cashConfirm} animationType="fade" onRequestClose={() => { if (!busy) { setConfirm(false); setCashConfirm(false); } }}>
        <View style={st.scrim}>
          <View style={st.dialog} accessibilityViewIsModal>
            <Text style={st.h1}>{cashConfirm ? 'Đổi sang tiền mặt?' : 'Xác nhận '+money(p.amount)+'?'}</Text>
            <Text style={st.muted}>{cashConfirm ? 'Chỉ đổi khi chưa chuyển tiền. Bạn sẽ trả trực tiếp cho tài xế.' : 'Xác nhận giao dịch mô phỏng cho chuyến '+p.code+'. Không chuyển tiền thật.'}</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Hủy" variant="outline" style={{ flex: 1 }} disabled={busy} onPress={() => {setConfirm(false);setCashConfirm(false);}} />
              <Button title={cashConfirm ? "Đổi" : "Xác nhận"} style={{ flex: 1.3 }} loading={busy} onPress={()=>submit(cashConfirm)} />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Line({ label, value, onCopy }: { label: string; value: string; onCopy?: () => void }) {
  return (
    <View style={st.line}>
      <Text style={st.muted}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
        <Text style={st.value} selectable>{value}</Text>
        {onCopy && <Pressable accessibilityRole="button" accessibilityLabel={`Sao chép ${label.toLowerCase()}`} onPress={onCopy} hitSlop={8}><Ionicons name="copy-outline" size={18} color={COLORS.green} /></Pressable>}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.bg },
  bar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '800', color: COLORS.ink },
  brand: { flexDirection: 'row', alignItems: 'baseline' },
  brandV: { fontSize: 20, fontWeight: '800', color: COLORS.red },
  brandQR: { fontSize: 20, fontWeight: '800', color: COLORS.ink },
  napas: { fontSize: 12, color: COLORS.muted, marginLeft: 6 },
  demo: { fontSize: 12, color: COLORS.amber, textAlign: 'center', backgroundColor: COLORS.amberSoft, padding: 8, borderRadius: 10 },
  amount: { fontSize: 30, fontWeight: '800', color: COLORS.ink },
  muted: { fontSize: 13, color: COLORS.muted, textAlign: 'center' },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  value: { fontSize: 15, fontWeight: '700', color: COLORS.ink, flexShrink: 1, textAlign: 'right' },
  note: { flexDirection: 'row', gap: 8, backgroundColor: COLORS.amberSoft, borderRadius: 12, padding: 10 },
  ok: { width: 80, height: 80, borderRadius: 40, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 20, fontWeight: '800', color: COLORS.ink, textAlign: 'center' },
  scrim: { flex: 1, backgroundColor: 'rgba(16,35,26,0.5)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { backgroundColor: '#fff', borderRadius: 20, padding: 20, gap: 12, alignSelf: 'stretch' }
});
