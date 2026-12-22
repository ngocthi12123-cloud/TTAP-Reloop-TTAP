import { areaDraft, areaInput } from '../../../../driver/src/lib/driverAreas';
import { AreaField, ProgramAreas, useAreas } from './DriverAreas';
import { useEffect, useState } from 'react';
import { api, kg, vnd, type DriverHome as Home, type Eligibility, type Guide } from '../../lib/api';
import type { BagRequest } from './Bags';
import { flush, pending, type FlushReport } from '../../lib/queue';
import { sdk } from '../../lib/sdk';
import { Err, Screen, Spinner, toast, Toggle, useApp, useLoad } from '../../ui';

const CHECK_LABEL: Record<keyof Eligibility['checks'], string> = {
  enrolled: 'Đã được duyệt tham gia', acceptingPins: 'Đang bật nhận pin', hasEmptyTag: 'Còn túi tem trống',
  certValid: 'Chứng nhận an toàn còn hạn', withinLoad: 'Pin trên xe dưới ngưỡng an toàn'
};

/** Tải sẵn hướng dẫn sự cố để xem được khi mất mạng (FR-29, NFR-22). */
export async function cacheGuides() {
  try {
    const r = await api<{ guides: Record<string, Guide> }>('GET', '/reloop/v1/driver/incident-guides');
    await sdk.storage.set('guides', JSON.stringify(r.guides));
  } catch { /* đang mất mạng: dùng bản đã lưu */ }
}

