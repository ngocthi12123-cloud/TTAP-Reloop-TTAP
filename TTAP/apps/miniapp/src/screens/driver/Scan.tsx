import { useEffect, useState } from 'react';
import { api, uid, type ScanResult, type Tag } from '../../lib/api';
import { flush, pendingScan, sendOrQueue } from '../../lib/queue';
import { sdk } from '../../lib/sdk';
import { Err, PhotoButton, Pill, Screen, Spinner, toast, useApp, useLoad } from '../../ui';
import { useAssigned, useFinishCheck } from './Check';

// Tem cấp mới dùng 8 ký tự hex. Tem cũ và tem mẫu dùng 4–6 chữ số.
const TAG_RE = /^TAG-(?:\d{4,6}|[0-9A-F]{8})$/;

type Phase =
  | { k: 'restoring' } | { k: 'ready' } | { k: 'manual' } | { k: 'sending'; code: string }
  | { k: 'done'; r: ScanResult } | { k: 'queued'; code: string; id: string } | { k: 'report' };

/** Figma D4 – quét tem túi khi nhận pin (FR-24, 25, 28); D4b – nhập mã tay và báo lỗi tem. */
export function ScanBag({ submissionId }: { submissionId: string }) {
  const { nav, host } = useApp();
  const finish = useFinishCheck();
  const { s } = useAssigned(submissionId);
  const tags = useLoad(() => api<{ tags: Tag[] }>('GET', '/reloop/v1/driver/tags').then((r) => r.tags.filter((t) => t.status === 'empty')).catch(() => [] as Tag[]));
  const [phase, setPhase] = useState<Phase>({ k: 'restoring' });
  const [manual, setManual] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const [retry, setRetry] = useState(0);
  const [syncing, setSyncing] = useState(false);
  useEffect(() => {
    let alive = true;
    pendingScan(submissionId).then(item => {
      if (alive) setPhase(item ? { k: 'queued', id: item.id, code: item.body.qrCode } : { k: 'ready' });
    }).catch(() => { if (alive) setPhase({ k: 'ready' }); });
    return () => { alive = false; };
  }, [submissionId]);

  useEffect(() => {
    if (phase.k !== 'queued') return;
    let alive = true;
    let working = false;
    const sync = async () => {
      if (working) return;
      working = true;
      setSyncing(true);
      try {
        const report = await flush();
        if (!alive) return;
        const sent = report.sent.find(x => x.item.id === phase.id);
        const dropped = report.dropped.find(x => x.item.id === phase.id);
        if (sent) setPhase({ k: 'done', r: sent.result });
        else if (dropped) { setPhase({ k: 'ready' }); setErr(dropped.message); }
      } catch { /* Bản lưu vẫn còn trên máy. */ }
      finally { working = false; if (alive) setSyncing(false); }
    };
    if (retry) void sync();
    const timer = window.setInterval(sync, 4000);
    window.addEventListener('online', sync);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('online', sync); };
  }, [phase, retry]);

  async function camera() {
    setErr(null);
    try {
      const { code } = await sdk.scanQR('Quét tem trên túi pin', 'Đưa mã QR trên túi vào giữa khung');
      await submit(code, false);
    } catch (e: any) { if (e?.code !== 'cancelled') setErr(e.message); }
  }

  async function submit(qrCode: string, isManual: boolean) {
    setPhase({ k: 'sending', code: qrCode });
    const loc = await sdk.getLocation().catch(() => null);
    const body = {
      clientScanId: uid(), qrCode, submissionId, scannedAt: new Date().toISOString(),
      lat: loc?.lat, lng: loc?.lng, basedOnVersion: s?.version, manual: isManual
    };
    try {
      const r = await sendOrQueue<ScanResult>(
        { kind: 'scan', id: body.clientScanId, path: '/reloop/v1/driver/scans', body: { ...body, offline: true }, label: `Quét ${qrCode} cho ${s?.code ?? 'lượt gửi'}` },
        { ...body, offline: false }
      );
      setPhase(r ? { k: 'done', r } : { k: 'queued', code: qrCode, id: body.clientScanId });
    } catch (e: any) { setErr(e.message); setPhase({ k: 'ready' }); }
  }

  if (phase.k === 'restoring') return <Screen title="Quét tem túi"><Spinner /></Screen>;
  if (phase.k === 'report') return <TagReport onDone={() => { setPhase({ k: 'ready' }); tags.reload(); }} />;

  if (phase.k === 'done' && phase.r.result === 'accepted') return (
    <Screen title="Đã nhận túi" back={false}>
      <div className="center-box">
        <span className="big-icon" aria-hidden="true">✓</span>
        <b>Túi <span className="code" style={{ whiteSpace: 'nowrap' }}>{phase.r.qrCode}</span> đã gắn với lượt gửi <span style={{ whiteSpace: 'nowrap' }}>{s?.code}</span></b>
        <p className="small muted">Khách đã được báo. Thả túi vào thùng thông minh trong thời hạn app nhắc để nhận thưởng.</p>
        <button className="btn btn-green btn-block" onClick={() => finish('picked_up', submissionId, `Đã nhận túi ${phase.r.qrCode}`, phase.r.qrCode)}>Tiếp tục chuyến</button>
      </div>
    </Screen>
  );

  if (phase.k === 'queued') return (
    <Screen title="Đã lưu lượt quét" back={false}>
      <div className="center-box">
        <span className="big-icon amber" aria-hidden="true">⇅</span>
        <b>Chờ xác nhận tem {phase.code}</b>
        <p className="small muted">Ứng dụng sẽ tự gửi lại khi có mạng. Chờ xác nhận trước khi nhận túi. Bạn không cần quét lại.</p>
        <button className="btn btn-green btn-block" disabled={syncing} onClick={() => setRetry(v => v + 1)}>{syncing ? 'Đang gửi…' : 'Gửi lại tem'}</button>
        <button className="btn btn-ghost" onClick={() => host.start === 'check' ? sdk.close() : nav.reset({ name: 'd-home' })}>
          {host.start === 'check' ? 'Về chuyến, chờ đồng bộ' : 'Về ReLoop, chờ đồng bộ'}
        </button>
      </div>
    </Screen>
  );

  return (
    <Screen title="Quét tem túi">
      {s && <div className="alert-ok">Lượt {s.code} · {s.totalCount} viên · ≈{(s.estimatedGrams / 1000).toLocaleString('vi-VN')} kg</div>}
      {phase.k === 'done' && phase.r.result === 'rejected' && (
        <div className="alert-danger" role="alert"><b>Không nhận được túi {phase.r.qrCode}.</b> {phase.r.message}</div>
      )}
      {phase.k === 'sending' && <div className="center-box"><Spinner /><span className="small">Đang xác thực {phase.code}…</span></div>}

      {(phase.k === 'ready' || phase.k === 'done') && (
        <>
          <section className="card" style={{ alignItems: 'center', textAlign: 'center', padding: 20 }}>
            <span className="big-icon" aria-hidden="true">⌗</span>
            <b>Bỏ pin vào một túi trống rồi quét tem QR trên túi</b>
            <span className="xs muted">Mỗi túi chỉ dùng cho một lượt gửi</span>
            <button className="btn btn-green btn-block" onClick={camera}>Mở camera quét tem</button>
          </section>
          <button className="btn btn-outline-green" onClick={() => setPhase({ k: 'manual' })}>Camera không đọc được? Nhập mã tay</button>
        </>
      )}

      {phase.k === 'manual' && (
        <section className="card">
          <b>Nhập mã in dưới tem</b>
          <input className="input code" value={manual} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="TAG-1A2B3C4D" aria-label="Mã túi"
            onChange={(e) => setManual(e.target.value.toUpperCase().replace(/\s/g, '').replace(/[\u2010-\u2015\u2212]/g, '-'))} />
          {manual && !TAG_RE.test(manual) && <span className="xs danger-text">Sau TAG- cần 8 ký tự (0–9, A–F) hoặc 4–6 chữ số với tem cũ.</span>}
          {!!tags.data?.length && (
            <span className="xs muted">
              Túi trống của anh/chị: {tags.data.map((t) => {
                const selected = manual === t.qrCode;
                return (
                  <button key={t.qrCode} type="button" className="chip" aria-pressed={selected}
                    style={{
                      minHeight: 36, padding: '4px 10px', margin: 2,
                      ...(selected ? { background: 'var(--green)', borderColor: 'var(--green)', color: '#fff' } : {})
                    }}
                    onClick={() => setManual(t.qrCode)}>
                    {t.qrCode}
                  </button>
                );
              })}
            </span>
          )}
          <div className="grid2">
            <button className="btn btn-ghost btn-sm" onClick={() => setPhase({ k: 'ready' })}>Quay lại camera</button>
            <button className="btn btn-green btn-sm" disabled={!TAG_RE.test(manual)} onClick={() => submit(manual, true)}>Xác nhận mã</button>
          </div>
          <span className="xs muted">Lượt nhập tay được ghi nhận riêng để đối soát.</span>
        </section>
      )}
      <button className="btn btn-ghost danger-text" onClick={() => setPhase({ k: 'report' })}>Tem mờ, rách, bong? Báo lỗi tem</button>
      <Err e={err} />
      {phase.k !== 'sending' && <button className="btn btn-ghost" onClick={() => nav.replace({ name: 'd-report', submissionId })}>Khai báo sai? Báo cáo, không nhận pin</button>}
    </Screen>
  );
}

