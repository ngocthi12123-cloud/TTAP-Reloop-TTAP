import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../lib/api';
import { COLORS as C } from '../lib/config';

type U = { name: string; phone: string; email?: string | null };

/** Thông tin đăng nhập: sửa họ tên, Gmail; đổi mật khẩu (cần mật khẩu hiện tại). */
export function AccountForms({ user, onSaved }: { user: U; onSaved: () => Promise<void> | void }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'password'>('view');
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email ?? '');
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setErr(null); setOk(null);
    try { await fn(); setOk(done); setMode('view'); setCur(''); setPw(''); setPw2(''); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const save = () => run(async () => { await api('PATCH', '/veo/me', { name: name.trim(), email: email.trim() }); await onSaved(); }, 'Đã lưu thông tin');
  const change = () => run(async () => {
    if (pw !== pw2) throw new Error('Hai lần nhập mật khẩu mới chưa khớp');
    await api('POST', '/veo/me/password', { current: cur, password: pw });
  }, 'Đã đổi mật khẩu. Lần sau đăng nhập bằng mật khẩu mới.');

  return (
    <View style={st.card}>
      <View style={st.row}><Text style={st.h2}>Thông tin đăng nhập</Text>
        {mode === 'view' && <Pressable accessibilityRole="button" onPress={() => { setName(user.name); setEmail(user.email ?? ''); setMode('edit'); setOk(null); }}><Text style={st.link}>Sửa</Text></Pressable>}
      </View>
      {mode === 'edit' ? (
        <>
          <F label="Họ và tên" value={name} onChange={setName} />
          <F label="Gmail" value={email} onChange={setEmail} email />
          <Text style={st.muted}>Số điện thoại {user.phone} dùng để nhận mã OTP, không đổi được trong app.</Text>
        </>
      ) : (
        <>
          <Line k="Họ và tên" v={user.name} />
          <Line k="Gmail" v={user.email ?? 'Chưa có'} />
          <Line k="Số điện thoại" v={user.phone} />
        </>
      )}
      {mode === 'password' && (
        <>
          <F label="Mật khẩu hiện tại" value={cur} onChange={setCur} secure />
          <F label="Mật khẩu mới (ít nhất 6 ký tự)" value={pw} onChange={setPw} secure />
          <F label="Nhập lại mật khẩu mới" value={pw2} onChange={setPw2} secure />
        </>
      )}
      {err && <Text style={st.err}>{err}</Text>}
      {ok && <Text style={st.ok}>{ok}</Text>}
      {mode === 'view' ? (
        <Btn title="Đổi mật khẩu" icon="key-outline" onPress={() => { setMode('password'); setOk(null); setErr(null); }} />
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn title="Hủy" onPress={() => { setMode('view'); setErr(null); }} flex />
          <Btn title={busy ? 'Đang lưu…' : mode === 'edit' ? 'Lưu' : 'Đổi mật khẩu'} solid flex onPress={mode === 'edit' ? save : change}
            disabled={busy || (mode === 'edit' ? name.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) : !cur || pw.length < 6 || !pw2)} />
        </View>
      )}
    </View>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return <View style={st.row}><Text style={st.muted}>{k}</Text><Text style={st.val} numberOfLines={1}>{v}</Text></View>;
}
function F({ label, value, onChange, secure, email }: { label: string; value: string; onChange: (v: string) => void; secure?: boolean; email?: boolean }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={st.label}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} secureTextEntry={secure} keyboardType={email ? 'email-address' : 'default'}
        autoCapitalize={email || secure ? 'none' : 'words'} autoCorrect={false} style={[st.input, Platform.OS === 'web' && ({ outlineWidth: 0 } as object)]} />
    </View>
  );
}
function Btn({ title, onPress, solid, flex, disabled, icon }: { title: string; onPress: () => void; solid?: boolean; flex?: boolean; disabled?: boolean; icon?: keyof typeof Ionicons.glyphMap }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} disabled={disabled}
      style={[st.btn, solid ? { backgroundColor: C.green, borderColor: C.green } : null, flex && { flex: 1 }, disabled && { opacity: 0.5 }]}>
      {icon && <Ionicons name={icon} size={18} color={solid ? '#fff' : C.greenDark} />}
      <Text style={{ fontWeight: '800', color: solid ? '#fff' : C.greenDark }}>{title}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 14, gap: 10 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  h2: { fontSize: 16, fontWeight: '800', color: C.ink },
  link: { color: C.green, fontWeight: '800' },
  muted: { fontSize: 13, color: C.muted },
  val: { fontSize: 14, color: C.ink, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  label: { fontSize: 12, fontWeight: '600', color: C.muted },
  input: { height: 46, borderRadius: 12, borderWidth: 1.5, borderColor: C.line, paddingHorizontal: 12, fontSize: 15, color: C.ink },
  err: { color: C.red, fontSize: 13 },
  ok: { color: C.green, fontSize: 13, fontWeight: '600' },
  btn: { minHeight: 44, borderRadius: 12, borderWidth: 1.5, borderColor: C.line, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }
});
