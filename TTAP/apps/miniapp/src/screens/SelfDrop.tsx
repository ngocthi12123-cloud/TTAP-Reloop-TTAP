import { useRef, useState } from 'react';
import { useBinCommand } from '../lib/useBinCommand';
import { api, ApiError, kg, uid, type SubmissionFull } from '../lib/api';
import { BinProgress, useBinScan, WaitForScale } from './BinScan';
import { sdk } from '../lib/sdk';
import { Err, Screen, Spinner, useApp, useLoad } from '../ui';

type NearBin = { binId: string; name: string; lat: number; lng: number; openHours: string; openNow: boolean; distanceM: number; fillPct: number };
export type DropCommand = {
  code: string; status: 'sent' | 'opened' | 'failed' | 'weighed' | 'abandoned'; label: string; unconfirmed: boolean; canCancel: boolean; ageSec: number; slot: number;
  binId: string; binName: string; submissionId: string; submissionCode: string;
  result: null | { estimatedGrams: number; measuredGrams: number; reconcile: string; reconcileLabel: string; deviationPct: number; points: number; heldPoints: number; holdReason: string | null; submissionStatus: string };
};

const distLabel = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`);

/**
 * Khách tự mang pin đến thùng ReLoop: chọn thùng → chỉ đường → tới nơi quét mã thùng (GPS phải sát thùng)
 * → thùng mở ngăn → bỏ pin, đóng nắp → thùng cân → cộng điểm Eco theo số cân (không có thưởng tài xế).
 */
export function SelfDrop({ submissionId, code: resume }: { submissionId: string; code?: string }) {
  const { nav } = useApp();
  const sub = useLoad(() => api<SubmissionFull>('GET', `/reloop/v1/submissions/${submissionId}`), [submissionId]);
  const [code, setCode] = useState<string | null>(resume ?? null);
  return (
    <Screen title={code ? 'Bỏ pin vào thùng' : 'Tự mang đến thùng'} onBack={() => nav.back()}>
      {!sub.data ? (sub.err ? <><Err e={sub.err} /><button className="btn btn-outline-green" onClick={sub.reload}>Thử lại</button></> : <Spinner />) : code
        ? <DropStep key={code} code={code} onRetry={() => { setCode(null); sub.reload(); }} />
        : <PickBin s={sub.data} onCommand={setCode} />}
    </Screen>
  );
}

function PickBin({ s, onCommand }: { s: SubmissionFull; onCommand: (code: string) => void }) {
  const scanner = useBinScan();
  const { data: bins, err, reload } = useLoad(async () => {
    const at = await scanner.position();
    if (!at) throw new Error('Chưa lấy được vị trí. Hãy cho phép TTAP dùng vị trí rồi thử lại.');
    return (await api<{ bins: NearBin[] }>('GET', `/reloop/v1/bins/nearby?lat=${at.lat}&lng=${at.lng}`)).bins;
  }, [scanner.id]);
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState<string | null>(null);
  const locked = useRef(false);
  const rid = useRef(uid());   // bấm lại cùng lần quét không mở ngăn lần hai

  async function arrive() {
    if (locked.current) return;
    locked.current = true;
    setE2(null); setBusy(true);
    try {
      const location = await scanner.scan();
      const c = await api<DropCommand>('POST', `/reloop/v1/submissions/${s.id}/self-drop`, { ...location, clientRequestId: rid.current });
      onCommand(c.code);
    } catch (e: any) {
      if (e?.code === 'cancelled') return;
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500 || e.code === 'submission_locked')) {
        const current = await api<SubmissionFull>('GET', `/reloop/v1/submissions/${s.id}`).catch(() => null);
        if (current?.selfDrop && current.pendingCommand) { onCommand(current.pendingCommand); return; }
        if (current?.selfDrop && current.closedAt) {
          setE2('Lượt đã được xử lý. Quay lại chi tiết để xem kết quả, không cần quét tiếp.');
          return;
        }
      }
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) rid.current = uid();
      setE2(e instanceof ApiError ? e.message : e?.message ?? 'Không gửi được lệnh');
    } finally { locked.current = false; setBusy(false); }
  }

  return (
    <>
      <section className="card">
        <div className="row between"><b>Lượt {s.code}</b><span className="xs muted">≈{kg(s.estimatedGrams)}</span></div>
        <span className="small">{s.items.map((i) => `${i.quantity} ${i.typeName.replace('Pin ', 'pin ')}`).join(', ')}</span>
        <span className="xs ok-text">Vẫn được cộng điểm Eco theo số cân của thùng (dự kiến +{s.estimatedPoints} điểm).</span>
      </section>
      <ol className="steps3" aria-label="Các bước">
        <li><b>1</b>Đến thùng ReLoop gần bạn</li>
        <li><b>2</b>Quét mã QR trên thùng (đứng sát thùng)</li>
        <li><b>3</b>Bỏ pin vào ngăn vừa mở, đóng nắp</li>
      </ol>
      {scanner.picker(busy, () => setE2(null))}
      {!bins ? (err ? <><Err e={err} /><button className="btn btn-outline-green btn-sm" onClick={reload}>Tìm lại thùng</button></> : <Spinner />) : bins.length === 0 ? (
        <div className="alert-warn">Quanh đây chưa có thùng ReLoop đang hoạt động. Bạn có thể giữ khai báo để gửi kèm chuyến xe sau.</div>
      ) : bins.map((b, i) => (
        <section key={b.binId} className="card">
          <div className="row between"><b>{b.name}</b>{i === 0 && <span className="pill pill-green">Gần nhất</span>}</div>
          <span className="xs muted">{b.binId} · {scanner.selected?.binId === b.binId ? 'Vị trí đã chọn' : `Cách ${distLabel(b.distanceM)}`} · mở {b.openHours}{b.openNow ? '' : ' · đang đóng cửa'} · đầy {b.fillPct}%</span>
          <button className="btn btn-outline-green btn-sm" onClick={() => sdk.openNavigation({ lat: b.lat, lng: b.lng, name: b.name })}>Chỉ đường</button>
        </section>
      ))}
      <div className="bottom scan-action">
        <Err e={e2} />
        <button className="btn btn-green" disabled={busy} onClick={arrive}>{busy ? 'Đang quét và kiểm tra…' : 'Đã đến thùng · Quét mã thùng'}</button>
      </div>
    </>
  );
}

function DropStep({ code, onRetry }: { code: string; onRetry: () => void }) {
  const { nav } = useApp();
  const { c, setC, err, setErr, poll } = useBinCommand<DropCommand>(`/reloop/v1/self-drop/${code}`);
  const [busy, setBusy] = useState(false);

  async function cancel() {
    setBusy(true);
    try { setC(await api<DropCommand>('POST', `/reloop/v1/self-drop/${code}/cancel`)); }
    catch (e: any) { setErr(e.message); poll(); } finally { setBusy(false); }
  }

  if (!c) return err ? <><Err e={err} /><button className="btn btn-outline-green" onClick={poll}>Kiểm tra lại lệnh</button></> : <Spinner />;
  const r = c.result;
  return (
    <>
      <section className="card">
        <div className="row between"><span className="xs muted">{c.binName} · lệnh {c.code}</span><span className="code">{c.submissionCode}</span></div>
        <b style={{ fontSize: 18 }}>Ngăn số {c.slot}</b>
      </section>

      <BinProgress status={c.status} />
      {c.status === 'sent' && !c.unconfirmed && <div className="center-box" style={{ flex: 0 }}><Spinner /><b>Đang chờ thùng mở ngăn {c.slot}…</b><span className="xs muted">{c.ageSec} giây</span></div>}
      {c.status === 'sent' && c.unconfirmed && (
        <div className="alert-warn" role="alert">
          <b>Thùng chưa phản hồi</b> sau {c.ageSec} giây, có thể thùng đang mất kết nối. App không tự gửi lại để tránh mở ngăn hai lần.
          Nếu ngăn {c.slot} đã mở, cứ bỏ pin vào và đóng nắp.
        </div>
      )}
      <WaitForScale status={c.status} ageSec={c.ageSec} />
      {c.status === 'opened' && <div className="alert-ok" role="status"><b>Ngăn {c.slot} đã mở.</b> Bỏ pin vào rồi đóng nắp. Đang chờ thùng gửi kết quả cân.</div>}
      {c.status === 'failed' && <div className="alert-danger" role="alert">Thùng báo không mở được ngăn. Pin vẫn ở chỗ bạn, khai báo đã về “Đã lưu”. Hãy thử lại hoặc chọn thùng khác.</div>}
      {c.status === 'abandoned' && <div className="alert-info">Đã hủy lệnh. Khai báo về “Đã lưu”, bạn có thể quét lại hoặc gửi kèm chuyến xe sau.</div>}

      {c.status === 'weighed' && r && (
        <section className="card" aria-live="polite">
          <div className="row between"><b>Đã cân xong</b><span className={`pill ${r.reconcile === 'match' ? 'pill-green' : r.reconcile === 'review' ? 'pill-amber' : 'pill-red'}`}>{r.reconcileLabel}</span></div>
          {r.points === 0 && r.heldPoints === 0 && <span className="small muted">Lượt này chưa phát sinh điểm Eco. Xem chi tiết trong lịch sử lượt gửi.</span>}
          {r.points > 0 && <b className="ok-text" style={{ fontSize: 28 }}>+{r.points} điểm Eco</b>}
          <dl className="kv">
            <dt>Khai báo</dt><dd>≈{kg(r.estimatedGrams)}</dd>
            <dt>Thùng cân</dt><dd>{kg(r.measuredGrams)}</dd>
            <dt>Chênh lệch</dt><dd>{r.deviationPct}%</dd>
            {r.heldPoints > 0 && <><dt>Đang tạm giữ</dt><dd>{r.heldPoints} điểm</dd></>}
          </dl>
          {r.heldPoints > 0 && <span className="xs muted">{r.holdReason}. ReLoop xem xét trong 3 ngày làm việc.</span>}
        </section>
      )}
      <Err e={err} />
      <div className="bottom">
        {c.status === 'sent' && c.canCancel && <button className="btn btn-outline-danger" disabled={busy} onClick={cancel}>Hủy lệnh, chọn thùng khác</button>}
        {['failed', 'abandoned'].includes(c.status) && <button className="btn btn-green" onClick={onRetry}>Quét lại mã thùng</button>}
        {c.status === 'weighed' && <button className="btn btn-green" onClick={() => nav.go({ name: 'submission', id: c.submissionId })}>Xem lượt gửi</button>}
        {c.status === 'weighed' && <button className="btn btn-ghost" onClick={() => nav.go({ name: 'points' })}>Ví điểm Eco</button>}
      </div>
    </>
  );
}