const TAG_REASONS = [
  { id: 'blurred', label: 'Tem mờ, rách hoặc bẩn' },
  { id: 'camera', label: 'Camera không đọc được dù tem còn rõ' },
  { id: 'detached', label: 'Tem bong khỏi túi' },
  { id: 'manual_invalid', label: 'Mã nhập tay báo không hợp lệ' }
];

/** Figma D4b – báo lỗi tem: chọn túi, lý do, ảnh tem. Tem tạm khóa chờ quản lý xem (A12). */
function TagReport({ onDone }: { onDone: () => void }) {
  const tags = useLoad(() => api<{ tags: Tag[] }>('GET', '/reloop/v1/driver/tags').then((r) => r.tags.filter((t) => ['empty', 'issued'].includes(t.status))));
  const [qr, setQr] = useState('');
  const [reason, setReason] = useState('blurred');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send() {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ message: string }>('POST', `/reloop/v1/driver/tags/${encodeURIComponent(qr)}/report`, { kind: 'unreadable', reason, photoBase64: photo });
      toast(r.message); onDone();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Screen title="Báo lỗi tem" onBack={onDone}>
      <label className="field"><span>Túi bị lỗi tem</span>
        <select className="input" value={qr} onChange={(e) => setQr(e.target.value)}>
          <option value="">— Chọn túi —</option>
          {tags.data?.map((t) => <option key={t.qrCode} value={t.qrCode}>{t.qrCode}{t.batchCode ? ` · lô ${t.batchCode}` : ''}</option>)}
        </select>
      </label>
      <fieldset className="plain"><legend className="label">Lý do</legend>
        {TAG_REASONS.map((r) => <label key={r.id} className="radio"><input type="radio" name="tr" checked={reason === r.id} onChange={() => setReason(r.id)} />{r.label}</label>)}
      </fieldset>
      <PhotoButton value={photo} onChange={setPhoto} label="Chụp ảnh tem" required />
      <div className="alert-info">Tem sẽ tạm khóa cho tới khi quản lý xem ảnh. Hãy bỏ pin sang một túi trống khác rồi quét lại.</div>
      <Err e={err} />
      <div className="bottom"><button className="btn btn-danger" disabled={busy || !qr || !photo} onClick={send}>{busy ? 'Đang gửi…' : 'Gửi báo lỗi tem'}</button></div>
    </Screen>
  );
}

