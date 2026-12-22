import { areaDraft, areaInput } from '../lib/driverAreas';
import { AreaEditor } from '../components/DriverAreas';
import { Ionicons } from '@expo/vector-icons';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { setToken, veo } from '../lib/api';
import { DOCS, DocGrid, pickPhoto, uploadDoc, type DocKind, type DocPhoto } from '../components/DocPicker';
import { C } from '../lib/config';
import { useSession } from '../lib/session';
import { Button, ErrorText } from '../components/ui';

type Step = 'welcome' | 'login' | 'otp-login' | 'otp-login-code' | 'dr1' | 'dr1-otp' | 'dr2' | 'dr3' | 'dr4' | 'forgot' | 'forgot-reset';
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());

/**
 * Figma D0 → DR1–DR4: chào mừng, đăng nhập Gmail + mật khẩu, đăng ký làm tài xế
 * (số điện thoại + OTP → thông tin cá nhân, Gmail, mật khẩu → xe và GPLX → giấy tờ và khu vực).
 * Gửi hồ sơ xong vào màn chờ duyệt (DR5, app/pending.tsx).
 */
export default function Login() {
  const { login } = useSession();
  const [step, setStep] = useState<Step>('welcome');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Đăng nhập
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  // Đăng ký
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [regToken, setRegToken] = useState('');
  const [p, setP] = useState({ name: '', dob: '', idNumber: '', address: '', password2: '' });
  const [v, setV] = useState({ vehicleType: 'bike' as 'bike' | 'car4' | 'car7', vehicleName: '', plate: '', color: '', licenseNo: '', licenseClass: 'A1' });
  const [photos, setPhotos] = useState<Partial<Record<DocKind, DocPhoto>>>({});
  const [progress, setProgress] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => areaDraft());
  const selection = areaInput(draft);
  const [agree, setAgree] = useState(false);

  const go = (s: Step) => { setErr(null); setStep(s); };
  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const loginEmail = () => run(async () => {
    const r = await veo<{ token: string }>('POST', '/veo/auth/login', { email, password, role: 'driver' });
    await login(r.token);
  });
  const sendOtp = (path: string, next: Step) => run(async () => {
    await veo('POST', path, { phone });
    setCode(''); go(next);
  });
  const otpLogin = () => run(async () => {
    const r = await veo<{ token: string }>('POST', '/veo/auth/otp/verify', { phone, code });
    await login(r.token);
  });
  const regVerify = () => run(async () => {
    const r = await veo<{ regToken: string }>('POST', '/veo/auth/register/verify', { phone, code });
    setRegToken(r.regToken); go('dr2');
  });
  const resetPw = () => run(async () => {
    if (password !== p.password2) throw new Error('Hai lần nhập mật khẩu chưa khớp');
    const r = await veo<{ token: string }>('POST', '/veo/auth/password/reset', { phone, code, password, role: 'driver' });
    await login(r.token);
  });
  const pick = async (k: DocKind) => { try { const ph = await pickPhoto(); if (ph) setPhotos((x) => ({ ...x, [k]: ph })); } catch (e: any) { setErr(e.message); } };
  const missingDocs = DOCS.filter((d) => d.required && !photos[d.kind]);
  const submit = () => run(async () => {
    if (!selection.valid) throw new Error(selection.problem || 'Hãy chọn khu vực hay chạy.');
    const r = await veo<{ token: string }>('POST', '/veo/auth/register/complete', {
      phone, regToken, role: 'driver', name: p.name, email, password,
      driver: {
        dob: p.dob || undefined, idNumber: p.idNumber.replace(/\D/g, '') || undefined, address: p.address || undefined,
        vehicleType: v.vehicleType, vehicleName: v.vehicleName, plate: v.plate, color: v.color || undefined,
        licenseNo: v.licenseNo || undefined, licenseClass: v.licenseClass || undefined, areas: selection.values
      }
    });
    // Tải ảnh giấy tờ (mã hóa trên máy chủ) rồi mới vào app
    setToken(r.token);
    const list = DOCS.filter((d) => photos[d.kind]);
    for (let i = 0; i < list.length; i++) {
      setProgress(`Đang gửi ảnh ${i + 1}/${list.length}: ${list[i].label}`);
      await uploadDoc(list[i].kind, photos[list[i].kind]!);
    }
    setProgress(null);
    await login(r.token);
  });

  const BACK: Partial<Record<Step, Step>> = { login: 'welcome', 'otp-login': 'login', 'otp-login-code': 'otp-login', dr1: 'welcome', 'dr1-otp': 'dr1', dr3: 'dr2', dr4: 'dr3', forgot: 'login', 'forgot-reset': 'forgot' };
  const back = BACK[step];
  const reg = ['dr2', 'dr3', 'dr4'].includes(step);
  const regStep = step === 'dr2' ? 1 : step === 'dr3' ? 2 : 3;

  if (step === 'welcome') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.white }}>
        <View style={st.welcome}>
          <View style={st.logoBig}><Text style={{ fontWeight: '800', fontSize: 30, color: C.white }}>T</Text></View>
          <Text style={st.wTitle} accessibilityRole="header">TTAP Driver</Text>
          <Text style={st.wSub}>Chạy xe cùng TTAP, thu nhập linh hoạt.</Text>
          {['Tự chọn giờ lên ca, không ràng buộc', 'Nhận tiền chuyến về ví mỗi ngày', 'Thưởng thêm theo kg khi nhận pin ReLoop'].map((t) => (
            <View key={t} style={st.bullet}><Ionicons name="checkmark-circle" size={20} color={C.green} /><Text style={{ color: C.ink, fontSize: 15 }}>{t}</Text></View>
          ))}
        </View>
        <View style={{ padding: 24, gap: 10 }}>
          <Button title="Đăng nhập" onPress={() => go('login')} />
          <Button title="Đăng ký làm tài xế" variant="outline" onPress={() => { setPhone(''); go('dr1'); }} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.white }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={st.top}>
          {back ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => go(back)} style={st.back}><Ionicons name="chevron-back" size={22} color={C.ink} /></Pressable>
          ) : <View style={{ width: 40 }} />}
          <View style={{ flex: 1 }}>
            {reg && <Text style={st.stepTag}>Bước {regStep}/3</Text>}
            <Text style={st.topTitle}>{({
              login: 'Đăng nhập', 'otp-login': 'Đăng nhập bằng mã OTP', 'otp-login-code': 'Nhập mã OTP', dr1: 'Đăng ký làm tài xế', 'dr1-otp': 'Đăng ký làm tài xế',
              dr2: 'Thông tin cá nhân', dr3: 'Xe và giấy phép lái xe', dr4: 'Giấy tờ và khu vực', forgot: 'Quên mật khẩu', 'forgot-reset': 'Đặt mật khẩu mới'
            } as Record<string, string>)[step]}</Text>
          </View>
        </View>
        {reg && <View style={st.progress}>{[1, 2, 3].map((i) => <View key={i} style={[st.bar, i <= regStep && { backgroundColor: C.green }]} />)}</View>}

        <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
          {step === 'login' && (
            <>
              <F label="Gmail" value={email} onChange={setEmail} placeholder="taixe@gmail.com" email />
              <F label="Mật khẩu" value={password} onChange={setPassword} secure={!showPw} placeholder="••••••"
                right={<Pressable accessibilityRole="button" accessibilityLabel={showPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onPress={() => setShowPw(!showPw)}><Ionicons name={showPw ? 'eye-off-outline' : 'eye-outline'} size={20} color={C.muted} /></Pressable>} />
              <Pressable accessibilityRole="button" onPress={() => { setPassword(''); setP({ ...p, password2: '' }); go('forgot'); }} style={{ alignSelf: 'flex-end' }}><Text style={st.link}>Quên mật khẩu?</Text></Pressable>
              <ErrorText>{err}</ErrorText>
              <Button title="Đăng nhập" onPress={loginEmail} loading={busy} disabled={!email.trim() || !password} />
              <Button title="Đăng nhập bằng mã OTP" variant="ghost" onPress={() => go('otp-login')} />

            </>
          )}

          {(step === 'otp-login' || step === 'dr1' || step === 'forgot') && (
            <>
              <Text style={st.muted}>{step === 'dr1' ? 'Mỗi số điện thoại chỉ đăng ký được một tài khoản tài xế.' : step === 'forgot' ? 'Nhập số điện thoại của tài khoản. TTAP gửi mã OTP để đặt mật khẩu mới.' : 'Nhập số điện thoại của tài khoản tài xế.'}</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={st.prefix}><Text style={{ fontWeight: '700' }}>+84</Text></View>
                <TextInput accessibilityLabel="Số điện thoại" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0977 888 999" style={[st.input, { flex: 1 }]} />
              </View>
              <ErrorText>{err}</ErrorText>
              <Button title="Gửi mã OTP" loading={busy} disabled={phone.replace(/\D/g, '').length < 10}
                onPress={() => (step === 'dr1' ? sendOtp('/veo/auth/register/otp', 'dr1-otp') : step === 'forgot' ? sendOtp('/veo/auth/password/otp', 'forgot-reset') : sendOtp('/veo/auth/otp/request', 'otp-login-code'))} />
              {step === 'dr1' && (
                <View style={st.switchRow}><Text style={st.muted}>Đã có tài khoản?</Text><Pressable accessibilityRole="button" onPress={() => go('login')}><Text style={st.link}>Đăng nhập</Text></Pressable></View>
              )}
            </>
          )}

          {(step === 'otp-login-code' || step === 'dr1-otp') && (
            <>
              <Text style={st.muted}>Nhập mã xác thực cho {phone}.</Text>
              <TextInput accessibilityLabel="Mã OTP" value={code} onChangeText={(x) => setCode(x.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad"
                style={[st.input, { fontSize: 24, letterSpacing: 10, textAlign: 'center' }]} maxLength={6} autoFocus placeholder="••••••" />
              <ErrorText>{err}</ErrorText>
              <Button title={step === 'dr1-otp' ? 'Tiếp tục' : 'Đăng nhập'} onPress={step === 'dr1-otp' ? regVerify : otpLogin} loading={busy} disabled={code.length !== 6} />
            </>
          )}

          {step === 'forgot-reset' && (
            <>
              <Text style={st.muted}>Nhập mã xác thực cho {phone}.</Text>
              <TextInput accessibilityLabel="Mã OTP" value={code} onChangeText={(x) => setCode(x.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad"
                style={[st.input, { fontSize: 24, letterSpacing: 10, textAlign: 'center' }]} maxLength={6} placeholder="••••••" />
              <F label="Mật khẩu mới (ít nhất 6 ký tự)" value={password} onChange={setPassword} secure placeholder="••••••" />
              <F label="Nhập lại mật khẩu mới" value={p.password2} onChange={(x) => setP({ ...p, password2: x })} secure placeholder="••••••" />
              <ErrorText>{err}</ErrorText>
              <Button title="Đặt mật khẩu mới và đăng nhập" onPress={resetPw} loading={busy} disabled={code.length !== 6 || password.length < 6 || !p.password2} />
            </>
          )}

          {step === 'dr2' && (
            <>
              <F label="Họ và tên (theo CCCD)" value={p.name} onChange={(x) => setP({ ...p, name: x })} placeholder="Phạm Văn Toàn" words />
              <F label="Ngày sinh" value={p.dob} onChange={(x) => setP({ ...p, dob: x })} placeholder="12/05/1995" />
              <F label="Số CCCD" value={p.idNumber} onChange={(x) => setP({ ...p, idNumber: x })} placeholder="079 095 012 345" numeric />
              <F label="Địa chỉ thường trú" value={p.address} onChange={(x) => setP({ ...p, address: x })} placeholder="25 Nguyễn Trãi, Quận 5, TP.HCM" />
              <F label="Gmail (dùng để đăng nhập)" value={email} onChange={setEmail} placeholder="taixe@gmail.com" email />
              <F label="Mật khẩu (ít nhất 6 ký tự)" value={password} onChange={setPassword} secure placeholder="••••••" />
              <F label="Nhập lại mật khẩu" value={p.password2} onChange={(x) => setP({ ...p, password2: x })} secure placeholder="••••••" />
              {p.password2.length > 0 && p.password2 !== password && <ErrorText>Hai lần nhập mật khẩu chưa khớp</ErrorText>}
              <Button title="Tiếp tục" onPress={() => go('dr3')}
                disabled={p.name.trim().length < 2 || !okEmail(email) || password.length < 6 || p.password2 !== password} />
            </>
          )}

          {step === 'dr3' && (
            <>
              <Text style={st.label}>Loại xe</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {([['bike', 'Xe máy', 'bicycle'], ['car4', 'Ô tô 4 chỗ', 'car-outline'], ['car7', 'Ô tô 7 chỗ', 'car-sport-outline']] as const).map(([k, t, icon]) => (
                  <Pressable key={k} accessibilityRole="radio" accessibilityState={{ selected: v.vehicleType === k }} onPress={() => setV({ ...v, vehicleType: k, licenseClass: k === 'bike' ? 'A1' : 'B' })}
                    style={[st.choice, v.vehicleType === k && st.choiceOn]}>
                    <Ionicons name={icon} size={22} color={v.vehicleType === k ? C.green : C.muted} /><Text style={{ fontWeight: '700', color: C.ink }}>{t}</Text>
                  </Pressable>
                ))}
              </View>
              <F label="Hãng và đời xe" value={v.vehicleName} onChange={(x) => setV({ ...v, vehicleName: x })} placeholder="Honda Air Blade 125" words />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><F label="Biển số" value={v.plate} onChange={(x) => setV({ ...v, plate: x })} placeholder="59-H1 456.78" caps /></View>
                <View style={{ flex: 1 }}><F label="Màu xe" value={v.color} onChange={(x) => setV({ ...v, color: x })} placeholder="Đen" words /></View>
              </View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 2 }}><F label="Số GPLX" value={v.licenseNo} onChange={(x) => setV({ ...v, licenseNo: x })} placeholder="790 123 456 789" numeric /></View>
                <View style={{ flex: 1 }}><F label="Hạng" value={v.licenseClass} onChange={(x) => setV({ ...v, licenseClass: x })} placeholder="A1" caps /></View>
              </View>
              <Button title="Tiếp tục" onPress={() => go('dr4')} disabled={v.vehicleName.trim().length < 2 || v.plate.trim().length < 5} />
            </>
          )}

          {step === 'dr4' && (
            <>
              <Text style={st.label}>Chụp ảnh giấy tờ (rõ chữ, không lóa) · * bắt buộc</Text>
              <DocGrid photos={photos} onPick={pick} />
              <Text style={st.fine}>Ảnh được mã hóa khi lưu, chỉ nhân viên duyệt hồ sơ của TTAP xem được.</Text>
              <Text style={st.label}>Khu vực hay chạy</Text>
              <AreaEditor draft={draft} onChange={setDraft} busy={busy} />
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agree }} onPress={() => setAgree(!agree)} style={{ flexDirection: 'row', gap: 10 }}>
                <Ionicons name={agree ? 'checkbox' : 'square-outline'} size={22} color={agree ? C.green : C.muted} />
                <Text style={[st.muted, { flex: 1 }]}>Tôi cam kết thông tin là đúng và đồng ý điều khoản đối tác tài xế TTAP</Text>
              </Pressable>
              {missingDocs.length > 0 && <Text style={st.fine}>Còn thiếu ảnh: {missingDocs.map((d) => d.label).join(', ')}</Text>}
              {progress && <Text style={st.fine}>{progress}</Text>}
              <ErrorText>{err}</ErrorText>
              <Button title="Nộp hồ sơ" onPress={submit} loading={busy} disabled={!agree || !selection.valid || missingDocs.length > 0} />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function F({ label, value, onChange, placeholder, secure, email, numeric, words, caps, right }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; secure?: boolean; email?: boolean; numeric?: boolean; words?: boolean; caps?: boolean; right?: ReactNode;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={st.label}>{label}</Text>
      <View style={st.inputRow}>
        <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={C.subtle} secureTextEntry={secure}
          keyboardType={email ? 'email-address' : numeric ? 'number-pad' : 'default'} autoCorrect={false}
          autoCapitalize={email || secure ? 'none' : caps ? 'characters' : words ? 'words' : 'sentences'} style={[st.input, { flex: 1, borderWidth: 0 }, Platform.OS === 'web' && ({ outlineWidth: 0 } as object)]} />
        {right}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  welcome: { flex: 1, padding: 28, paddingTop: 48, gap: 14 },
  logoBig: { width: 64, height: 64, borderRadius: 18, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  wTitle: { fontSize: 30, fontWeight: '800', color: C.ink },
  wSub: { fontSize: 16, color: C.muted, marginBottom: 6 },
  bullet: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.greenBg, alignItems: 'center', justifyContent: 'center' },
  topTitle: { fontSize: 20, fontWeight: '800', color: C.ink },
  stepTag: { fontSize: 12, color: C.muted },
  progress: { flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 4 },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: C.line },
  body: { padding: 20, gap: 14, paddingBottom: 40 },
  label: { fontSize: 13, fontWeight: '600', color: C.muted },
  muted: { color: C.muted, fontSize: 14, lineHeight: 20 },
  link: { color: C.green, fontWeight: '800' },
  switchRow: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  prefix: { height: 52, paddingHorizontal: 14, borderRadius: 14, backgroundColor: C.greenBg, justifyContent: 'center' },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: 1.5, borderColor: C.line, paddingRight: 12, backgroundColor: C.white },
  input: { height: 50, borderRadius: 14, borderWidth: 1.5, borderColor: C.line, paddingHorizontal: 14, fontSize: 16, color: C.ink },
  choice: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 14, borderRadius: 14, borderWidth: 1.5, borderColor: C.line },
  choiceOn: { borderColor: C.green, backgroundColor: C.greenSoft },
  docGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  doc: { width: '47%', alignItems: 'center', gap: 6, paddingVertical: 16, borderRadius: 14, borderWidth: 1.5, borderColor: C.line, borderStyle: 'dashed' },
  fine: { fontSize: 12, color: C.muted, lineHeight: 18 }
});
