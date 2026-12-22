import { useEffect, useRef, useState } from 'react';
import { useBinCommand } from '../../lib/useBinCommand';
import { api, ApiError, kg, uid, vnd, type Bin, type Carrying, type Command, type Session } from '../../lib/api';
import { BinProgress, useBinScan, WaitForScale } from '../BinScan';
import { sdk } from '../../lib/sdk';
import { Err, Screen, Spinner, useApp, useLoad } from '../../ui';

type CloseResult = { closed: boolean; weighedCount: number; rewardVnd: number; abandonedCommands: string[]; waitingWeight: string[] };
type Step =
  | { k: 'carrying' } | { k: 'bins' } | { k: 'track'; code: string }
  | { k: 'session'; s: Session } | { k: 'command'; s: Session; code: string }
  | { k: 'done'; s: Session; r: CloseResult };

/** Figma D11–D17 – thả pin vào thùng thông minh (FR-30–38, NFR-14). */
export function Deposit({ nearby = false }: { nearby?: boolean }) {
  const { nav } = useApp();
  const [step, setStep] = useState<Step>(nearby ? { k: 'bins' } : { k: 'carrying' });
  const [weighed, setWeighed] = useState<Command[]>([]);
  const [err, setErr] = useState<string | null>(null);

  async function close(s: Session) {
    try { setStep({ k: 'done', s, r: await api<CloseResult>('POST', `/reloop/v1/driver/deposit-sessions/${s.sessionId}/close`) }); }
    catch (e: any) { setErr(e.message); }
  }

  const back = () => {
    if (step.k === 'bins' || step.k === 'track') setStep({ k: 'carrying' });
    else if (step.k === 'session') { if (confirm('Rời thùng này? Phiên thả sẽ đóng.')) close(step.s); }
    else if (step.k === 'command') setStep({ k: 'session', s: step.s });
    else nav.back();
  };

  return (
    <Screen title={TITLE[step.k]} onBack={back}>
      {step.k === 'carrying' && <CarryingStep onNext={() => setStep({ k: 'bins' })} onTrack={code => setStep({ k: 'track', code })} />}
      {step.k === 'track' && <CommandStep key={step.code} code={step.code} onNext={() => setStep({ k: 'carrying' })} />}
      {step.k === 'bins' && <BinsStep onBags={() => setStep({ k: 'carrying' })} onOpened={(s) => { setWeighed([]); setStep({ k: 'session', s }); }} />}
      {step.k === 'session' && <SessionStep s={step.s} weighed={weighed} onCommand={(code) => setStep({ k: 'command', s: step.s, code })} onClose={() => close(step.s)} />}
      {step.k === 'command' && (
        <CommandStep key={step.code} code={step.code}
          onWeighed={(c) => setWeighed((w) => (w.some((x) => x.code === c.code) ? w : [...w, c]))}
          onNext={() => setStep({ k: 'session', s: step.s })}
          onLeave={() => close(step.s)} />
      )}
      {step.k === 'done' && <DoneStep s={step.s} r={step.r} />}
      <Err e={err} />
    </Screen>
  );
}
const TITLE: Record<Step['k'], string> = { carrying: 'Túi đang chở', track: 'Theo dõi lệnh', bins: 'Thùng gần bạn', session: 'Thả pin vào thùng', command: 'Mở ngăn thùng', done: 'Đã thả xong' };

