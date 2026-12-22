import { useEffect, useState } from 'react';
import { api, setOnExpired, token } from './api';
import { Err, Field, Kpi, Page, Spinner, useLoad } from './ui';
import { Drivers } from './pages/Drivers';

type Me = { name: string; email: string };
export type Overview = { pendingSignups: number; activeDrivers: number; onlineDrivers: number; rejectedSignups: number; docUpdates: number; tripsToday: number; searchingTrips: number };

function useHash() {
  const [h, setH] = useState(location.hash.slice(1) || '/');
  useEffect(() => { const on = () => setH(location.hash.slice(1) || '/'); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, []);
  return h;
}

/** Web quản trị TTAP: nhân viên vận hành TTAP duyệt hồ sơ tài xế đăng ký trên app TTAP Driver. */
export function App() {
  const [state, setState] = useState<'checking' | 'out' | 'in'>(token.get() ? 'checking' : 'out');
  const [me, setMe] = useState<Me | null>(null);
  const [expired, setExpired] = useState(false);
  const hash = useHash();
  useEffect(() => { setOnExpired(() => { setMe(null); setExpired(true); setState('out'); }); }, []);
  useEffect(() => {
    if (state !== 'checking') return;
    api<Me>('GET', '/me').then((m) => { setMe(m); setState('in'); }).catch(() => { token.set(null); setState('out'); });
  }, [state]);

  if (state === 'checking') return <div className="spinner" />;
  if (state === 'out' || !me) return <Login expired={expired} onIn={(t, m) => { token.set(t); setMe(m); setExpired(false); setState('in'); location.hash = '/'; }} />;
  return <Shell me={me} hash={hash} onLogout={() => { token.set(null); setMe(null); setState('out'); }} />;
}

function Login({ expired, onIn }: { expired: boolean; onIn: (token: string, me: Me) => void }) {
  const [email, setEmail] = useState('admin@veo.local');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(expired ? 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.' : null);
  async function submit() {
    setBusy(true); setErr(null);
    try { const r = await api<{ token: string; staff: Me }>('POST', '/login', { email, password }); onIn(r.token, r.staff); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="brand" style={{ padding: 0 }}><span className="logo veo">T</span>TTAP</div>
        <div>
          <h1>Quản trị vận hành TTAP</h1>
          <p style={{ color: '#cfe0d7', maxWidth: 420, lineHeight: 1.6 }}>Duyệt hồ sơ tài xế đăng ký trên app TTAP Driver: kiểm tra CCCD, giấy phép lái xe, cà-vẹt, ảnh chân dung rồi cho lên ca.
            Việc duyệt tài xế tham gia thu gom pin do ReLoop làm riêng.</p>
        </div>
        <span className="xs" style={{ color: '#9aa8a1' }}>Phiên đăng nhập hết hạn sau 8 giờ · đóng tab là đăng xuất · sai 5 lần khóa 15 phút</span>
      </div>
      <div className="auth-form">
        <form className="auth-card" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <h2>Đăng nhập quản trị TTAP</h2>
          <Field label="Email"><input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Mật khẩu"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Err e={err} />
          <button className="btn block" type="submit" disabled={busy || !email || !password}>{busy ? 'Đang kiểm tra…' : 'Đăng nhập'}</button>

        </form>
      </div>
    </div>
  );
}

const NAV = [
  { path: '/', label: 'Tổng quan', icon: '◧' },
  { path: '/drivers', label: 'Hồ sơ tài xế', icon: '🪪', count: 'pendingSignups' as const },
  { path: '/updates', label: 'Giấy tờ cập nhật', icon: '↻', count: 'docUpdates' as const }
];

function Shell({ me, hash, onLogout }: { me: Me; hash: string; onLogout: () => void }) {
  const ov = useLoad(() => api<Overview>('GET', '/overview'), [hash], 15_000);
  return (
    <div className="shell">
      <nav className="side" aria-label="Điều hướng quản trị TTAP">
        <div className="brand"><span className="logo veo">T</span>TTAP Quản trị</div>
        {NAV.map((n) => (
          <a key={n.path} href={`#${n.path}`} className={hash === n.path ? 'on' : ''}>
            <span aria-hidden="true">{n.icon}</span>{n.label}
            {n.count && !!ov.data?.[n.count] && <span className="count">{ov.data[n.count]}</span>}
          </a>
        ))}
        <div className="foot">
          <span><b style={{ color: '#fff' }}>{me.name}</b><br />{me.email}</span>
          <button className="btn outline sm" onClick={onLogout}>Đăng xuất</button>
        </div>
      </nav>
      <main className="main">
        {hash === '/' && <Home ov={ov.data} err={ov.err} />}
        {hash === '/drivers' && <Drivers onChange={ov.reload} />}
        {hash === '/updates' && <Drivers onChange={ov.reload} initial="updated" />}
      </main>
    </div>
  );
}

function Home({ ov, err }: { ov: Overview | null; err: string | null }) {
  return (
    <Page title="Tổng quan" sub="Tình hình tài xế và chuyến xe hôm nay">
      {!ov ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <div className="kpis">
            <a href="#/drivers" style={{ textDecoration: 'none', color: 'inherit' }}><Kpi label="Hồ sơ chờ duyệt" value={ov.pendingSignups} tone={ov.pendingSignups ? 'warn' : undefined} sub="Bấm để duyệt" /></a>
            <a href="#/updates" style={{ textDecoration: 'none', color: 'inherit' }}><Kpi label="Giấy tờ tài xế mới cập nhật" value={ov.docUpdates} tone={ov.docUpdates ? 'warn' : undefined} sub="Ảnh đại diện, GPLX… đổi sau khi duyệt" /></a>
            <Kpi label="Tài xế đang hoạt động" value={ov.activeDrivers} sub={`${ov.onlineDrivers} đang trực tuyến`} />
            <Kpi label="Hồ sơ bị từ chối" value={ov.rejectedSignups} sub="Chờ tài xế bổ sung" />
            <Kpi label="Chuyến hôm nay" value={ov.tripsToday} sub={`${ov.searchingTrips} đang tìm tài xế`} />
          </div>
          <div className="note-ok">Duyệt hồ sơ ở đây là cho tài xế được <b>lên ca TTAP</b>. Tài xế muốn nhận pin cũ thì đăng ký chương trình ReLoop trong app,
            làm bài kiểm tra an toàn; quản trị ReLoop duyệt riêng.</div>
        </>
      )}
    </Page>
  );
}
