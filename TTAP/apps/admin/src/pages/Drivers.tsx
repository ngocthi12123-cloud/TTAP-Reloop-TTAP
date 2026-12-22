import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, dt, who } from '../api';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad, type Tone } from '../ui';

type Driver = {
  driverId: string; externalDriverId: string; accountStatus: string; lockedUntil: string | null; vehicleType: string; areas: string[]; status: string;
  quizScore: number | null; quizTotal: number | null; quizSubmittedAt: string | null; reviewNote: string | null; reviewedAt: string | null;
  certExpiresAt: string | null; acceptingPins: boolean; updatedAt: string; emptyTags: number;
};
type QuizItem = { index: number; question: string; options: string[]; chosen: number; correct: number; isCorrect: boolean };
type BagReq = {
  id: string; code: string; quantity: number; approvedQty: number | null; note: string | null; status: string; statusLabel: string; rejectReason: string | null;
  readyUntil: string | null; batchCode: string | null; activated: number; emptyTags: number; externalDriverId: string; createdAt: string; reviewedAt: string | null;
  collectedAt: string | null; point: { id: string; name: string; address: string; openHours: string };
};
type Batch = { code: string; issuePoint: string; issuedAt: string; externalDriverId: string; driverId: string; total: number; empty: number; issued: number };
const ST: Record<string, [string, Tone]> = { pending_review: ['Chờ duyệt', 'amber'], active: ['Đang tham gia', 'green'], paused: ['Tạm dừng', 'gray'], enrolled: ['Chưa làm bài', 'blue'], rejected: ['Từ chối', 'red'], left: ['Đã rời', 'gray'] };