/** Figma R0 – Trang chủ miniapp ReLoop trên TTAP Driver. */
export function DriverHome() {
  const { nav } = useApp();
  const { data: h, err, reload, setData } = useLoad(() => api<Home>('GET', '/reloop/v1/driver/home'), [], 10_000);
  const [queued, setQueued] = useState(0);
  const [shiftBusy, setShiftBusy] = useState(false);
  const bagReq = useLoad(() => api<{ open: BagRequest | null }>('GET', '/reloop/v1/driver/bag-requests').then((r) => r.open).catch(() => null), [], 15_000);
  async function setShift(v: boolean) {
    if (!h || shiftBusy) return;
    setShiftBusy(true);
    try { const e = await api<Eligibility>('PATCH', '/reloop/v1/driver/availability', { acceptingPins: v }); setData({ ...h, eligibility: e }); toast(v ? 'Đã bật nhận pin trong ca này' : 'Đã tắt nhận pin. TTAP không gửi đơn kèm pin cho tới khi bật lại.'); }
    catch (x: any) { toast(x.message); } finally { setShiftBusy(false); }
  }
  const [report, setReport] = useState<FlushReport | null>(null);

  // Đồng bộ lượt quét / sự cố lưu khi mất mạng (FR-28)
  useEffect(() => {
    let alive = true;
    const sync = async () => {
      if ((await pending()).length) {
        const r = await flush();
        if (!alive) return;
        if (r.sent.length || r.dropped.length) { setReport(r); reload(); }
      }
      if (alive) setQueued((await pending()).length);
    };
    cacheGuides(); sync();
    const t = setInterval(sync, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, [reload]);

  if (!h) return <Screen title="ReLoop" back={false}>{err ? <><Err e={err} /><button className="btn btn-green" onClick={reload}>Thử lại</button></> : <Spinner />}</Screen>;
  const st = h.eligibility.programStatus;
  const c = h.carrying;
  const member = st === 'active' || st === 'paused' || st === 'left' || c.bags.length > 0 || h.weekReward > 0 || h.heldReward > 0;
  const loadPct = Math.min(100, Math.round((c.totalGrams / Math.max(1, c.maxGrams)) * 100));
  const overdue = c.bags.filter((b) => b.overdue);
  const soonest = c.bags.filter((b) => !b.overdue && b.hoursLeft != null).sort((a, b) => a.hoursLeft! - b.hoursLeft!)[0];

  return (
    <Screen title="ReLoop · Tài xế" back={false} right={<button className="btn btn-ghost btn-sm" onClick={() => sdk.close()}>Đóng</button>}>
      {queued > 0 && <div className="alert-warn" role="status">{queued} thao tác đang chờ gửi khi có mạng. App tự gửi lại, không cần quét lại.</div>}
      {report && (report.sent.length > 0 || report.dropped.length > 0) && (
        <div className={report.dropped.length ? 'alert-warn' : 'alert-ok'} role="status">
          Đã đồng bộ {report.sent.length} thao tác lưu khi mất mạng.
          {report.sent.filter((s) => s.result?.result === 'rejected').map((s) => <div key={s.item.id}>· {s.item.label}: {s.result.message}</div>)}
          {report.dropped.map((d) => <div key={d.item.id}>· {d.item.label}: {d.message}</div>)}
        </div>
      )}

      {(!st || st === 'enrolled') && (
        <section className="card">
          <b>{st === 'enrolled' ? 'Còn bước làm bài kiểm tra an toàn' : 'Tham gia thu gom pin cũ'}</b>
          <span className="small muted">Nhận túi pin của khách khi đón, thả vào thùng thông minh và nhận thưởng theo khối lượng cân.</span>
          <button className="btn btn-green" onClick={() => nav.go({ name: 'd-enroll' })}>{st === 'enrolled' ? 'Làm bài kiểm tra' : 'Đăng ký tham gia'}</button>
        </section>
      )}
      {st === 'pending_review' && <QuizPending e={h.eligibility} />}
      {st === 'rejected' && <QuizRejected e={h.eligibility} onRetake={async () => { await api('POST', '/reloop/v1/driver/safety-quiz/retake'); nav.go({ name: 'd-enroll' }); }} />}
      {st === 'paused' && <div className="alert-warn">Anh/chị đang tạm dừng nhận pin. Bật lại trong Cài đặt.</div>}
      {st === 'left' && <div className="alert-info">Anh/chị đã rời chương trình. Có thể đăng ký lại bất cứ lúc nào.</div>}

      {st === 'active' && (
        <section className={`card shift ${h.eligibility.checks.acceptingPins ? 'on' : ''}`} aria-label="Nhận pin trong ca này">
          <div className="row between">
            <span className="grow"><b>Nhận pin trong ca này</b>
              <span className="xs muted">{h.eligibility.checks.acceptingPins
                ? (h.eligibility.eligible ? `Còn ${h.eligibility.emptyTags} túi trống · túi đầy thì gạt tắt` : `${h.eligibility.reason ?? 'Chưa đủ điều kiện'}`)
                : 'Đang tắt · chỉ nhận chuyến thường'}</span>
            </span>
            <Toggle label="Nhận pin trong ca này" checked={h.eligibility.checks.acceptingPins} onChange={setShift} />
          </div>
        </section>
      )}

      {bagReq.data?.status === 'ready' ? (
        <button className="card list-item task bag-ready" onClick={() => nav.go({ name: 'd-bags' })}>
          <span aria-hidden="true" style={{ fontSize: 22 }}>📦</span>
          <span className="grow"><b>{bagReq.data.approvedQty} túi đã sẵn sàng</b><span className="xs muted">{bagReq.data.point.name} · bấm để xem đường đi</span></span>
          <span aria-hidden="true">›</span>
        </button>
      ) : bagReq.data?.status === 'pending' ? (
        <button className="card list-item task" onClick={() => nav.go({ name: 'd-bags' })}>
          <span aria-hidden="true" style={{ fontSize: 22 }}>⏳</span>
          <span className="grow"><b>Yêu cầu {bagReq.data.code} đang chờ duyệt</b><span className="xs muted">{bagReq.data.quantity} túi · {bagReq.data.point.name}</span></span>
          <span aria-hidden="true">›</span>
        </button>
      ) : (st === 'active' || st === 'paused') && h.eligibility.emptyTags <= 2 && (
        <div className="alert-warn row between gap8">
          <span>{h.eligibility.emptyTags === 0 ? 'Đã hết túi trống.' : `Chỉ còn ${h.eligibility.emptyTags} túi trống.`} Yêu cầu cấp thêm để tiếp tục nhận pin.</span>
          <button className="btn btn-sm btn-green" onClick={() => nav.go({ name: 'd-bags' })}>Yêu cầu túi</button>
        </div>
      )}

      {/* Chưa được duyệt tham gia: chỉ hiện hướng dẫn an toàn, ẩn túi tem / thưởng / thả pin */}
      {!member && (
        <div className="icon-grid">
          <button onClick={() => nav.go({ name: 'd-safety' })}><span aria-hidden="true">🛡️</span>Hướng dẫn an toàn</button>
        </div>
      )}
      {member && (<>
      <section className="hero">
        <span className="xs hero-sub">Thưởng ReLoop tuần này</span>
        <b className="hero-num">{vnd(h.weekReward)}</b>
        {h.heldReward > 0 && <span className="xs hero-sub">{vnd(h.heldReward)} đang chờ xem xét</span>}
        <button className="btn btn-lime" onClick={() => nav.go({ name: 'd-earnings' })}>Xem thu nhập ReLoop</button>
      </section>

      {h.waitingPickup.length > 0 && (
        <>
          <p className="section-title">Cần kiểm tra khi đón khách</p>
          {h.waitingPickup.map((w) => (
            <button key={w.id} className="card list-item task" onClick={() => nav.go({ name: 'd-check', submissionId: w.id })}>
              <span className="dot-red" aria-label="Chưa xử lý" />
              <span className="grow"><b>Khai báo pin {w.code}</b><span className="xs muted">Đối chiếu với túi khách đưa, rồi quét tem túi</span></span>
              <span aria-hidden="true">›</span>
            </button>
          ))}
        </>
      )}

      <section className="card">
        <div className="row between"><b>Túi đang chở · {c.bags.length}</b><span className="xs muted">{kg(c.totalGrams)} / {kg(c.maxGrams)}</span></div>
        <div className={`bar ${loadPct >= 100 ? 'full' : loadPct >= 80 ? 'warn' : ''}`} role="progressbar" aria-valuenow={loadPct} aria-valuemin={0} aria-valuemax={100} aria-label="Tải pin trên xe"><i style={{ width: `${loadPct}%` }} /></div>
        {overdue.length > 0 && <div className="alert-danger">{overdue.length} túi đã quá {c.holdHours} giờ giữ trên xe. Hãy thả vào thùng ngay.</div>}
        {!overdue.length && soonest && <span className="xs muted">Túi {soonest.qrCode} cần thả trong {soonest.hoursLeft} giờ nữa</span>}
        <button className="btn btn-green" onClick={() => nav.go({ name: 'd-deposit', nearby: true })}>Tìm thùng gần nhất</button>
        {c.bags.length > 0 && <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'd-deposit' })}>Túi đang chở · Thả pin vào thùng</button>}
      </section>

      <div className="icon-grid">
        <button onClick={() => nav.go({ name: 'd-tags' })}><span aria-hidden="true">🏷️</span>Túi tem ({h.eligibility.emptyTags} trống)</button>
        <button onClick={() => nav.go({ name: 'd-bags' })}><span aria-hidden="true">📦</span>Yêu cầu túi</button>
        <button onClick={() => nav.go({ name: 'd-incident' })}><span aria-hidden="true">⚠️</span>Báo sự cố</button>
        <button onClick={() => nav.go({ name: 'd-documents' })}><span aria-hidden="true">📄</span>Chứng từ</button>
        <button onClick={() => nav.go({ name: 'complaints' })}><span aria-hidden="true">💬</span>Khiếu nại</button>
        <button onClick={() => nav.go({ name: 'd-safety' })}><span aria-hidden="true">🛡️</span>An toàn</button>
        <button onClick={() => nav.go({ name: 'd-settings' })}><span aria-hidden="true">⚙️</span>Cài đặt</button>
      </div>
      </>)}

      {!!st && st !== 'left' && <ProgramAreas />}
      {member && (
        <section className="card">
          <div className="row between"><b>Điều kiện nhận pin</b><span className={`pill ${h.eligibility.eligible ? 'pill-green' : 'pill-amber'}`}>{h.eligibility.eligible ? 'Đủ điều kiện' : 'Chưa đủ'}</span></div>
          {(Object.keys(CHECK_LABEL) as (keyof Eligibility['checks'])[]).map((k) => (
            <span key={k} className="small"><span aria-hidden="true">{h.eligibility.checks[k] ? '✅' : '⛔'}</span> {CHECK_LABEL[k]}{!h.eligibility.checks[k] ? ' — chưa đạt' : ''}</span>
          ))}
        </section>
      )}
    </Screen>
  );
}

