import { useState } from 'react';
import { api } from '../api';
import { Err, Field } from '../ui';
import type { Me } from '../App';

/** Figma A0a đăng nhập → A0b mã OTP (2 lớp, FR-51) → A0c quên mật khẩu. */
export function Auth({ onIn }: { onIn: (token: string, me: Me) => void }) {
  const [step, setStep] = useState<'login' | 'otp' | 'forgot' | 'reset'>('login');
  const [email, setEmail] = useState('admin@reloop.local');
  const [password, setPassword] = useState('');
  const [ch, setCh] = useState<{ challengeId: string; sentTo: string; devCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) { setBusy(true); setErr(null); try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }

  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="brand" style={{ padding: 0 }}><span className="logo">R</span>ReLoop Battery</div>
        <div>
          <h1>Quản trị thu gom pin qua chuyến xe TTAP</h1>
          <p style={{ color: '#cfe0d7', maxWidth: 420, lineHeight: 1.6 }}>Duyệt tài xế, cấp tem, theo dõi thùng, đối soát cân, chi thưởng và xử lý khiếu nại. Mọi thao tác được ghi nhật ký.</p>
        </div>
        <span className="xs" style={{ color: '#9aa8a1' }}>Phiên đăng nhập hết hạn sau 8 giờ · đóng tab là đăng xuất</span>
      </div>
      <div className="auth-form">
        <form className="auth-card" onSubmit={(e) => e.preventDefault()}>
          {step === 'login' && (
            <>
              <h2>Đăng nhập</h2>
              <Field label="Email"><input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Field label="Mật khẩu"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
              <Err e={err} />
              <button className="btn block" disabled={busy || !email || !password} onClick={() => run(async () => {
                const challenge = await api<NonNullable<typeof ch>>('POST', '/login', { email, password });
                setCh(challenge); setCode(challenge.devCode ?? ''); setStep('otp');
              })}>{busy ? 'Đang kiểm tra…' : 'Tiếp tục'}</button>
              <button type="button" className="btn ghost" onClick={() => { setErr(null); setMsg(null); setStep('forgot'); }}>Quên mật khẩu?</button>

            </>
          )}
          {step === 'otp' && ch && (
            <>
              <h2>Nhập mã xác thực</h2>
              <p className="muted">Mã xác thực cho {ch.sentTo} có hiệu lực trong 5 phút.</p>
              <input className="input otp" inputMode="numeric" autoFocus aria-label="Mã OTP" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
              <Err e={err} />
              <button className="btn block" disabled={busy || code.length !== 6} onClick={() => run(async () => {
                const r = await api<{ token: string; name: string; role: string; email: string }>('POST', '/login/verify', { challengeId: ch.challengeId, code });
                onIn(r.token, { adminId: '', name: r.name, role: r.role, email: r.email });
              })}>Xác nhận</button>
              <button type="button" className="btn ghost" onClick={() => setStep('login')}>Quay lại</button>
            </>
          )}
          {step === 'forgot' && (
            <>
              <h2>Quên mật khẩu</h2>
              <Field label="Email quản trị"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Err e={err} />{msg && <p className="note-ok">{msg}</p>}
              <button className="btn block" disabled={busy || !email} onClick={() => run(async () => {
                const r = await api<{ message: string; devToken?: string }>('POST', '/password/forgot', { email });
                setMsg(r.message); if (r.devToken) { setResetToken(r.devToken); setStep('reset'); }
              })}>Gửi liên kết đặt lại</button>
              <button type="button" className="btn ghost" onClick={() => setStep('login')}>Quay lại đăng nhập</button>
            </>
          )}
          {step === 'reset' && (
            <>
              <h2>Đặt mật khẩu mới</h2>
              {msg && <p className="note-ok">{msg}</p>}
              <Field label="Mã đặt lại"><input className="input mono" value={resetToken} onChange={(e) => setResetToken(e.target.value)} /></Field>
              <Field label="Mật khẩu mới" hint="Ít nhất 10 ký tự"><input className="input" type="password" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} /></Field>
              <Err e={err} />
              <button className="btn block" disabled={busy || newPw.length < 10} onClick={() => run(async () => {
                const r = await api<{ message: string }>('POST', '/password/reset', { token: resetToken, newPassword: newPw });
                setMsg(r.message); setPassword(''); setStep('login');
              })}>Đổi mật khẩu</button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

/** Figma A0d – đã đăng xuất / phiên hết hạn (NFR-19). */
export function LoggedOut({ voluntary, onLogin }: { voluntary: boolean; onLogin: () => void }) {
  return (
    <div className="auth-form" style={{ minHeight: '100vh' }}>
      <div className="auth-card card" style={{ alignItems: 'center', textAlign: 'center', padding: 28 }}>
        <span className="logo" style={{ width: 56, height: 56, fontSize: 22, borderRadius: 16 }}>R</span>
        <h2>{voluntary ? 'Bạn đã đăng xuất' : 'Phiên đăng nhập đã hết hạn'}</h2>
        <p className="muted">{voluntary ? 'Phiên làm việc đã kết thúc an toàn. Token cũ không dùng lại được.' : 'Phiên đã hết hạn hoặc bị thu hồi (đổi mật khẩu, đăng xuất ở nơi khác). Hãy đăng nhập lại.'}</p>
        <button className="btn block" onClick={onLogin}>Đăng nhập lại</button>
      </div>
    </div>
  );
}