/** Figma A2 / A3 – duyệt tài xế (FR-16), cấp và in lô tem QR (FR-17, 53). */
export function Drivers() {
  const [status, setStatus] = useState<string>('pending_review');
  const list = useLoad(() => api<{ drivers: Driver[]; quizPassScore: number }>('GET', `/drivers${status === 'all' ? '' : `?status=${status}`}`), [status]);
  const drivers = { ...list, data: list.data?.drivers ?? null };
  const pass = list.data?.quizPassScore ?? 8;
  const batches = useLoad(() => api<{ batches: Batch[] }>('GET', '/tag-batches').then((r) => r.batches));
  const [review, setReview] = useState<Driver | null>(null);
  const [issue, setIssue] = useState<Driver | null>(null);
  const [print, setPrint] = useState<string | null>(null);

  return (
    <Page title="Tài xế & lô tem" sub="Duyệt tài xế tham gia ReLoop theo bài kiểm tra an toàn, duyệt yêu cầu cấp túi, cấp túi tem QR">
      <BagRequests onIssued={(code) => { batches.reload(); drivers.reload(); setPrint(code); }} />
      <h2 style={{ marginTop: 8 }}>Hồ sơ tham gia ReLoop</h2>
      <p className="muted" style={{ margin: 0 }}>Tài xế làm bài kiểm tra an toàn 10 câu. Đúng từ <b>{pass}/10</b> câu thì duyệt; dưới mức thì từ chối kèm lý do, tài xế đọc lại hướng dẫn và làm lại.</p>
      <Tabs value={status} onChange={setStatus} items={[
        { id: 'pending_review', label: 'Chờ duyệt' }, { id: 'active', label: 'Đang tham gia' }, { id: 'paused', label: 'Tạm dừng' },
        { id: 'enrolled', label: 'Chưa làm bài' }, { id: 'rejected', label: 'Từ chối' }, { id: 'all', label: 'Tất cả' }
      ]} />
      {!drivers.data ? (drivers.err ? <Err e={drivers.err} /> : <Spinner />) : drivers.data.length === 0 ? <Empty>Không có hồ sơ nào ở mục này.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Tài xế</th><th>Xe · khu vực</th><th>Trạng thái</th><th>Bài kiểm tra</th><th>Chứng nhận</th><th>Nhận pin</th><th className="num">Túi trống</th><th></th></tr></thead>
          <tbody>{drivers.data.map((d) => (
            <tr key={d.driverId}>
              <td><b className="mono">{who(d.externalDriverId)}</b>{d.accountStatus === 'locked' && <div><Badge tone="red">Khóa ReLoop{d.lockedUntil ? ` tới ${dt(d.lockedUntil)}` : ''}</Badge></div>}</td>
              <td>{d.vehicleType === 'bike' ? 'Xe máy' : 'Ô tô'} · {d.areas.join(', ')}</td>
              <td><Badge tone={ST[d.status]?.[1]}>{ST[d.status]?.[0] ?? d.status}</Badge></td>
              <td><QuizScore d={d} pass={pass} />{d.status === 'rejected' && d.reviewNote && <div className="xs muted">{d.reviewNote}</div>}</td>
              <td>{d.certExpiresAt ? `đến ${new Date(d.certExpiresAt).toLocaleDateString('vi-VN')}` : '—'}</td>
              <td>{d.status === 'active' ? (d.acceptingPins ? <Badge tone="green">Bật</Badge> : <Badge>Tắt</Badge>) : '—'}</td>
              <td className="num">{d.emptyTags}</td>
              <td className="num">
                {d.status === 'pending_review' && <button className="btn sm" onClick={() => setReview(d)}>Xem bài & duyệt</button>}
                {d.status === 'active' && <button className="btn outline sm" onClick={() => setIssue(d)}>Cấp lô tem</button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <h2 style={{ marginTop: 8 }}>Lô tem đã cấp</h2>
      {!batches.data ? <Spinner /> : batches.data.length === 0 ? <Empty>Chưa cấp lô nào.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Mã lô</th><th>Tài xế</th><th>Điểm cấp</th><th>Ngày cấp</th><th className="num">Tổng</th><th className="num">Trống</th><th className="num">Chưa kích hoạt</th><th></th></tr></thead>
          <tbody>{batches.data.map((b) => (
            <tr key={b.code}><td className="mono">{b.code}</td><td>{who(b.externalDriverId)}</td><td>{b.issuePoint}</td><td>{dt(b.issuedAt)}</td>
              <td className="num">{b.total}</td><td className="num">{b.empty}</td><td className="num">{b.issued}</td>
              <td className="num"><button className="btn outline sm" onClick={() => setPrint(b.code)}>In tem</button></td></tr>
          ))}</tbody>
        </table></div>
      )}

      {review && <ReviewModal d={review} pass={pass} onClose={() => setReview(null)} onDone={() => { setReview(null); drivers.reload(); }} />}
      {issue && <IssueModal d={issue} onClose={() => setIssue(null)} onDone={(code) => { setIssue(null); batches.reload(); drivers.reload(); setPrint(code); }} />}
      {print && <PrintModal code={print} onClose={() => setPrint(null)} />}
    </Page>
  );
}

function QuizScore({ d, pass }: { d: Driver; pass: number }) {
  if (d.quizScore == null) return <span className="muted">Chưa làm</span>;
  const ok = d.quizScore >= pass;
  return <Badge tone={ok ? 'green' : 'red'}>{d.quizScore}/{d.quizTotal ?? 10} · {ok ? 'Đạt' : 'Chưa đạt'}</Badge>;
}

/** Xem bài làm từng câu rồi duyệt (đủ điểm) hoặc từ chối (bắt buộc ghi lý do). */
function ReviewModal({ d, pass, onClose, onDone }: { d: Driver; pass: number; onClose: () => void; onDone: () => void }) {
  const quiz = useLoad(() => api<{ score: number | null; total: number; passScore: number; submittedAt: string | null; items: QuizItem[] }>('GET', `/drivers/${d.driverId}/quiz`), [d.driverId]);
  const score = d.quizScore ?? 0; const total = d.quizTotal ?? 10;
  const ok = score >= pass;
  const [note, setNote] = useState(ok ? '' : `Bài kiểm tra an toàn đúng ${score}/${total} câu, chưa đạt ${pass}/${total}. Đọc lại hướng dẫn an toàn rồi làm lại.`);
  const a = useAction();
  const decide = (decision: 'approve' | 'reject') => a.run(() => api('POST', `/drivers/${d.driverId}/review`, { decision, note: note.trim() || undefined })).then((r) => r && onDone());
  return (
    <Modal wide title={`Duyệt tham gia ReLoop · ${who(d.externalDriverId)}`} onClose={onClose}>
      <div className="row between">
        <span>{d.vehicleType === 'bike' ? 'Xe máy' : 'Ô tô'} · khu vực {d.areas.join(', ')} · nộp bài {dt(d.quizSubmittedAt)}</span>
        <QuizScore d={d} pass={pass} />
      </div>
      <div className={ok ? 'note-ok' : 'note-bad'}>
        {ok ? `Đúng ${score}/${total} câu, đạt mức ${pass}/${total}: có thể duyệt.` : `Đúng ${score}/${total} câu, dưới mức ${pass}/${total}: không duyệt được, hãy từ chối để tài xế làm lại.`}
      </div>
      {!quiz.data ? (quiz.err ? <Err e={quiz.err} /> : <Spinner />) : (
        <ol className="quiz-review">
          {quiz.data.items.map((q) => (
            <li key={q.index} className={q.isCorrect ? 'ok' : 'bad'}>
              <div className="row between gap8"><b>Câu {q.index + 1}. {q.question}</b><Badge tone={q.isCorrect ? 'green' : 'red'}>{q.isCorrect ? 'Đúng' : 'Sai'}</Badge></div>
              <div className="xs">Tài xế chọn: {q.options[q.chosen] ?? '—'}</div>
              {!q.isCorrect && <div className="xs ok">Đáp án đúng: {q.options[q.correct]}</div>}
            </li>
          ))}
        </ol>
      )}
      <Field label="Lý do từ chối (gửi cho tài xế)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: Sai câu 1, 2 về pin phồng và túi nóng. Đọc lại hướng dẫn an toàn rồi làm lại." /></Field>
      <Err e={a.err} />
      <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
        <button className={`btn ${ok ? 'outline' : ''}`} disabled={a.busy || note.trim().length < 3} onClick={() => decide('reject')}>Từ chối · cho làm lại</button>
        <button className={`btn ${ok ? '' : 'outline'}`} disabled={a.busy || !ok} title={ok ? undefined : `Cần đúng ít nhất ${pass}/${total} câu`} onClick={() => decide('approve')}>Duyệt · cho tham gia</button>
      </div>
    </Modal>
  );
}

function IssueModal({ d, onClose, onDone }: { d: Driver; onClose: () => void; onDone: (code: string) => void }) {
  const [count, setCount] = useState(10);
  const [point, setPoint] = useState('Bình Thạnh');
  const a = useAction();
  return (
    <Modal title={`Cấp lô tem cho ${who(d.externalDriverId)}`} onClose={onClose}>
      <div className="grid2">
        <Field label="Số túi (1–50)"><input className="input" type="number" min={1} max={50} value={count} onChange={(e) => setCount(Number(e.target.value))} /></Field>
        <Field label="Điểm cấp phát"><input className="input" value={point} onChange={(e) => setPoint(e.target.value)} /></Field>
      </div>
      <p className="xs muted">Tem ở trạng thái "Chưa kích hoạt" cho tới khi tài xế quét kích hoạt trong miniapp.</p>
      <Err e={a.err} />
      <button className="btn" disabled={a.busy || count < 1 || count > 50 || point.length < 2}
        onClick={() => a.run(() => api<{ batchCode: string }>('POST', '/tag-batches', { driverId: d.driverId, count, issuePoint: point })).then((r) => r && onDone(r.batchCode))}>Cấp {count} túi</button>
    </Modal>
  );
}

function PrintModal({ code, onClose }: { code: string; onClose: () => void }) {
  const [imgs, setImgs] = useState<{ code: string; url: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ qrCodes: string[] }>('GET', `/tag-batches/${code}/print`)
      .then(async (r) => setImgs(await Promise.all(r.qrCodes.map(async (c) => ({ code: c, url: await QRCode.toDataURL(c, { margin: 1, width: 240 }) })))))
      .catch((e) => setErr(e.message));
  }, [code]);
  return (
    <Modal title={`In tem lô ${code}`} onClose={onClose} wide>
      <Err e={err} />
      {!imgs ? <Spinner /> : <div className="qr-grid">{imgs.map((i) => <div key={i.code} className="qr-cell"><img src={i.url} alt={`Mã QR ${i.code}`} /><b className="mono">{i.code}</b><span className="xs muted">ReLoop · lô {code}</span></div>)}</div>}
      <div className="row gap8 no-print" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => window.print()}>In</button></div>
    </Modal>
  );
}

const BAG_TONE: Record<string, Tone> = { pending: 'amber', ready: 'blue', collected: 'green', rejected: 'red', cancelled: 'gray' };

/** Tài xế gửi yêu cầu cấp túi trong miniapp: duyệt → tạo lô tem tại điểm cấp tài xế chọn; tài xế đến lấy và quét kích hoạt. */
function BagRequests({ onIssued }: { onIssued: (batchCode: string) => void }) {
  const [status, setStatus] = useState<string>('pending');
  const list = useLoad(() => api<{ requests: BagReq[]; counts: Record<string, number> }>('GET', `/bag-requests?status=${status}`), [status], 15_000);
  const [approve, setApprove] = useState<BagReq | null>(null);
  const [reject, setReject] = useState<BagReq | null>(null);
  const a = useAction();
  const c = list.data?.counts ?? {};
  return (
    <>
      <h2>Yêu cầu cấp túi</h2>
      <Tabs value={status} onChange={setStatus} items={[
        { id: 'pending', label: `Chờ duyệt${c.pending ? ` (${c.pending})` : ''}` }, { id: 'ready', label: `Chờ đến lấy${c.ready ? ` (${c.ready})` : ''}` },
        { id: 'collected', label: 'Đã nhận túi' }, { id: 'rejected', label: 'Từ chối' }, { id: 'all', label: 'Tất cả' }
      ]} />
      {!list.data ? (list.err ? <Err e={list.err} /> : <Spinner />) : list.data.requests.length === 0 ? <Empty>Không có yêu cầu nào ở mục này.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Mã</th><th>Tài xế</th><th className="num">Số túi</th><th className="num">Túi trống</th><th>Điểm lấy</th><th>Gửi lúc</th><th>Trạng thái</th><th></th></tr></thead>
          <tbody>{list.data.requests.map((r) => (
            <tr key={r.id}>
              <td className="mono">{r.code}</td>
              <td><b className="mono">{who(r.externalDriverId)}</b>{r.note && <div className="xs muted">“{r.note}”</div>}</td>
              <td className="num">{r.approvedQty ?? r.quantity}{r.approvedQty && r.approvedQty !== r.quantity ? <div className="xs muted">xin {r.quantity}</div> : null}</td>
              <td className="num">{r.emptyTags}</td>
              <td>{r.point.name}<div className="xs muted">{r.point.address}</div></td>
              <td>{dt(r.createdAt)}</td>
              <td><Badge tone={BAG_TONE[r.status]}>{r.statusLabel}</Badge>
                {r.status === 'ready' && <div className="xs muted">Lô {r.batchCode} · kích hoạt {r.activated}/{r.approvedQty}{r.readyUntil ? ` · hạn ${new Date(r.readyUntil).toLocaleDateString('vi-VN')}` : ''}</div>}
                {r.rejectReason && <div className="xs muted">{r.rejectReason}</div>}</td>
              <td className="num">
                {r.status === 'pending' && <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn outline sm" onClick={() => setReject(r)}>Từ chối</button>
                  <button className="btn sm" onClick={() => setApprove(r)}>Duyệt & cấp lô</button></div>}
                {r.status === 'ready' && <button className="btn outline sm" disabled={a.busy} onClick={() => a.run(() => api('POST', `/bag-requests/${r.id}/handed`)).then((x) => x && list.reload())}>Đã giao túi</button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Err e={a.err} />
      {approve && <ApproveBags r={approve} onClose={() => setApprove(null)} onDone={(code) => { setApprove(null); list.reload(); onIssued(code); }} />}
      {reject && <RejectBags r={reject} onClose={() => setReject(null)} onDone={() => { setReject(null); list.reload(); }} />}
    </>
  );
}

function ApproveBags({ r, onClose, onDone }: { r: BagReq; onClose: () => void; onDone: (batchCode: string) => void }) {
  const [qty, setQty] = useState(r.quantity);
  const [days, setDays] = useState(3);
  const a = useAction();
  return (
    <Modal title={`Duyệt ${r.code} · ${who(r.externalDriverId)}`} onClose={onClose}>
      <p>Tài xế còn <b>{r.emptyTags}</b> túi trống, xin <b>{r.quantity}</b> túi, lấy tại <b>{r.point.name}</b> ({r.point.address}, mở {r.point.openHours}).</p>
      {r.note && <p className="muted">Ghi chú của tài xế: “{r.note}”</p>}
      <div className="grid2">
        <Field label="Số túi cấp (1–50)"><input className="input" type="number" min={1} max={50} value={qty} onChange={(e) => setQty(Number(e.target.value))} /></Field>
        <Field label="Hạn đến lấy (ngày)"><input className="input" type="number" min={1} max={14} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
      </div>
      <p className="xs muted">Duyệt sẽ tạo lô tem ngay. In tem, dán vào túi rồi để sẵn tại điểm cấp; tài xế được báo và xem được đường đi trong miniapp.</p>
      <Err e={a.err} />
      <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" disabled={a.busy || qty < 1 || qty > 50}
          onClick={() => a.run(() => api<{ batchCode: string }>('POST', `/bag-requests/${r.id}/approve`, { quantity: qty, readyDays: days })).then((x) => x && onDone(x.batchCode))}>Duyệt · cấp {qty} túi</button>
      </div>
    </Modal>
  );
}

function RejectBags({ r, onClose, onDone }: { r: BagReq; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const a = useAction();
  return (
    <Modal title={`Từ chối ${r.code}`} onClose={onClose}>
      <Field label="Lý do (tài xế sẽ thấy)"><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: Anh còn 3 túi trống, dùng hết rồi yêu cầu lại" /></Field>
      <Err e={a.err} />
      <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" disabled={a.busy || reason.trim().length < 3} onClick={() => a.run(() => api('POST', `/bag-requests/${r.id}/reject`, { reason })).then((x) => x && onDone())}>Từ chối yêu cầu</button>
      </div>
    </Modal>
  );
}