const TAG_STATUS: Record<string, string> = { issued: 'Chưa kích hoạt', empty: 'Trống', assigned: 'Đang chứa pin', used: 'Đã dùng', disabled: 'Vô hiệu', reported: 'Chờ quản lý xem' };

/** FR-18, 19 – túi tem QR được cấp: kích hoạt, báo mất / hỏng. */
export function Tags() {
  const { nav, host } = useApp();
  const { data, err, reload } = useLoad(() => api<{ tags: Tag[]; emptyCount: number }>('GET', '/reloop/v1/driver/tags'));
  const [e2, setE2] = useState<string | null>(null);
  const [report, setReport] = useState(false);

  async function activate() {
    setE2(null);
    try {
      const { code } = await sdk.scanQR('Quét tem túi mới nhận', 'Kích hoạt túi trước khi dùng');
      await api('POST', '/reloop/v1/driver/tags/activate', { qrCode: code });
      toast(`Đã kích hoạt ${code}`); reload();
    } catch (e: any) { if (e?.code !== 'cancelled') setE2(e.message); }
  }
  async function mark(qr: string, kind: 'lost' | 'damaged') {
    if (!confirm(`Báo ${kind === 'lost' ? 'mất' : 'hỏng'} túi ${qr}? Mã túi sẽ bị vô hiệu.`)) return;
    try { const r = await api<{ message: string }>('POST', `/reloop/v1/driver/tags/${qr}/report`, { kind }); toast(r.message); reload(); }
    catch (e: any) { setE2(e.message); }
  }

  if (report) return <TagReport onDone={() => { setReport(false); reload(); }} />;
  return (
    <Screen title="Túi tem QR">
      {!data ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <div className="stat3">
            <div className="stat"><b>{data.emptyCount}</b><span>Túi trống</span></div>
            <div className="stat"><b>{data.tags.filter((t) => t.status === 'assigned').length}</b><span>Đang chứa pin</span></div>
            <div className="stat"><b>{data.tags.filter((t) => t.status === 'issued').length}</b><span>Chưa kích hoạt</span></div>
          </div>
          {data.emptyCount === 0 && <div className="alert-warn">Hết túi trống: anh/chị không được ghép lượt gửi pin cho tới khi nhận thêm túi.</div>}
          <button className="btn btn-green" onClick={activate}>Quét để kích hoạt túi mới</button>
          <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'd-bags' })}>Yêu cầu cấp thêm túi</button>
          <section className="card tight">
            {data.tags.map((t) => (
              <div key={t.qrCode} className="stepper-row">
                <span className="grow"><b className="code">{t.qrCode}</b><span className="xs muted">{t.batchCode ? `Lô ${t.batchCode}` : ''}{t.submissionCode ? ` · ${t.submissionCode}` : ''}</span></span>
                <Pill status={t.status} label={TAG_STATUS[t.status] ?? t.status} />
                {['empty', 'issued'].includes(t.status) && (
                  <span className="row gap8">
                    <button className="btn btn-ghost btn-sm" onClick={() => mark(t.qrCode, 'lost')}>Mất</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => mark(t.qrCode, 'damaged')}>Hỏng</button>
                  </span>
                )}
              </div>
            ))}
          </section>
          <button className="btn btn-outline-danger" onClick={() => setReport(true)}>Báo lỗi tem (mờ, bong)</button>
        </>
      )}
      <Err e={e2} />
    </Screen>
  );
}