/** D11 – danh sách túi đang chở, hạn thả, tải trọng (FR-30, 32). */
function CarryingStep({ onNext, onTrack }: { onNext: () => void; onTrack: (code: string) => void }) {
  const { data: c, err, reload } = useLoad(() => api<Carrying>('GET', '/reloop/v1/driver/carrying'));
  if (!c) return err ? <><Err e={err} /><button className="btn btn-outline-green" onClick={reload}>Tải lại danh sách túi</button></> : <Spinner />;
  const pct = Math.min(100, Math.round((c.totalGrams / Math.max(1, c.maxGrams)) * 100));
  return (
    <>
      <section className="card">
        <div className="row between"><b>{c.bags.length} túi · ≈{kg(c.totalGrams)}</b><span className="xs muted">tối đa {kg(c.maxGrams)}</span></div>
        <div className={`bar ${pct >= 100 ? 'full' : pct >= 80 ? 'warn' : ''}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Tải pin trên xe"><i style={{ width: `${pct}%` }} /></div>
      </section>
      <section className="card tight">
        {c.bags.map((b) => (
          <div key={b.qrCode} className="stepper-row">
            <span className="grow"><b className="code">{b.qrCode}</b><span className="xs muted">{b.code} · ≈{kg(b.estimatedGrams)}{b.pendingCommand ? ` · lệnh ${b.pendingCommand} chờ cân` : ''}</span></span>
            <span className={`pill ${b.overdue ? 'pill-red' : (b.hoursLeft ?? 99) < 3 ? 'pill-amber' : 'pill-gray'}`}>{b.overdue ? 'Quá hạn' : b.hoursLeft != null ? `Còn ${b.hoursLeft} giờ` : '—'}</span>
          </div>
        ))}
        {!c.bags.length && <p className="small muted" style={{ padding: 12 }}>Không có túi nào cần thả.</p>}
      </section>
      {c.bags.map(b => b.pendingCommand && (
        <button key={b.pendingCommand} className="btn btn-outline-green" onClick={() => onTrack(b.pendingCommand!)}>
          Theo dõi lệnh {b.pendingCommand} · {b.qrCode}
        </button>
      ))}
      {c.bags.some(b => b.pendingCommand) && <div className="alert-info">Khi quét thùng mới, các lệnh thùng cũ chưa nhận sẽ được hủy. Lệnh đã nhận vẫn chờ kết quả cân.</div>}
      <span className="xs muted">Mỗi túi cần thả vào thùng trong {c.holdHours} giờ kể từ lúc nhận.</span>
      <div className="bottom"><button className="btn btn-green" onClick={onNext}>Tìm thùng gần nhất</button></div>
    </>
  );
}

/** D12 – lấy GPS thật để xếp hạng. Vị trí theo thùng chỉ áp dụng ở bước quét. */
function BinsStep({ onOpened, onBags }: { onOpened: (s: Session) => void; onBags: () => void }) {
  const scanner = useBinScan();
  const { data: load, err: loadError, reload } = useLoad(() => api<Carrying>('GET', '/reloop/v1/driver/carrying'));
  const [result, setResult] = useState<{ bins: Bin[]; time: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [locating, setLocating] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let disposed = false;
    let running = false;
    let timer: number | undefined;
    async function locate() {
      if (running || document.hidden || busy) return;
      running = true;
      window.clearTimeout(timer);
      setLocating(true);
      setErr(null);
      try {
        const at = await sdk.getLocation(true);
        if (disposed) return;
        const qs = new URLSearchParams({ lat: String(at.lat), lng: String(at.lng) });
        const { bins } = await api<{ bins: Bin[] }>('GET', `/reloop/v1/driver/bins/suggest?${qs}`);
        if (disposed) return;
        setResult({ bins, time: new Date().toLocaleTimeString('vi-VN', {hour: '2-digit', minute: '2-digit'}) });
        timer = window.setTimeout(locate, 30000);
      } catch (error: any) {
        if (disposed) return;
        setResult(null);
        setErr(error?.message || 'Chưa lấy được vị trí. Hãy bật GPS và cho phép TTAP truy cập vị trí.');
      } finally {
        running = false;
        if (!disposed) setLocating(false);
      }
    }
    void locate();
    document.addEventListener('visibilitychange', locate);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', locate);
    };
  }, [refresh, busy]);
  const [e2, setE2] = useState<string | null>(null);

  const scanning = useRef(false);
  async function arrive() {
    if (scanning.current) return;
    scanning.current = true;
    setE2(null); setBusy(true);
    try {
      const location = await scanner.scan();
      onOpened(await api<Session>('POST', '/reloop/v1/driver/deposit-sessions', location));
    } catch (e: any) {
      if (e?.code === 'cancelled') return;
      setE2(e instanceof ApiError && e.code === 'too_far' ? `${e.message}` : e.message);
    } finally { scanning.current = false; setBusy(false); }
  }

  const bags = load?.bags.length ?? 0;
  const nearest = result?.bins[0];
  function card(b: Bin, primary: boolean) {
    const distance = b.distanceM < 1000 ? b.distanceM + ' m' : b.distanceKm.toLocaleString('vi-VN') + ' km';
    return (
      <section key={b.binId} className={'card bin-result' + (primary ? ' nearest' : '')}>
        <div className="row between gap8">
          <span className="xs muted">{primary ? 'GẦN NHẤT · ' : ''}{b.binId}</span>
          <strong className="bin-distance">{distance}</strong>
        </div>
        <b>{b.name}</b>
        <span className="small muted">Mở {b.openHours} · Còn {kg(b.availableGrams)}</span>
        <button className={primary ? 'btn btn-green' : 'btn btn-outline-green btn-sm'}
          onClick={async () => {
            try { await sdk.openNavigation({ lat: b.lat, lng: b.lng, name: b.name }); }
            catch { setE2('Chưa mở được bản đồ. Hãy kiểm tra kết nối và thử lại.'); }
          }}>Chỉ đường đến {b.binId}</button>
      </section>
    );
  }

  return (
    <>
      <div className="row between gap8">
        <span className="small muted" role="status">{locating ? 'Đang lấy vị trí…' : result ? 'GPS lúc ' + result.time : 'Chưa có kết quả'}</span>
        <button className="btn btn-outline-green btn-sm" style={{width: 'auto'}} disabled={locating || busy}
          onClick={() => setRefresh(n => n + 1)}>Cập nhật GPS</button>
      </div>
      {err && <Err e={err} />}
      {nearest && <>
        {card(nearest, true)}
        <span className="xs muted">Xếp theo khoảng cách đường chim bay từ vị trí của bạn. Chọn chỉ đường để xem tuyến đi thực tế.</span>
      </>}
      {result && result.bins.length === 0 && <div className="alert-warn">Chưa có thùng đang mở và đủ chỗ cho các túi cần thả. Hãy thử lại sau.</div>}
      {loadError && <><Err e={loadError} /><button className="btn btn-outline-green" onClick={reload}>Tải lại túi đang chở</button></>}
      {bags > 0 && scanner.picker(busy, () => setE2(null))}
      {load && !bags && <span className="small muted">Bạn chưa có túi trên xe. Sau khi nhận túi, bạn có thể quét mã thùng tại đây.</span>}
      {bags > 0 && <button className="btn btn-outline-green btn-sm" onClick={onBags}>Xem {bags} túi đang chở và lệnh chờ cân</button>}
      {result && result.bins.length > 1 && <details className="more-bins">
        <summary>Xem {result.bins.length - 1} thùng khác ở gần</summary>
        {result.bins.slice(1).map(b => card(b, false))}
      </details>}
      <div className="bottom scan-action">
        <Err e={e2} />
        {bags > 0 && <button className="btn btn-green" disabled={busy} onClick={arrive}>{busy ? 'Đang quét và kiểm tra…' : 'Đã đến thùng · Quét mã thùng'}</button>}
      </div>
    </>
  );
}

/** D13 – trong phiên thả: quét từng túi để thùng mở đúng ngăn (FR-34). */
function SessionStep({ s, weighed, onCommand, onClose }: { s: Session; weighed: Command[]; onCommand: (code: string) => void; onClose: () => void }) {
  const { data: c, reload, err: listError } = useLoad(() => api<Carrying>('GET', '/reloop/v1/driver/carrying'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const locked = useRef(false);
  async function scanBag() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setErr(null);
    try {
      const { code: qr } = await sdk.scanQR('Quét tem túi cần thả', `Thùng ${s.bin.name}`);
      if (/^BIN-/i.test(qr)) throw new Error('Bạn đã quét mã thùng. Hãy quét tem của túi đang chở.');
      // Giữ nguyên mã yêu cầu cho cùng túi trong cùng phiên: bấm lại không tạo lệnh mở thứ hai (NFR-14)
      const key = `open:${s.sessionId}:${qr}`;
      let rid = await sdk.storage.get(key).catch(() => null);
      if (!rid) { rid = uid(); await sdk.storage.set(key, rid).catch(() => {}); }
      const cmd = await api<Command>('POST', `/reloop/v1/driver/deposit-sessions/${s.sessionId}/bags`, { qrCode: qr, clientRequestId: rid });
      onCommand(cmd.code);
    } catch (e: any) {
      if (e?.code === 'cancelled') return;
      if (e instanceof ApiError && e.code === 'command_pending' && e.details?.code) { onCommand(e.details.code); return; }
      setErr(e.message); reload();
    } finally { locked.current = false; setBusy(false); }
  }

  const left = c?.bags.filter((b) => b.status === 'picked_up' && !b.pendingCommand && !weighed.some((w) => w.qrCode === b.qrCode)) ?? [];
  return (
    <>
      <section className="hero dark">
        <span className="xs hero-sub">Đang ở thùng · cách {s.distanceM} m</span>
        <b style={{ fontSize: 20 }}>{s.bin.name}</b>
        <span className="xs hero-sub">Ngăn: {s.compartments.map((x) => `${x.slot} (${x.group === 'G2' ? 'pin lithium' : 'pin thường'})`).join(' · ')}</span>
      </section>
      {weighed.length > 0 && <div className="alert-ok">Đã cân {weighed.length} túi trong phiên này.</div>}
      <p className="section-title">Túi chưa thả · {left.length}</p>
      <section className="card tight">
        {!c ? <Spinner /> : left.length === 0 ? <p className="small muted" style={{ padding: 12 }}>{c.bags.some(b => b.pendingCommand) ? 'Đang chờ thùng xử lý. Bạn có thể theo dõi lệnh trong mục Túi đang chở.' : 'Đã thả hết túi đang chở.'}</p> : left.map((b) => (
          <div key={b.qrCode} className="stepper-row"><span className="grow"><b className="code">{b.qrCode}</b><span className="xs muted">{b.code} · ≈{kg(b.estimatedGrams)}</span></span></div>
        ))}
      </section>
      {c?.bags.map(b => b.pendingCommand && (
        <button key={b.pendingCommand} disabled={busy} className="btn btn-outline-green" onClick={() => onCommand(b.pendingCommand!)}>
          Theo dõi lệnh {b.pendingCommand} · {b.qrCode}
        </button>
      ))}
      {listError && <><Err e={listError} /><button className="btn btn-outline-green" onClick={reload}>Tải lại danh sách túi</button></>}
      <Err e={err} />
      <div className="bottom">
        {left.length > 0 && <button className="btn btn-green" disabled={busy} onClick={scanBag}>{busy ? 'Đang gửi lệnh…' : 'Quét túi để mở ngăn'}</button>}
        <button className={left.length ? 'btn btn-ghost' : 'btn btn-green'} onClick={onClose}>Kết thúc phiên thả</button>
      </div>
    </>
  );
}

/** D14–D16 – theo dõi lệnh mở ngăn; "Chưa xác nhận" sau 5 giây, không tự gửi lại (NFR-14); kết quả cân (FR-36, 37). */
function CommandStep({ code, onWeighed, onNext, onLeave }: { code: string; onWeighed?: (c: Command) => void; onNext: () => void; onLeave?: () => void }) {
  const { c, err, poll } = useBinCommand<Command>(`/reloop/v1/driver/commands/${code}`, onWeighed);
  if (!c) return err ? <><Err e={err} /><button className="btn btn-outline-green" onClick={poll}>Kiểm tra lại lệnh</button></> : <Spinner />;
  const r = c.result;
  return (
    <>
      <section className="card">
        <div className="row between"><span className="xs muted">Lệnh {c.code} · {c.binName}</span><span className="code">{c.qrCode}</span></div>
        <b style={{ fontSize: 18 }}>Ngăn số {c.slot}</b>
      </section>

      <BinProgress status={c.status} />
      {c.status === 'sent' && !c.unconfirmed && (
        <div className="center-box" style={{ flex: 0 }}><Spinner /><b>Đang chờ thùng mở ngăn {c.slot}…</b><span className="xs muted">{c.ageSec} giây</span></div>
      )}
      {c.status === 'sent' && c.unconfirmed && (
        <>
          <div className="alert-warn" role="alert">
            <b>Chưa xác nhận.</b> Thùng chưa phản hồi lệnh mở ngăn sau {c.ageSec} giây. Có thể thùng đang mất kết nối.
            <br />App <b>không tự gửi lại lệnh</b> để tránh mở ngăn hai lần. Nếu ngăn {c.slot} đã mở, cứ bỏ túi vào và đóng nắp.
          </div>
          <div className="grid2">
            <button className="btn btn-outline-green" onClick={poll}>Kiểm tra lại</button>
            {onLeave && c.canCancel && <button className="btn btn-outline-danger" onClick={() => { if (confirm('Đóng phiên ở thùng này? Lệnh chưa được thùng nhận sẽ hủy, túi vẫn ở trên xe để thả thùng khác.')) onLeave(); }}>Chọn thùng khác</button>}
          </div>
        </>
      )}
      <WaitForScale status={c.status} ageSec={c.ageSec} />
      {c.status === 'opened' && (
        <div className="alert-ok" role="status"><b>Ngăn {c.slot} đã mở.</b> Bỏ túi {c.qrCode} vào rồi đóng nắp. Đang chờ thùng gửi kết quả cân.</div>
      )}
      {c.status === 'failed' && <div className="alert-danger" role="alert">{c.label}. Túi vẫn ở trên xe. Hãy kết thúc phiên và chọn thùng khác.</div>}
      {c.status === 'abandoned' && <div className="alert-info">{c.label}. Túi vẫn ở trên xe.</div>}

      {c.status === 'weighed' && r && (
        <section className="card" aria-live="polite">
          <div className="row between"><b>Đã cân xong</b><span className={`pill ${r.reconcile === 'match' ? 'pill-green' : r.reconcile === 'review' ? 'pill-amber' : 'pill-red'}`}>{r.reconcileLabel}</span></div>
          <dl className="kv">
            <dt>Khai báo</dt><dd>≈{kg(r.estimatedGrams)}</dd>
            <dt>Thùng cân</dt><dd>{kg(r.measuredGrams)}</dd>
            <dt>Chênh lệch</dt><dd>{r.deviationPct}%</dd>
            {r.rewardVnd > 0 && <><dt>Thưởng</dt><dd className="ok-text">+{vnd(r.rewardVnd)}</dd></>}
            {r.heldRewardVnd > 0 && <><dt>Đang tạm giữ</dt><dd>{vnd(r.heldRewardVnd)}</dd></>}
          </dl>
          {r.heldRewardVnd > 0 && <span className="xs muted">{r.holdMessage ?? 'Lượt gửi đang chờ ReLoop xem xét.'}</span>}
        </section>
      )}
      <Err e={err} />
      <div className="bottom">
        {!onLeave && <button className="btn btn-green" onClick={onNext}>Về túi đang chở</button>}
        {onLeave && ['weighed', 'failed', 'abandoned'].includes(c.status) && <button className="btn btn-green" onClick={onNext}>Thả túi tiếp theo</button>}
        {onLeave && c.status === 'weighed' && <button className="btn btn-ghost" onClick={onLeave}>Kết thúc phiên</button>}
        {onLeave && c.status === 'opened' && <button className="btn btn-ghost" onClick={onNext}>Thả túi khác trong lúc chờ cân</button>}
      </div>
    </>
  );
}

/** D17 – tóm tắt phiên, chứng từ bàn giao (FR-38). */
function DoneStep({ s, r }: { s: Session; r: CloseResult }) {
  const { nav } = useApp();
  const total = r.rewardVnd;
  return (
    <>
      <div className="center-box" style={{ flex: 0 }}>
        <span className="big-icon" aria-hidden="true">✓</span>
        <b>{r.weighedCount} túi đã cân tại {s.bin.name}</b>
        {total > 0 && <span className="ok-text">+{vnd(total)} thưởng ReLoop</span>}
      </div>
      {r.waitingWeight.length > 0 && <div className="alert-info">Lệnh {r.waitingWeight.join(', ')} đã được thùng nhận và đang chờ kết quả cân. Kết quả sẽ hiện trong Thu nhập.</div>}
      {r.abandonedCommands.length > 0 && <div className="alert-warn">Đã hủy lệnh {r.abandonedCommands.join(', ')} vì thùng chưa nhận. Các túi đó vẫn trên xe, hãy thả ở thùng khác.</div>}
      <div className="bottom">
        <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'd-documents' })}>Xem chứng từ bàn giao</button>
        <button className="btn btn-green" onClick={() => nav.reset({ name: 'd-home' })}>Về trang ReLoop</button>
      </div>
    </>
  );
}
