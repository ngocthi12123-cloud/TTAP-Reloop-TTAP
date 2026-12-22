import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type User } from '../lib/api';
import { COLORS } from '../lib/config';
import { useSession } from '../lib/session';
import { Button, ErrorText } from '../components/ui';

type Step = 'login' | 'otp-login' | 'otp-login-code' | 'reg-phone' | 'reg-otp' | 'reg-profile' | 'forgot' | 'forgot-reset';
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());

/**
 * Đăng nhập bằng Gmail + mật khẩu. Chưa có tài khoản: Đăng ký → số điện thoại → mã OTP
 * → Hoàn tất hồ sơ: họ tên, Gmail, mật khẩu (Figma K1c, K1d).
 */
export default function Login() {
  const { login } = useSession();
  const [step, setStep] = useState<Step>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [agree, setAgree] = useState(false);
  const [regToken, setRegToken] = useState('');
  const [name, setName] = useState('');
  const [password2, setPassword2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const go = (s: Step) => { setErr(null); setStep(s); };
  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  const loginEmail = () => run(async () => {
    const r = await api<{ token: string; user: User }>('POST', '/veo/auth/login', { email, password, role: 'customer' });
    await login(r.token, r.user);
  });
  const otpRequest = (path: string, next: Step) => run(async () => {
    await api('POST', path, { phone });
    setCode(''); go(next);
  });
  const otpLogin = () => run(async () => {
    const r = await api<{ token: string; user: User }>('POST', '/veo/auth/otp/verify', { phone, code });
    if (r.user.role !== 'customer') throw new Error('Tài khoản này là tài xế. Hãy dùng app TTAP Driver.');
    await login(r.token, r.user);
  });
  const regVerify = () => run(async () => {
    const r = await api<{ regToken: string }>('POST', '/veo/auth/register/verify', { phone, code });
    setRegToken(r.regToken); go('reg-profile');
  });
  const regComplete = () => run(async () => {
    if (password !== password2) throw new Error('Hai lần nhập mật khẩu chưa khớp');
    const r = await api<{ token: string; user: User }>('POST', '/veo/auth/register/complete', { phone, regToken, role: 'customer', name, email, password });
    await login(r.token, r.user);
  });

  const resetPw = () => run(async () => {
    if (password !== password2) throw new Error('Hai lần nhập mật khẩu chưa khớp');
    const r = await api<{ token: string; user: User }>('POST', '/veo/auth/password/reset', { phone, code, password, role: 'customer' });
    await login(r.token, r.user);
  });
  const back = step === 'login' ? null : step === 'reg-profile' ? null
    : () => go(step === 'otp-login-code' ? 'otp-login' : step === 'reg-otp' ? 'reg-phone' : step === 'forgot-reset' ? 'forgot' : 'login');
  const hero = step === 'login' || step === 'otp-login' || step === 'otp-login-code';

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          {hero ? (
            <View style={s.hero}>
              <View style={s.logoRow}><View style={s.logo}><Text style={s.logoText}>T</Text></View><Text style={s.brand}>TTAP</Text></View>
              <Text style={s.h1} accessibilityRole="header">Hôm nay bạn đi đâu?</Text>
              <Text style={s.sub}>Đặt xe, giao hàng và gửi pin cũ qua miniapp ReLoop Battery, tất cả trong một app.</Text>
            </View>
          ) : <View style={{ height: 24 }} />}

          <View style={[s.sheet, !hero && s.sheetFull]}>
            {back && (
              <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={back} style={s.back}>
                <Ionicons name="chevron-back" size={22} color={COLORS.ink} />
              </Pressable>
            )}

            {step === 'login' && (
              <>
                <Text style={s.h2}>Đăng nhập</Text>
                <Field label="Gmail" value={email} onChange={setEmail} placeholder="ban@gmail.com" keyboard="email-address" />
                <Field label="Mật khẩu" value={password} onChange={setPassword} secure={!showPw} placeholder="••••••"
                  right={<Pressable accessibilityRole="button" accessibilityLabel={showPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onPress={() => setShowPw(!showPw)}><Ionicons name={showPw ? 'eye-off-outline' : 'eye-outline'} size={20} color={COLORS.muted} /></Pressable>} />
                <Pressable accessibilityRole="button" onPress={() => { setPassword(''); setPassword2(''); go('forgot'); }} style={{ alignSelf: 'flex-end' }}><Text style={s.link}>Quên mật khẩu?</Text></Pressable>
                <ErrorText>{err}</ErrorText>
                <Button title="Đăng nhập" onPress={loginEmail} loading={busy} disabled={!email.trim() || !password} />
                <Button title="Đăng nhập bằng mã OTP" variant="ghost" onPress={() => go('otp-login')} />
                <View style={s.switchRow}>
                  <Text style={s.muted}>Chưa có tài khoản?</Text>
                  <Pressable accessibilityRole="button" onPress={() => { setPhone(''); setAgree(false); go('reg-phone'); }}><Text style={s.link}>Đăng ký</Text></Pressable>
                </View>

              </>
            )}

            {step === 'otp-login' && (
              <>
                <Text style={s.h2}>Đăng nhập bằng số điện thoại</Text>
                <PhoneInput value={phone} onChange={setPhone} />
                <ErrorText>{err}</ErrorText>
                <Button title="Gửi mã OTP" onPress={() => otpRequest('/veo/auth/otp/request', 'otp-login-code')} loading={busy} disabled={phone.replace(/\D/g, '').length < 10} />
              </>
            )}

            {(step === 'otp-login-code' || step === 'reg-otp') && (
              <>
                {step === 'reg-otp' && <Text style={s.stepTag}>Bước 2/3</Text>}
                <Text style={s.h2}>Nhập mã 6 số</Text>
                <Text style={s.muted}>Nhập mã xác thực cho {phone}.</Text>
                <TextInput accessibilityLabel="Mã OTP" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad"
                  style={[s.input, s.otp]} placeholder="••••••" maxLength={6} autoFocus />
                <ErrorText>{err}</ErrorText>
                <Button title={step === 'reg-otp' ? 'Xác minh' : 'Đăng nhập'} onPress={step === 'reg-otp' ? regVerify : otpLogin} loading={busy} disabled={code.length !== 6} />
              </>
            )}

            {step === 'reg-phone' && (
              <>
                <Text style={s.stepTag}>Bước 1/3</Text>
                <Text style={s.h2}>Tạo tài khoản TTAP</Text>
                <Text style={s.muted}>Chỉ cần số điện thoại. TTAP gửi mã OTP để xác minh, không cần mật khẩu ở bước này.</Text>
                <PhoneInput value={phone} onChange={setPhone} />
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agree }} onPress={() => setAgree(!agree)} style={s.checkRow}>
                  <Ionicons name={agree ? 'checkbox' : 'square-outline'} size={22} color={agree ? COLORS.green : COLORS.muted} />
                  <Text style={[s.muted, { flex: 1 }]}>Tôi đồng ý Điều khoản sử dụng và Chính sách bảo mật của TTAP</Text>
                </Pressable>
                <ErrorText>{err}</ErrorText>
                <Button title="Gửi mã OTP" onPress={() => otpRequest('/veo/auth/register/otp', 'reg-otp')} loading={busy} disabled={!agree || phone.replace(/\D/g, '').length < 10} />
                <View style={s.switchRow}>
                  <Text style={s.muted}>Đã có tài khoản?</Text>
                  <Pressable accessibilityRole="button" onPress={() => go('login')}><Text style={s.link}>Đăng nhập</Text></Pressable>
                </View>
              </>
            )}

            {step === 'forgot' && (
              <>
                <Text style={s.h2}>Quên mật khẩu</Text>
                <Text style={s.muted}>Nhập số điện thoại của tài khoản. TTAP gửi mã OTP để đặt mật khẩu mới.</Text>
                <PhoneInput value={phone} onChange={setPhone} />
                <ErrorText>{err}</ErrorText>
                <Button title="Gửi mã OTP" onPress={() => otpRequest('/veo/auth/password/otp', 'forgot-reset')} loading={busy} disabled={phone.replace(/\D/g, '').length < 10} />
              </>
            )}

            {step === 'forgot-reset' && (
              <>
                <Text style={s.h2}>Đặt mật khẩu mới</Text>
                <Text style={s.muted}>Nhập mã xác thực cho {phone}.</Text>
                <TextInput accessibilityLabel="Mã OTP" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad"
                  style={[s.input, s.otp]} placeholder="••••••" maxLength={6} />
                <Field label="Mật khẩu mới (ít nhất 6 ký tự)" value={password} onChange={setPassword} secure placeholder="••••••" />
                <Field label="Nhập lại mật khẩu mới" value={password2} onChange={setPassword2} secure placeholder="••••••" />
                <ErrorText>{err}</ErrorText>
                <Button title="Đặt mật khẩu mới và đăng nhập" onPress={resetPw} loading={busy} disabled={code.length !== 6 || password.length < 6 || !password2} />
              </>
            )}

            {step === 'reg-profile' && (
              <>
                <Text style={s.stepTag}>Bước 3/3 · {phone} đã xác minh</Text>
                <Text style={s.h2}>Hoàn tất hồ sơ</Text>
                <Text style={s.muted}>Lần sau đăng nhập bằng Gmail và mật khẩu này.</Text>
                <View style={s.avatar}><Ionicons name="person" size={34} color={COLORS.green} /></View>
                <Field label="Họ và tên" value={name} onChange={setName} placeholder="Nguyễn Thu Hà" />
                <Field label="Gmail" value={email} onChange={setEmail} placeholder="ban@gmail.com" keyboard="email-address" />
                <Field label="Mật khẩu (ít nhất 6 ký tự)" value={password} onChange={setPassword} secure placeholder="••••••" />
                <Field label="Nhập lại mật khẩu" value={password2} onChange={setPassword2} secure placeholder="••••••" />
                <ErrorText>{err}</ErrorText>
                <Button title="Hoàn tất" onPress={regComplete} loading={busy}
                  disabled={name.trim().length < 2 || !okEmail(email) || password.length < 6 || !password2} />
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({ label, value, onChange, placeholder, secure, keyboard, right }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; secure?: boolean; keyboard?: 'email-address'; right?: React.ReactNode;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <View style={s.inputRow}>
        <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder} secureTextEntry={secure}
          keyboardType={keyboard} autoCapitalize={keyboard || secure ? 'none' : 'words'} autoCorrect={false} style={[s.input, { flex: 1, borderWidth: 0 }, Platform.OS === 'web' && ({ outlineWidth: 0 } as object)]} />
        {right}
      </View>
    </View>
  );
}

function PhoneInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <View style={s.phoneRow}>
      <View style={s.prefix}><Text style={{ fontWeight: '700' }}>+84</Text></View>
      <TextInput accessibilityLabel="Số điện thoại" value={value} onChangeText={onChange} keyboardType="phone-pad" style={[s.input, { flex: 1 }]} placeholder="0912 345 678" />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.indigo },
  hero: { padding: 28, paddingTop: 36, gap: 12, flex: 1 },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 44, height: 44, borderRadius: 14, backgroundColor: COLORS.lime, alignItems: 'center', justifyContent: 'center' },
  logoText: { fontWeight: '800', fontSize: 22, color: '#1E1B4B' },
  brand: { color: '#fff', fontSize: 28, fontWeight: '800' },
  h1: { color: '#fff', fontSize: 30, fontWeight: '800', lineHeight: 36, marginTop: 8 },
  sub: { color: '#E0E7FF', fontSize: 15, lineHeight: 22 },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: 40, gap: 14 },
  sheetFull: { flex: 1 },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: COLORS.greenBg, alignItems: 'center', justifyContent: 'center' },
  stepTag: { fontSize: 12, fontWeight: '700', color: COLORS.green, textTransform: 'uppercase', letterSpacing: 0.5 },
  h2: { fontSize: 22, fontWeight: '800', color: COLORS.ink },
  muted: { color: COLORS.muted, fontSize: 14, lineHeight: 20 },
  label: { fontSize: 13, fontWeight: '600', color: COLORS.muted },
  link: { color: COLORS.green, fontWeight: '800', fontSize: 14 },
  switchRow: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  checkRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  phoneRow: { flexDirection: 'row', gap: 8 },
  prefix: { height: 52, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#F3F4F6', justifyContent: 'center' },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: 1, borderColor: '#D1D5DB', paddingRight: 12 },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: '#D1D5DB', paddingHorizontal: 14, fontSize: 16, color: COLORS.ink },
  otp: { fontSize: 24, letterSpacing: 10, textAlign: 'center' },
  avatar: { alignSelf: 'center', width: 76, height: 76, borderRadius: 38, backgroundColor: COLORS.greenSoft, alignItems: 'center', justifyContent: 'center' },
  fine: { fontSize: 12, color: COLORS.muted, textAlign: 'center', lineHeight: 18 }
});
