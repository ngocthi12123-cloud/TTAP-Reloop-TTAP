import { useEffect, useState } from 'react';
import { api, setOnExpired, token } from './api';
import { useLoad } from './ui';
import { Auth, LoggedOut } from './pages/Auth';
import { Dashboard } from './pages/Dashboard';
import { Drivers } from './pages/Drivers';
import { Tags } from './pages/Tags';
import { Submissions, Trace } from './pages/Submissions';
import { Bins } from './pages/Bins';
import { Config } from './pages/Config';
import { Vouchers } from './pages/Vouchers';
import { Fraud } from './pages/Fraud';
import { Complaints } from './pages/Complaints';
import { Payouts } from './pages/Payouts';
import { Audit, Privacy } from './pages/Audit';
import { Collector } from './pages/Collector';

export type Me = { adminId: string; name: string; email: string; role: string; collectorId?: string | null };

function useHash() {
  const [h, setH] = useState(location.hash.slice(1) || '/');
  useEffect(() => { const on = () => setH(location.hash.slice(1) || '/'); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, []);
  return h;
}
export const go = (path: string) => { location.hash = path; };

const NAV = [
  { path: '/', label: 'Tổng quan', icon: '◧' },
  { path: '/drivers', label: 'Tài xế ReLoop & lô tem', icon: '🛵', count: 'driversTodo' },
  { path: '/tags', label: 'Tem QR', icon: '⌗' },
  { path: '/submissions', label: 'Lượt gửi & sự cố', icon: '🔋', count: 'openIncidents' },
  { path: '/bins', label: 'Thùng thu gom', icon: '🗑' },
  { path: '/vouchers', label: 'Voucher', icon: '🎁' },
  { path: '/fraud', label: 'Gian lận', icon: '⚠', count: 'openAlerts' },
  { path: '/complaints', label: 'Khiếu nại', icon: '💬', count: 'openComplaints' },
  { path: '/payouts', label: 'Chi thưởng', icon: '₫' },
  { path: '/config', label: 'Cấu hình', icon: '⚙' },
  { path: '/audit', label: 'Nhật ký & sẵn sàng', icon: '☰' },
  { path: '/privacy', label: 'Yêu cầu dữ liệu', icon: '🔒' }
] as const;

export function App() {
  const [state, setState] = useState<'checking' | 'out' | 'expired' | 'in'>(token.get() ? 'checking' : 'out');
  const [me, setMe] = useState<Me | null>(null);
  const hash = useHash();

  useEffect(() => { setOnExpired(() => { setMe(null); setState('expired'); }); }, []);
  useEffect(() => {
    if (state !== 'checking') return;
    api<Me>('GET', '/me').then((m) => { setMe(m); setState('in'); }).catch(() => { token.set(null); setState('out'); });
  }, [state]);

  async function logout() {
    await api('POST', '/logout').catch(() => {});
    token.set(null); setMe(null); setState('expired');
    sessionStorage.setItem('reloop.admin.bye', '1');
  }

  if (state === 'checking') return <div className="spinner" />;
  if (state === 'expired') return <LoggedOut voluntary={sessionStorage.getItem('reloop.admin.bye') === '1'} onLogin={() => { sessionStorage.removeItem('reloop.admin.bye'); setState('out'); }} />;
  if (state === 'out' || !me) return <Auth onIn={(t, m) => { token.set(t); setMe(m); setState('in'); go('/'); }} />;
  if (me.role === 'collector') return <CollectorShell me={me} onLogout={logout} />;
  return <Shell me={me} hash={hash} onLogout={logout} />;
}

function Shell({ me, hash, onLogout }: { me: Me; hash: string; onLogout: () => void }) {
  const counts = useLoad(() => api<{ kpi: Record<string, number> }>('GET', '/dashboard?days=30').then((d) => d.kpi), [], 30_000);
  const [path, arg] = (() => { const m = hash.match(/^\/trace\/(.+)$/); return m ? ['/trace', decodeURIComponent(m[1])] : [hash, '']; })();
  return (
    <div className="shell">
      <nav className="side" aria-label="Điều hướng quản trị">
        <div className="brand"><span className="logo">R</span>ReLoop Quản trị</div>
        {NAV.map((n) => (
          <a key={n.path} href={`#${n.path}`} className={path === n.path || (n.path === '/submissions' && path === '/trace') ? 'on' : ''}>
            <span aria-hidden="true">{n.icon}</span>{n.label}
            {'count' in n && !!counts.data?.[n.count] && <span className="count">{counts.data[n.count]}</span>}
          </a>
        ))}
        <div className="foot">
          <span><b style={{ color: '#fff' }}>{me.name}</b><br />{me.email}</span>
          <button className="btn outline sm" onClick={onLogout}>Đăng xuất</button>
        </div>
      </nav>
      <main className="main">
        {path === '/' && <Dashboard />}
        {path === '/drivers' && <Drivers />}
        {path === '/tags' && <Tags />}
        {path === '/submissions' && <Submissions />}
        {path === '/trace' && <Trace code={arg} />}
        {path === '/bins' && <Bins />}
        {path === '/config' && <Config />}
        {path === '/vouchers' && <Vouchers />}
        {path === '/fraud' && <Fraud />}
        {path === '/complaints' && <Complaints />}
        {path === '/payouts' && <Payouts />}
        {path === '/audit' && <Audit />}
        {path === '/privacy' && <Privacy />}
      </main>
    </div>
  );
}

/** Đơn vị thu gom chỉ có một trang: Lệnh thu gom (không thấy dữ liệu tài xế, khách hay voucher). */
function CollectorShell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <div className="collector-shell">
      <header className="collector-top">
        <div className="brand"><span className="logo">R</span>ReLoop · Đơn vị thu gom</div>
        <span className="xs">{me.name}</span>
        <button className="btn outline sm" onClick={onLogout}>Đăng xuất</button>
      </header>
      <main className="main"><Collector /></main>
    </div>
  );
}
