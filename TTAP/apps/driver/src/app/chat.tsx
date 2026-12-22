import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { veo } from '../lib/api';
import { C } from '../lib/config';

type Msg = { id: string; body: string; at: string; mine: boolean };
type Thread = { messages: Msg[]; canSend: boolean; peer: { name: string; phone: string } };
const QUICK = ['Tôi đã đến điểm đón', 'Tôi đang tới, khoảng 3 phút', 'Bạn đứng ở đâu ạ?', 'Kẹt xe, đợi tôi chút nhé', 'Nhớ mang túi pin nhé'];

/** Chat trong chuyến giữa tài xế và khách; nút gọi ở góc trên. Tự tải tin mới mỗi 3 giây. */
export default function Chat() {
  const router = useRouter();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const [t, setT] = useState<Thread | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const list = useRef<FlatList<Msg>>(null);

  const load = useCallback(() => veo<Thread>('GET', `/veo/trips/${tripId}/messages`).then((r) => { setT(r); setErr(null); }).catch((e) => setErr(e.message)), [tripId]);
  useEffect(() => { load(); const iv = setInterval(load, 3000); return () => clearInterval(iv); }, [load]);
  useEffect(() => { setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50); }, [t?.messages.length]);

  // fromInput: chỉ xóa ô nhập khi gửi chính nội dung đã gõ (bấm câu nhanh không làm mất chữ đang gõ dở)
  async function send(body: string, fromInput = false) {
    const b = body.trim();
    if (!b || busy) return;
    setBusy(true); setErr(null);
    try {
      const m = await veo<Msg>('POST', `/veo/trips/${tripId}/messages`, { body: b });
      setT((x) => (x ? { ...x, messages: [...x.messages.filter((y) => y.id !== m.id), m] } : x));
      if (fromInput) setText((cur) => (cur.trim() === b ? '' : cur));
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const call = () => t && Linking.openURL(`tel:${t.peer.phone}`).catch(() => setErr('Máy này không gọi điện được'));
  const time = (s: string) => new Date(s).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
      <View style={st.head}>
        <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => router.back()} style={st.iconBtn}><Ionicons name="chevron-back" size={22} color={C.ink} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={st.name} numberOfLines={1}>{t?.peer.name ?? 'Đang tải…'}</Text>
          <Text style={st.sub}>{'Khách hàng'} · chỉ nhắn trong chuyến này</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Gọi ${t?.peer.name ?? ''}`} onPress={call} disabled={!t} style={[st.iconBtn, { backgroundColor: C.green }]}>
          <Ionicons name="call" size={20} color="#fff" />
        </Pressable>
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <FlatList ref={list} style={{ flex: 1 }} data={t?.messages ?? []} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: 14, gap: 8, flexGrow: 1 }}
          ListEmptyComponent={<Text style={st.empty}>{t ? 'Chưa có tin nhắn. Chọn câu nhanh bên dưới hoặc tự gõ.' : ''}</Text>}
          renderItem={({ item }) => (
            <View style={[st.bubble, item.mine ? st.mine : st.theirs]}>
              <Text style={{ color: item.mine ? '#fff' : C.ink, fontSize: 15, lineHeight: 21 }}>{item.body}</Text>
              <Text style={[st.time, item.mine && { color: 'rgba(255,255,255,0.75)' }]}>{time(item.at)}</Text>
            </View>
          )} />
        {err && <Text style={st.err}>{err}</Text>}
        {t && !t.canSend ? (
          <Text style={st.closed}>Chuyến đã kết thúc, không nhắn tin được nữa.</Text>
        ) : (
          <>
            <FlatList horizontal style={{ flexGrow: 0, flexShrink: 0 }} data={QUICK} keyExtractor={(q) => q} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingBottom: 8, alignItems: 'center' }}
              renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => send(item)} style={st.quick}><Text style={{ color: C.greenDark, fontWeight: '600' }}>{item}</Text></Pressable>} />
            <View style={st.inputRow}>
              <TextInput accessibilityLabel="Tin nhắn" value={text} onChangeText={setText} placeholder="Nhập tin nhắn…" placeholderTextColor={C.subtle}
                style={st.input} maxLength={500} onSubmitEditing={() => send(text, true)} returnKeyType="send" />
              <Pressable accessibilityRole="button" accessibilityLabel="Gửi" onPress={() => send(text, true)} disabled={!text.trim() || busy} style={[st.send, (!text.trim() || busy) && { opacity: 0.4 }]}>
                <Ionicons name="send" size={18} color="#fff" />
              </Pressable>
            </View>
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: C.line },
  iconBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.greenBg, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 17, fontWeight: '800', color: C.ink },
  sub: { fontSize: 12, color: C.muted },
  empty: { textAlign: 'center', color: C.muted, marginTop: 40, paddingHorizontal: 30, lineHeight: 20 },
  bubble: { maxWidth: '80%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, gap: 2 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.green, borderBottomRightRadius: 4 },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#fff', borderBottomLeftRadius: 4 },
  time: { fontSize: 11, color: C.muted, alignSelf: 'flex-end' },
  err: { color: C.red, textAlign: 'center', paddingHorizontal: 16, paddingBottom: 6 },
  closed: { textAlign: 'center', color: C.muted, padding: 16 },
  quick: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: C.greenSoft },
  inputRow: { flexDirection: 'row', gap: 8, padding: 12, paddingTop: 4, backgroundColor: C.bg },
  input: { flex: 1, height: 46, borderRadius: 23, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, paddingHorizontal: 16, fontSize: 15, color: C.ink },
  send: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' }
});
