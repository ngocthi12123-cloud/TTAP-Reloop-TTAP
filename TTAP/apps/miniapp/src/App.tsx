import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HostContext } from '@veo/miniapp-sdk';
import { api, ApiError, setToken, type Me } from './lib/api';
import { MOCK_PLACES, mockPlace, sdk, setMockPlace } from './lib/sdk';
import { AppCtx, ToastHost, type Nav, type Route } from './ui';
// Khách hàng
import { Consent } from './screens/Consent';
import { Declare } from './screens/Declare';
import { SubmissionDetail } from './screens/SubmissionDetail';
import { Home } from './screens/Home';
import { Notice } from './screens/Notice';
import { SelfDrop } from './screens/SelfDrop';
import { Guide, Faq, Privacy } from './screens/Info';
import { Points, Vouchers } from './screens/Rewards';
import { ComplaintForm, Complaints, DocumentView } from './screens/Support';
// Tài xế
import { DriverHome, DriverSettings, Enroll, Safety } from './screens/driver/DriverHome';
import { Check, Report } from './screens/driver/Check';
import { ScanBag, Tags } from './screens/driver/Scan';
import { Incident } from './screens/driver/Incident';
import { Deposit } from './screens/driver/Deposit';
import { Bags } from './screens/driver/Bags';
import { Documents, Earnings } from './screens/driver/Earnings';

export type { Nav, Route } from './ui';

export function App() {
  const [host, setHost] = useState<HostContext | null>(null);
  const [stack, setStack] = useState<Route[]>([]);
  const [error, setError] = useState<string | null>(null);

  const boot = useCallback(async () => {
    setError(null);
    try {
      const c = await sdk.getContext();
      setHost(c);
      // FR-01: đổi link token của TTAP lấy phiên ReLoop, không tạo tài khoản mới
      const { linkToken } = await sdk.login();
      const auth = await api<{ token: string; role: 'customer' | 'driver' }>('POST', '/reloop/v1/auth/link', { linkToken });
      setToken(auth.token);
      if (auth.role === 'driver') {
        // TTAP Driver mở miniapp từ biểu tượng ReLoop ở màn đón khách → vào thẳng màn kiểm tra khai báo (Figma R1)
        if (c.start === 'check' && c.submissionId) setStack([{ name: 'd-home' }, { name: 'd-check', submissionId: c.submissionId }]);
        else if (c.start === 'deposit') setStack([{ name: 'd-home' }, { name: 'd-deposit', nearby: true }]);
        else if (c.start === 'bags') setStack([{ name: 'd-home' }, { name: 'd-bags' }]);
        else if (c.start === 'incident') setStack([{ name: 'd-home' }, { name: 'd-incident', submissionId: c.submissionId }]);
        else setStack([{ name: 'd-home' }]);
        return;
      }
      const me = await api<Me>('GET', '/reloop/v1/me');
      // App khách mở từ thông báo "Tài xế không nhận pin chuyến này" → vào thẳng màn Thông báo
      const start: Route[] = c.entry === 'booking'
        ? [{ name: 'declare', submissionId: me.openSubmissionId ?? undefined }]
        : c.entry === 'notice' ? [{ name: 'home' }, { name: 'notice', submissionId: c.submissionId }] : [{ name: 'home' }];
      setStack(me.termsAccepted ? start : [...start, { name: 'consent' }]);
    } catch (e: any) {
      setError(e instanceof ApiError || e?.message ? e.message : 'Không mở được ReLoop');
    }
  }, []);

  const started = useRef(false);
  useEffect(() => { if (started.current) return; started.current = true; boot(); }, [boot]);

  const nav: Nav = useMemo(() => ({
    go: (r) => setStack((s) => [...s, r]),
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
    replace: (r) => setStack((s) => [...s.slice(0, -1), r]),
    reset: (r) => setStack([r]),
    depth: stack.length
  }), [stack.length]);

  const route = stack[stack.length - 1];
  const key = stack.length + ':' + JSON.stringify(route);

  return (
    <div className="app">
      {!sdk.inHost && new URLSearchParams(location.search).get('tools') === '1' && <DevHostBar role={host?.role} />}
      {error && (
        <div className="center-box">
          <p className="error-text">{error}</p>
          <button className="btn btn-green" onClick={boot}>Thử lại</button>
        </div>
      )}
      {!error && !route && <div className="center-box"><div className="spinner" aria-label="Đang tải" /></div>}
      {host && route && (
        <AppCtx.Provider value={{ host, nav }}>
          <View key={key} route={route} host={host} nav={nav} />
        </AppCtx.Provider>
      )}
      <ToastHost />
    </div>
  );
}

function View({ route, host, nav }: { route: Route; host: HostContext; nav: Nav }) {
  switch (route.name) {
    case 'consent':
      return <Consent onAccepted={() => nav.back()} onDecline={() => (host.entry === 'booking' ? sdk.finish({ type: 'none' }) : sdk.close())} />;
    case 'declare':
      return (
        <Declare
          ctx={host}
          submissionId={route.submissionId}
          nav={nav}
          onSaved={(s) => {
            if (host.entry === 'booking') {
              sdk.finish({ type: 'battery_declared', submissionId: s.id, code: s.code, totalCount: s.totalCount, estimatedGrams: s.estimatedGrams, estimatedPoints: s.estimatedPoints });
            } else {
              nav.replace({ name: 'submission', id: s.id });
            }
          }}
          onRemoved={() => (host.entry === 'booking' ? sdk.finish({ type: 'battery_removed' }) : nav.back())}
        />
      );
    case 'submission': return <SubmissionDetail id={route.id} />;
    case 'home': return <Home />;
    case 'notice': return <Notice submissionId={route.submissionId} />;
    case 'self-drop': return <SelfDrop submissionId={route.submissionId} code={route.code} />;
    case 'guide': return <Guide />;
    case 'faq': return <Faq />;
    case 'privacy': return <Privacy />;
    case 'points': return <Points />;
    case 'vouchers': return <Vouchers />;
    case 'complaint': return <ComplaintForm submissionId={route.submissionId} />;
    case 'complaints': return <Complaints />;
    case 'document': return <DocumentView submissionId={route.submissionId} code={route.code} />;
    case 'd-home': return <DriverHome />;
    case 'd-enroll': return <Enroll />;
    case 'd-settings': return <DriverSettings />;
    case 'd-safety': return <Safety />;
    case 'd-check': return <Check submissionId={route.submissionId} />;
    case 'd-report': return <Report submissionId={route.submissionId} />;
    case 'd-scan': return <ScanBag submissionId={route.submissionId} />;
    case 'd-tags': return <Tags />;
    case 'd-incident': return <Incident submissionId={route.submissionId} />;
    case 'd-deposit': return <Deposit nearby={route.nearby} />;
    case 'd-bags': return <Bags />;
    case 'd-earnings': return <Earnings />;
    case 'd-documents': return <Documents />;
  }
}

/** Thanh giả lập phần khung của app TTAP khi chạy miniapp ngoài app (chỉ để xem thử). */
function DevHostBar({ role }: { role?: string }) {
  const [place, setPlace] = useState(mockPlace);
  return (
    <div className="devhost" role="note">
      <span className="devhost-logo" aria-hidden="true">R</span>
      <b>ReLoop</b>
      <span className="devhost-tag">TTAP · {role === 'driver' ? 'tài xế' : 'khách'}</span>
      <select aria-label="Vị trí giả lập" value={place} onChange={(e) => { setMockPlace(e.target.value as any); setPlace(e.target.value as any); }}>
        {Object.entries(MOCK_PLACES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>
    </div>
  );
}
