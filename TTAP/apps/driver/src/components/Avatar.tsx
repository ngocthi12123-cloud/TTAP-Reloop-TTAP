import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { veo, type User } from '../lib/api';
import { C } from '../lib/config';
import { onPortraitReset, pickPhoto, uploadDoc } from './DocPicker';

// Ảnh đại diện = ảnh chân dung tài xế đã nộp (lưu mã hóa trên máy chủ). Nhớ tạm trong phiên để khỏi tải lại ở mỗi màn.
const cache = new Map<string, string>();
const listeners = new Set<() => void>();
const keyOf = (u: User) => `${u.id}:portrait`;
onPortraitReset(() => { cache.clear(); listeners.forEach((f) => f()); });

function usePortrait(user: User | null) {
  const has = !!user?.documents?.includes('portrait');
  const key = user && has ? keyOf(user) : null;
  const [ver, setVer] = useState(0);
  useEffect(() => { const f = () => setVer((v) => v + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  useEffect(() => {
    if (!key || cache.has(key)) return;
    let alive = true;
    veo<{ mime: string; base64: string }>('GET', '/veo/driver/documents/portrait')
      .then((r) => { if (alive && !cache.has(key)) {
        cache.set(key, `data:${r.mime};base64,${r.base64}`); listeners.forEach(f => f());
      } })
      .catch(() => {});
    return () => { alive = false; };
  }, [key, ver]);
  return key ? cache.get(key) ?? null : null;
}

/** Vòng tròn ảnh đại diện; không có ảnh thì hiện chữ cái cuối tên. editable: chạm để chụp / chọn ảnh mới. */
export function Avatar({ user, size = 56, editable, onChanged }: { user: User | null; size?: number; editable?: boolean; onChanged?: () => void }) {
  const uri = usePortrait(user);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const initial = user?.name?.trim().split(/\s+/).pop()?.[0]?.toUpperCase() ?? 'T';

  async function change() {
    setErr(null);
    try {
      const p = await pickPhoto({ title: 'Ảnh đại diện', hint: 'Ảnh rõ mặt, nhìn thẳng, không đeo kính râm hay khẩu trang. Khách thấy ảnh này khi bạn nhận chuyến.', square: true });
      if (!p || !user) return;
      setBusy(true);
      await uploadDoc('portrait', p);
      cache.set(keyOf(user), `data:image/jpeg;base64,${p.base64}`);
      listeners.forEach((f) => f());
      onChanged?.();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  const circle = (
    <View style={[st.circle, { width: size, height: size, borderRadius: size / 2 }]}>
      {uri ? <Image source={{ uri }} style={{ width: size, height: size }} accessibilityIgnoresInvertColors /> : <Text style={[st.initial, { fontSize: size * 0.38 }]}>{initial}</Text>}
      {busy && <View style={st.busy}><ActivityIndicator color={C.white} /></View>}
    </View>
  );
  if (!editable) return circle;
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={uri ? 'Đổi ảnh đại diện' : 'Thêm ảnh đại diện'} onPress={change} disabled={busy}>
        {circle}
        <View style={st.cam}><Ionicons name="camera" size={14} color={C.white} /></View>
      </Pressable>
      {err && <Text style={st.err} accessibilityRole="alert">{err}</Text>}
    </View>
  );
}

const st = StyleSheet.create({
  circle: { backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initial: { color: C.white, fontWeight: '800' },
  busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,.35)', alignItems: 'center', justifyContent: 'center' },
  cam: { position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: C.ink, borderWidth: 2, borderColor: C.white, alignItems: 'center', justifyContent: 'center' },
  err: { fontSize: 11, color: C.red, maxWidth: 140, textAlign: 'center' }
});
