import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { HostContext } from '@veo/miniapp-sdk';
import { pickPhoto, sdk } from './lib/sdk';

// ---------- Điều hướng trong miniapp ----------
export type Route =
  // Khách hàng
  | { name: 'consent' } | { name: 'home' } | { name: 'declare'; submissionId?: string } | { name: 'submission'; id: string }
  | { name: 'guide' } | { name: 'points' } | { name: 'vouchers' } | { name: 'faq' } | { name: 'privacy' }
  | { name: 'complaint'; submissionId?: string } | { name: 'complaints' }
  | { name: 'document'; submissionId?: string; code?: string } | { name: 'notice'; submissionId?: string }
  | { name: 'self-drop'; submissionId: string; code?: string }
  // Tài xế
  | { name: 'd-home' } | { name: 'd-enroll' } | { name: 'd-check'; submissionId: string } | { name: 'd-report'; submissionId: string }
  | { name: 'd-scan'; submissionId: string } | { name: 'd-tags' } | { name: 'd-incident'; submissionId?: string }
  | { name: 'd-deposit'; nearby?: boolean } | { name: 'd-bags' } | { name: 'd-earnings' } | { name: 'd-documents' } | { name: 'd-settings' } | { name: 'd-safety' };

export type Nav = { go: (r: Route) => void; back: () => void; replace: (r: Route) => void; reset: (r: Route) => void; depth: number };

export const AppCtx = createContext<{ host: HostContext; nav: Nav } | null>(null);
export const useApp = () => useContext(AppCtx)!;

// ---------- Thông báo ngắn ----------
export const toast = (message: string) => { sdk.showToast(message).catch(() => {}); };

export function ToastHost() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const on = (e: Event) => { setMsg((e as CustomEvent).detail); clearTimeout(t); t = setTimeout(() => setMsg(null), 2800); };
    window.addEventListener('reloop-toast', on);
    return () => window.removeEventListener('reloop-toast', on);
  }, []);
  return msg ? <div className="toast" role="status">{msg}</div> : null;
}

// ---------- Khung màn hình ----------
export function Screen({ title, children, back = true, onBack, right }: { title?: string; children: ReactNode; back?: boolean; onBack?: () => void; right?: ReactNode }) {
  const { nav } = useApp();
  const canBack = back && (nav.depth > 1 || !!onBack);
  return (
    <main className="screen">
      {(title || canBack) && (
        <div className="topbar">
          {canBack && <button className="link-back" onClick={onBack ?? nav.back} aria-label="Quay lại">‹</button>}
          {title && <h1>{title}</h1>}
          {right}
        </div>
      )}
      {children}
    </main>
  );
}

export const Spinner = () => <div className="spinner" aria-label="Đang tải" />;
export const Err = ({ e }: { e: string | null }) => (e ? <p className="error-text" role="alert">{e}</p> : null);

const PILL: Record<string, string> = {
  draft: 'pill-gray', held: 'pill-amber', pending: 'pill-amber', ready: 'pill-green', collected: 'pill-green', waiting_driver: 'pill-gray', picked_up: 'pill-blue', dropping: 'pill-blue', deposited: 'pill-green', completed: 'pill-green-solid',
  cancelled: 'pill-gray', rejected: 'pill-red', on_hold: 'pill-amber', not_credited: 'pill-red',
  new: 'pill-blue', processing: 'pill-amber', accepted: 'pill-green', empty: 'pill-green', issued: 'pill-gray', assigned: 'pill-blue',
  used: 'pill-gray', disabled: 'pill-red', reported: 'pill-amber', match: 'pill-green', review: 'pill-amber', mismatch: 'pill-red'
};
export const Pill = ({ status, label }: { status: string; label: string }) => <span className={`pill ${PILL[status] ?? 'pill-gray'}`}>{label}</span>;

/** Tải dữ liệu khi mở màn, có hàm tải lại. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = [], pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Bỏ qua phản hồi chậm của vị trí / màn hình trước.
  const generation = useRef(0);
  const reload = useCallback(() => {
    const current = generation.current;
    return fn().then((d) => { if (generation.current === current) { setData(d); setErr(null); } })
      .catch((e) => { if (generation.current === current) setErr(e.message); });
  }, deps);
  useEffect(() => {
    setData(null); setErr(null);
    reload();
    const t = pollMs ? setInterval(reload, pollMs) : undefined;
    return () => { generation.current++; if (t) clearInterval(t); };
  }, [reload, pollMs]);
  return { data, err, reload, setData };
}

/** Nút chụp ảnh qua camera app chủ; hiện ảnh thu nhỏ khi đã chụp. */
export function PhotoButton({ value, onChange, label = 'Chụp ảnh', required }: { value: string | null; onChange: (b64: string | null) => void; label?: string; required?: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  async function take() {
    setErr(null);
    try { onChange((await sdk.takePhoto(label)).base64); }
    catch (e: any) {
      if (e?.code === 'not_supported') {            // app chủ không có camera cho miniapp: dùng ô chọn ảnh của WebView
        try { onChange((await pickPhoto()).base64); } catch (x: any) { if (x?.code !== 'cancelled') setErr(x.message); }
      } else if (e?.code !== 'cancelled') setErr(e.message);
    }
  }
  return (
    <div className="row gap8">
      {value && <img className="photo-thumb" alt="Ảnh đã chụp" src={`data:image/jpeg;base64,${value}`} />}
      <button type="button" className="btn btn-outline-green btn-sm" onClick={take}>📷 {value ? 'Chụp lại' : label}{required && !value ? ' *' : ''}</button>
      {value && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(null)}>Xóa ảnh</button>}
      <Err e={err} />
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}
