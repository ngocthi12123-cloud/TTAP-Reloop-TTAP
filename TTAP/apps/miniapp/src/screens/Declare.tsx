import { useEffect, useMemo, useState } from 'react';
import type { HostContext } from '@veo/miniapp-sdk';
import { api, ApiError, type Catalog, type Estimate, type Submission } from '../lib/api';
import type { Nav } from '../App';

type Props = { ctx: HostContext; submissionId?: string; nav: Nav; onSaved: (s: Submission) => void; onRemoved: () => void };

/** FR-06–12: khai báo, chặn pin nguy hiểm/vượt ngưỡng, xác nhận an toàn, ước tính, tạo hoặc sửa lượt gửi. */
export function Declare({ ctx, submissionId, nav, onSaved, onRemoved }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [hazards, setHazards] = useState<string[]>([]);
  const [taped, setTaped] = useState(false);
  const [noSwell, setNoSwell] = useState(false);
  const [existing, setExisting] = useState<Submission | null>(null);
  const [retry, setRetry] = useState(0);
  const [reload, setReload] = useState(0);
  const [response, setResponse] = useState<{ input: object; value: Estimate | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setErr(null);
    setCatalog(null);
    (async () => {
      const c = await api<Catalog>('GET', '/reloop/v1/battery-types');
      let s = submissionId ? await api<Submission>('GET', `/reloop/v1/submissions/${submissionId}`) : null;
      if (!active) return;
      // Tài xế có thể vừa quét tem trong khoảng thời gian mở màn hình.
      if (s && !s.canEdit && ['picked_up', 'deposited', 'completed', 'on_hold', 'not_credited'].includes(s.status)) s = null;
      if (s && !s.canEdit) throw new Error('Khai báo này không còn chỉnh sửa được. Hãy kiểm tra lại lượt gửi.');
      setExisting(s);
      setCounts(s ? Object.fromEntries(s.items.map(i => [i.batteryTypeId, i.quantity])) : { AA: 0, AAA: 0 });
      setCatalog(c);
    })().catch(e => { if (active) setErr(e.message); });
    return () => { active = false; };
  }, [submissionId, reload]);

  const items = useMemo(() => Object.entries(counts).map(([batteryTypeId, quantity]) => ({ batteryTypeId, quantity })), [counts]);
  const input = useMemo(() => ({ items, hazards }), [items, hazards]);
  // Loại ngay kết quả cũ khi đổi số lượng, kể cả khi phản hồi về sai thứ tự.
  const est = response?.input === input ? response.value : null;
  const failed = response?.input === input && !response.value;
  useEffect(() => {
    if (!catalog) return;
    let active = true;
    let running = false;
    let timer: number;
    let attempts = 0;
    const calculate = async () => {
      if (running || !active) return;
      running = true;
      clearTimeout(timer);
      try {
        const value = await api<Estimate>('POST', '/reloop/v1/estimate', input);
        if (active) setResponse({ input, value });
      } catch {
        if (!active) return;
        setResponse({ input, value: null });
        timer = window.setTimeout(calculate, Math.min(30000, 4000 * 2 ** attempts++));
      } finally { running = false; }
    };
    timer = window.setTimeout(calculate, 250);
    window.addEventListener('online', calculate);
    return () => { active = false; clearTimeout(timer); window.removeEventListener('online', calculate); };
  }, [input, catalog, retry]);

  const reason = failed ? 'Chưa có ước tính' : !est ? 'Đang tính…'
    : est.blocked ? (est.blocked.code === 'empty_declaration' ? 'Chọn ít nhất 1 viên' : est.blocked.code === 'hazardous_battery' ? 'Có pin không nhận được' : 'Giảm số viên để tiếp tục')
    : !(taped && noSwell) ? 'Xác nhận 2 mục an toàn' : null;

  async function save() {
    if (reason || busy || !est) return;
    setBusy(true); setErr(null);
    const body = { items, hazards, safety: { tapedTerminals: taped, noSwellingOrLeak: noSwell } };
    try {
      const s = existing
        ? await api<Submission>('PATCH', `/reloop/v1/submissions/${existing.id}`, { ...body, version: existing.version })
        : await api<Submission>('POST', '/reloop/v1/submissions', body);
      onSaved(s);
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'open_submission_exists') {
        // Đã có khai báo lưu từ trước (FR-13): mở lại để sửa
        const s = await api<Submission>('GET', `/reloop/v1/submissions/${e.details.submissionId}`).catch(() => null);
        if (!s?.canEdit) { setErr('Chưa mở lại được khai báo cũ. Kiểm tra mạng và thử lại.'); return; }
        setTaped(false); setNoSwell(false); setHazards([]);
        setExisting(s);
        setCounts(Object.fromEntries(s.items.map((i) => [i.batteryTypeId, i.quantity])));
        setErr(`Bạn có khai báo ${s.code} đã lưu từ trước. Kiểm tra lại số viên rồi bấm lưu.`);
      } else setErr(e.message);
    } finally { setBusy(false); }
  }

  async function remove() {
    if (!existing) return onRemoved();
    if (!confirm('Bỏ gửi pin cho lượt này?')) return;
    setBusy(true);
    try { await api('POST', `/reloop/v1/submissions/${existing.id}/cancel`); onRemoved(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  if (!catalog) return <div className="center-box">{err ? <><p className="error-text">{err}</p><button className="btn btn-outline-green" onClick={() => setReload(v => v + 1)}>Tải lại khai báo</button></> : <div className="spinner" aria-label="Đang tải" />}</div>;
  const kg = est ? (est.estimatedGrams / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : '0';

  return (
    <main className="screen">
      {ctx.entry !== 'booking' && nav.depth > 1 && <button className="link-back" onClick={nav.back}>‹ Quay lại</button>}
      <div className="row between">
        <h1 className="title sm">{existing ? `Sửa khai báo ${existing.code}` : 'Khai báo pin'}</h1>
        {ctx.entry === 'booking' && ctx.pickup && <span className="pill">Đón tại {ctx.pickup.name.split(',')[0]}</span>}
      </div>

      <section className="card tight" aria-label="Số viên theo loại pin">
        {catalog.types.map((t) => (
          <div className="stepper-row" key={t.id}>
            <span className="grow"><b>{t.name}</b><span className="xs muted">≈{t.unitWeight} g/viên</span></span>
            <button disabled={busy} className="step" aria-label={`Bớt một ${t.name}`} onClick={() => setCounts({ ...counts, [t.id]: Math.max(0, (counts[t.id] ?? 0) - 1) })}>−</button>
            <b className="count" aria-live="polite">{counts[t.id] ?? 0}</b>
            <button disabled={busy} className="step plus" aria-label={`Thêm một ${t.name}`} onClick={() => setCounts({ ...counts, [t.id]: (counts[t.id] ?? 0) + 1 })}>+</button>
          </div>
        ))}
      </section>

      <fieldset disabled={busy} className="plain">
        <legend className="label">Có loại nào dưới đây không?</legend>
        <div className="chips">
          {catalog.hazards.map((h) => {
            const on = hazards.includes(h.id);
            return (
              <button key={h.id} aria-pressed={on} className={`chip ${on ? 'chip-danger' : ''}`}
                onClick={() => setHazards(on ? hazards.filter((x) => x !== h.id) : [...hazards, h.id])}>{h.label}</button>
            );
          })}
        </div>
      </fieldset>
      {est?.blocked && est.blocked.code !== 'empty_declaration' && <div role="alert" className="alert-danger">{est.blocked.message}</div>}

      <section className="card tight">
        <label className="check"><input disabled={busy} type="checkbox" checked={taped} onChange={(e) => setTaped(e.target.checked)} />Đã dán băng keo cả hai cực của pin</label>
        <label className="check"><input disabled={busy} type="checkbox" checked={noSwell} onChange={(e) => setNoSwell(e.target.checked)} />Pin không phồng, không rò rỉ</label>
      </section>

      {failed ? <div role="alert" className="alert-warn">
        Chưa tính được khối lượng và điểm. Số viên và các mục đã chọn vẫn được giữ.
        <button className="btn btn-outline-green btn-sm" onClick={() => { setResponse(null); setRetry(v => v + 1); }}>Tính lại</button>
      </div> : est ? (
        <div className="estimate">
          <span><span className="xs">{est.totalCount} viên · ước tính ≈{kg} kg</span><b>+{est.estimatedPoints} điểm Eco dự kiến</b></span>
          <span className="xs right">Cộng sau khi cân</span>
        </div>
      ) : <div className="estimate" role="status">{items.reduce((sum, item) => sum + item.quantity, 0)} viên · Đang tính khối lượng và điểm…</div>}
      {err && <p className="error-text">{err}</p>}

      <div className="bottom">
        <button className="btn btn-primary" disabled={!!reason || busy} onClick={save}>
          {busy ? 'Đang lưu…' : reason ?? (ctx.entry === 'booking' ? 'Lưu và gửi kèm chuyến này' : 'Lưu khai báo')}
        </button>
        {existing && <button className="btn btn-ghost danger-text" disabled={busy} onClick={remove}>Bỏ gửi pin</button>}
      </div>
    </main>
  );
}
