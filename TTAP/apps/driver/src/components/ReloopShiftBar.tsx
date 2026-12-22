import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { kg, veo } from '../lib/api';
import { C } from '../lib/config';

export type Shift = {
  available: boolean; enrolled?: boolean; programStatus?: string | null; acceptingPins?: boolean; eligible?: boolean; reason?: string | null;
  emptyTags?: number; loadGrams?: number; maxGrams?: number; waitingPickup?: number;
};

/**
 * Thanh "Nhận pin trong ca này" trên trang chủ TTAP Driver.
 * Túi thu gom đầy thì tài xế gạt tắt một chạm: TTAP ngừng gửi đơn kèm pin, chuyến thường vẫn nhận bình thường.
 */
export function ReloopShiftBar({ onOpenReloop }: { onOpenReloop: () => void }) {
  const [s, setS] = useState<Shift | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => { veo<Shift>('GET', '/veo/driver/reloop-shift').then(setS).catch(() => {}); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load]);

  async function toggle(next: boolean) {
    if (!s) return;
    const prev = s;
    setS({ ...s, acceptingPins: next }); setBusy(true); setErr(null);
    try { setS(await veo<Shift>('PATCH', '/veo/driver/reloop-shift', { acceptingPins: next })); }
    catch (e: any) { setS(prev); setErr(e.message); }
    finally { setBusy(false); }
  }

  if (!s?.available) return null; // ReLoop tạm lỗi: ẩn thanh, việc chạy xe không ảnh hưởng

  if (!s.enrolled) {
    return (
      <Pressable accessibilityRole="button" onPress={onOpenReloop} style={[st.bar, st.barIdle]}>
        <View style={[st.icon, { backgroundColor: C.greenSoft }]}><Ionicons name="battery-charging-outline" size={20} color={C.green} /></View>
        <View style={{ flex: 1 }}>
          <Text style={st.title}>Thu gom pin ReLoop</Text>
          <Text style={st.sub}>Chưa tham gia · đăng ký để nhận thêm thưởng mỗi túi pin</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={C.muted} />
      </Pressable>
    );
  }

  const on = !!s.acceptingPins;
  const loadPct = s.maxGrams ? Math.min(100, Math.round(((s.loadGrams ?? 0) / s.maxGrams) * 100)) : 0;
  const sub = !on
    ? 'Đang tắt · TTAP không gửi đơn kèm pin, chuyến thường vẫn nhận'
    : s.eligible
      ? `Còn ${s.emptyTags} túi trống · đang chở ${kg(s.loadGrams ?? 0)}/${kg(s.maxGrams ?? 0)}`
      : `${s.reason ?? 'Chưa đủ điều kiện nhận pin'} · chưa nhận được đơn kèm pin`;

  return (
    <View style={[st.bar, on ? (s.eligible ? st.barOn : st.barWarn) : st.barOff]} accessibilityRole="toolbar" accessibilityLabel="Nhận pin trong ca này">
      <Pressable accessibilityRole="button" accessibilityLabel="Mở ReLoop" onPress={onOpenReloop} style={[st.icon, { backgroundColor: on ? C.green : C.line }]}>
        <Ionicons name={on ? 'battery-charging' : 'battery-dead-outline'} size={20} color={on ? C.white : C.muted} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text style={st.title}>Nhận pin trong ca này</Text>
        <Text style={[st.sub, on && !s.eligible && { color: C.amber }]} numberOfLines={2}>{sub}</Text>
        {on && s.eligible && (
          <View style={st.track} accessibilityLabel={`Tải pin trên xe ${loadPct}%`}><View style={[st.fill, { width: `${loadPct}%`, backgroundColor: loadPct >= 80 ? '#D98A00' : C.green }]} /></View>
        )}
        {err && <Text style={st.err}>{err}</Text>}
      </View>
      {busy ? <ActivityIndicator color={C.green} /> : null}
      <Switch
        accessibilityLabel={on ? 'Tắt nhận pin trong ca này' : 'Bật nhận pin trong ca này'}
        value={on} onValueChange={toggle} disabled={busy}
        trackColor={{ false: C.line, true: C.lime }} thumbColor={on ? C.green : '#fff'}
        {...({ activeThumbColor: C.green } as object)}
      />
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, borderWidth: 1.5 },
  barIdle: { backgroundColor: C.white, borderColor: C.line },
  barOn: { backgroundColor: C.greenSoft, borderColor: C.green },
  barWarn: { backgroundColor: C.amberSoft, borderColor: '#F0C36A' },
  barOff: { backgroundColor: C.white, borderColor: C.line },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '800', color: C.ink },
  sub: { fontSize: 12, color: C.muted, marginTop: 1 },
  track: { height: 5, borderRadius: 3, backgroundColor: '#D3E8DB', marginTop: 6, overflow: 'hidden' },
  fill: { height: 5, borderRadius: 3 },
  err: { fontSize: 12, color: C.red, marginTop: 2 }
});