/** FR-14, 15 – Đăng ký tham gia và bài kiểm tra an toàn. */
export function Enroll() {
  const { nav } = useApp();
  const areas = useAreas();
  const elig = useLoad(() => api<Eligibility>('GET', '/reloop/v1/driver/eligibility'));
  const [step, setStep] = useState<'form' | 'quiz' | 'result'>('form');
  const [vehicle, setVehicle] = useState<'bike' | 'car'>('bike');
  const [draft, setDraft] = useState(() => areaDraft());
  const selection = areaInput(draft, areas.data?.areas.map(a => a.name));
  const [quiz, setQuiz] = useState<{ index: number; question: string; options: string[] }[] | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<{ passed: boolean; score: number; total: number; passScore: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (elig.data?.programStatus === 'enrolled') startQuiz(); }, [elig.data]); // eslint-disable-line

  async function startQuiz() {
    const q = await api<{ questions: { index: number; question: string; options: string[] }[] }>('GET', '/reloop/v1/driver/safety-quiz');
    setQuiz(q.questions); setAnswers(q.questions.map(() => -1)); setStep('quiz');
  }
  async function enroll() {
    if (busy || !selection.valid) return;
    setBusy(true); setErr(null);
    try { await api('POST', '/reloop/v1/driver/enrollment', { vehicleType: vehicle, areas: selection.values }); await startQuiz(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function submitQuiz() {
    setBusy(true); setErr(null);
    try { setResult(await api('POST', '/reloop/v1/driver/safety-quiz', { answers })); setStep('result'); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Screen title={step === 'form' ? 'Đăng ký ReLoop' : step === 'quiz' ? 'Bài kiểm tra an toàn' : 'Kết quả'}>
      {step === 'form' && (
        <>
          <fieldset className="plain"><legend className="label">Loại xe</legend>
            <label className="radio"><input type="radio" checked={vehicle === 'bike'} onChange={() => setVehicle('bike')} />Xe máy</label>
            <label className="radio"><input type="radio" checked={vehicle === 'car'} onChange={() => setVehicle('car')} />Ô tô</label>
          </fieldset>
          <AreaField draft={draft} info={areas} onChange={setDraft} busy={busy} />
          <div className="alert-info">Sau khi đăng ký, làm bài kiểm tra <b>10 câu</b> về an toàn pin. Bài nộp được gửi ReLoop: đúng từ <b>8/10</b> câu thì được duyệt tham gia, dưới mức thì làm lại.</div>
          <Err e={err} />
          <div className="bottom"><button className="btn btn-green" disabled={busy || !selection.valid} onClick={enroll}>Tiếp tục</button></div>
        </>
      )}
      {step === 'quiz' && quiz && (
        <>
          <div className="alert-info">Trả lời đủ {quiz.length} câu. Cần đúng từ 8 câu để được duyệt. Đã trả lời {answers.filter((x) => x >= 0).length}/{quiz.length}.</div>
          {quiz.map((q) => (
            <fieldset key={q.index} className="plain card">
              <legend className="label">Câu {q.index + 1}. {q.question}</legend>
              {q.options.map((o, i) => (
                <label key={i} className="radio"><input type="radio" name={`q${q.index}`} checked={answers[q.index] === i} onChange={() => setAnswers(answers.map((a, j) => (j === q.index ? i : a)))} />{o}</label>
              ))}
            </fieldset>
          ))}
          <Err e={err} />
          <div className="bottom"><button className="btn btn-green" disabled={busy || answers.includes(-1)} onClick={submitQuiz}>Nộp bài</button></div>
        </>
      )}
      {step === 'result' && result && (
        <div className="center-box">
          <span className={`big-icon ${result.passed ? '' : 'amber'}`} aria-hidden="true">{result.passed ? '✓' : '!'}</span>
          <b>{result.score}/{result.total} câu đúng</b>
          <p className="small muted">{result.message}</p>
          <span className="small">Hồ sơ đang chờ ReLoop duyệt. Kết quả được báo trong TTAP Driver.</span>
          {!result.passed && <button className="btn btn-outline-green btn-block" onClick={() => nav.go({ name: 'd-safety' })}>Đọc hướng dẫn an toàn</button>}
          <button className="btn btn-green btn-block" onClick={() => nav.reset({ name: 'd-home' })}>Về trang ReLoop</button>
        </div>
      )}
    </Screen>
  );
}

/** FR-20, 21 – Bật/tắt nhận pin trong ca, tạm dừng hoặc rời chương trình. */
export function DriverSettings() {
  const { data: e, err, setData } = useLoad(() => api<Eligibility>('GET', '/reloop/v1/driver/eligibility'));
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState<string | null>(null);
  async function patch(body: object, ask?: string) {
    if (ask && !confirm(ask)) return;
    setBusy(true); setE2(null);
    try { setData(await api<Eligibility>('PATCH', '/reloop/v1/driver/availability', body)); toast('Đã cập nhật'); }
    catch (x: any) { setE2(x.message); } finally { setBusy(false); }
  }
  if (!e) return <Screen title="Cài đặt ReLoop">{err ? <Err e={err} /> : <Spinner />}</Screen>;
  const active = e.programStatus === 'active';
  return (
    <Screen title="Cài đặt ReLoop">
      <section className="card">
        <div className="row between">
          <span className="grow"><b>Nhận pin trong ca này</b><span className="xs muted">Tắt khi xe đã đầy hoặc chở khách đường dài</span></span>
          <Toggle label="Nhận pin trong ca này" checked={e.checks.acceptingPins} onChange={(v) => active && !busy && patch({ acceptingPins: v })} />
        </div>
        {!active && <span className="xs muted">Chỉ bật được khi đang tham gia chương trình.</span>}
      </section>
      <section className="card">
        <b>Tham gia chương trình</b>
        <span className="small muted">Trạng thái: {({ active: 'Đang tham gia', paused: 'Tạm dừng', pending_review: 'Chờ duyệt', enrolled: 'Chưa làm bài kiểm tra', rejected: 'Chưa được duyệt, làm lại bài kiểm tra', left: 'Đã rời' } as Record<string, string>)[e.programStatus ?? ''] ?? 'Chưa đăng ký'}</span>
        {e.certExpiresAt && <span className="xs muted">Chứng nhận an toàn hết hạn {new Date(e.certExpiresAt).toLocaleDateString('vi-VN')}</span>}
        {active && <button className="btn btn-outline-green" disabled={busy} onClick={() => patch({ program: 'pause' }, 'Tạm dừng nhận pin? Cần thả hết túi đang chở trước.')}>Tạm dừng</button>}
        {e.programStatus === 'paused' && <button className="btn btn-green" disabled={busy} onClick={() => patch({ program: 'resume' })}>Tham gia lại</button>}
        {(active || e.programStatus === 'paused') && <button className="btn btn-outline-danger" disabled={busy} onClick={() => patch({ program: 'leave' }, 'Rời chương trình ReLoop? Có thể đăng ký lại sau.')}>Rời chương trình</button>}
      </section>
      <Err e={e2} />
    </Screen>
  );
}

/** Hướng dẫn an toàn pin (xem được khi mất mạng). */
export function Safety() {
  const [guides, setGuides] = useState<Record<string, Guide> | null>(null);
  useEffect(() => { cacheGuides().then(() => sdk.storage.get('guides')).then((g) => g && setGuides(JSON.parse(g))); }, []);
  return (
    <Screen title="An toàn khi chở pin">
      <section className="card">
        <b>Trước khi nhận túi</b>
        <ul className="list small"><li>Pin đã dán băng keo hai cực</li><li>Không nhận pin phồng, rò rỉ, ắc quy, pin xe điện</li><li>Đếm đúng số viên theo khai báo của khách</li></ul>
      </section>
      <section className="card">
        <b>Khi chở</b>
        <ul className="list small"><li>Để túi trong hộp kín, tránh nắng trực tiếp</li><li>Không để chung với đồ ăn, hành lý khách</li><li>Thả vào thùng trong thời hạn app báo</li></ul>
      </section>
      {guides && Object.entries(guides).map(([k, g]) => (
        <details key={k} className="faq"><summary>{g.title}</summary><ol className="list small">{g.steps.map((s) => <li key={s}>{s}</li>)}</ol></details>
      ))}
    </Screen>
  );
}

/** Đã nộp bài, chờ ReLoop duyệt: hiện điểm và mức đạt. */
function QuizPending({ e }: { e: Eligibility }) {
  const q = e.quiz;
  const ok = q?.score != null && q.score >= q.passScore;
  return (
    <section className={ok ? 'alert-info' : 'alert-warn'} role="status">
      <b>Đã nộp bài kiểm tra{q?.score != null ? `: đúng ${q.score}/${q.total ?? 10} câu` : ''}</b>
      <div className="small">{ok
        ? 'Đạt yêu cầu. Hồ sơ đang chờ ReLoop duyệt; được duyệt thì anh/chị yêu cầu cấp túi tem và bật nhận pin.'
        : `Chưa đạt mức ${q?.passScore ?? 8}/${q?.total ?? 10}. ReLoop sẽ phản hồi; khi bị từ chối, anh/chị đọc lại hướng dẫn an toàn rồi làm lại.`}</div>
    </section>
  );
}

/** Bị từ chối: lý do của quản trị, các câu sai, làm lại bài. */
function QuizRejected({ e, onRetake }: { e: Eligibility; onRetake: () => Promise<void> }) {
  const { nav } = useApp();
  const q = e.quiz;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="card" role="alert">
      <b>Hồ sơ ReLoop chưa được duyệt</b>
      {q?.score != null && <span className="small">Bài kiểm tra: đúng {q.score}/{q.total ?? 10} câu (cần {q.passScore}/{q.total ?? 10}).</span>}
      {q?.wrong.length ? <span className="small">Câu trả lời sai: {q.wrong.join(', ')}.</span> : null}
      {q?.reviewNote && <div className="alert-warn small">ReLoop: {q.reviewNote}</div>}
      <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'd-safety' })}>Đọc hướng dẫn an toàn</button>
      <button className="btn btn-green" disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { await onRetake(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } }}>Làm lại bài kiểm tra</button>
      <Err e={err} />
    </section>
  );
}
