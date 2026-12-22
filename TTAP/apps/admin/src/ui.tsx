import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = [], pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const alive = useRef(true);
  const reload = useCallback(() => fn().then((d) => { if (alive.current) { setData(d); setErr(null); } }).catch((e) => alive.current && setErr(e.message)), deps); // eslint-disable-line
  useEffect(() => {
    alive.current = true; reload();
    const t = pollMs ? setInterval(reload, pollMs) : undefined;
    return () => { alive.current = false; if (t) clearInterval(t); };
  }, [reload, pollMs]);
  return { data, err, reload, setData };
}

export function Page({ title, sub, actions, children }: { title: string; sub?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="page">
      <header className="page-head">
        <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
        <div className="row gap8">{actions}</div>
      </header>
      {children}
    </section>
  );
}

export const Spinner = () => <div className="spinner" aria-label="Đang tải" />;
export const Err = ({ e }: { e?: string | null }) => (e ? <p className="error" role="alert">{e}</p> : null);

export type Tone = 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'solid';
export const Badge = ({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) => <span className={`badge b-${tone}`}>{children}</span>;

export function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'warn' | 'bad' }) {
  return <div className={`kpi ${tone ?? ''}`}><span className="muted">{label}</span><b>{value}</b>{sub && <span className="xs muted">{sub}</span>}</div>;
}

export function Bar({ pct, warnAt = 80, badAt = 100 }: { pct: number; warnAt?: number; badAt?: number }) {
  return <div className={`bar ${pct >= badAt ? 'bad' : pct >= warnAt ? 'warn' : ''}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, pct)}%` }} /></div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="row between"><h2>{title}</h2><button className="icon-btn" aria-label="Đóng" onClick={onClose}>✕</button></header>
        {children}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((i) => <button key={i.id} role="tab" aria-selected={value === i.id} onClick={() => onChange(i.id)}>{i.label}</button>)}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>;
}

/** Nút gọi thao tác có trạng thái chờ và báo lỗi */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string | ((r: T) => string)) => {
    setBusy(true); setErr(null); setMsg(null);
    try { const r = await fn(); if (ok) setMsg(typeof ok === 'function' ? ok(r) : ok); return r; }
    catch (e: any) { setErr(e.message); return undefined; } finally { setBusy(false); }
  }, []);
  return { busy, err, msg, run, setErr, setMsg };
}

export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div>; }
