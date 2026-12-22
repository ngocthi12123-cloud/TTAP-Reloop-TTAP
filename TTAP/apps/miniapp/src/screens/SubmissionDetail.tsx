import { api, dt, kg, type SubmissionFull, type Me } from '../lib/api';
import { Err, Pill, Screen, Spinner, toast, useApp, useLoad } from '../ui';
import { HeldCard } from './Notice';

const STEPS = [
  { key: 'waiting_driver', label: 'Chờ tài xế nhận', note: 'Tài xế đối chiếu khai báo khi đón bạn' },
  { key: 'picked_up', label: 'Tài xế đã nhận pin', note: 'Túi đã được quét tem' },
  { key: 'deposited', label: 'Đã thả vào thùng', note: 'Thùng cân và đối chiếu với khai báo' },
  { key: 'completed', label: 'Đã cộng điểm Eco', note: 'Điểm theo khối lượng thùng cân' }
];
const SELF_STEPS = [
  { key: 'dropping', label: 'Bạn tự mang đến thùng', note: 'Quét mã thùng để mở ngăn' },
  { key: 'deposited', label: 'Đã bỏ vào thùng', note: 'Thùng cân và đối chiếu với khai báo' },
  { key: 'completed', label: 'Đã cộng điểm Eco', note: 'Điểm theo khối lượng thùng cân' }
];
const CAN_COMPLAIN = ['deposited', 'completed', 'on_hold', 'not_credited', 'rejected'];

/** M8 – theo dõi lượt gửi (FR-11–13, 27, 37–41); sửa/hủy khi chưa quét túi; xem chứng từ, khiếu nại. */
export function SubmissionDetail({ id }: { id: string }) {
  const { nav } = useApp();
  const { data: s, err, setData } = useLoad(() => api<SubmissionFull>('GET', `/reloop/v1/submissions/${id}`), [id], 5000);

  async function nextSubmission() {
    try {
      const me = await api<Me>('GET', '/reloop/v1/me');
      nav.go({ name: 'declare', submissionId: me.openSubmissionId ?? undefined });
    } catch (e: any) { toast(e.message); }
  }

  async function cancel() {
    if (!confirm('Hủy lượt gửi này? Tài xế sẽ không đến nhận pin nữa.')) return;
    try { setData(await api<SubmissionFull>('POST', `/reloop/v1/submissions/${id}/cancel`)); toast('Đã hủy lượt gửi'); } catch (e: any) { toast(e.message); }
  }

  if (!s) return <Screen title="Lượt gửi">{err ? <Err e={err} /> : <Spinner />}</Screen>;
  const flowStatus = s.status === 'on_hold' || s.status === 'not_credited' ? 'deposited' : s.status;
  const steps = s.selfDrop ? SELF_STEPS : STEPS;
  const idx = steps.map((x) => x.key).indexOf(flowStatus);

  return (
    <Screen title={s.code}>
      <section className="card">
        <div className="row between"><span className="xs muted">{dt(s.createdAt)}</span><Pill status={s.status} label={s.statusLabel} /></div>
        <b>{s.items.map((i) => `${i.quantity} ${i.typeName.replace('Pin ', 'pin ')}`).join(', ')}</b>
        <dl className="kv">
          <dt>Khai báo</dt><dd>≈{kg(s.estimatedGrams)} · dự kiến +{s.estimatedPoints} điểm</dd>
          {s.measuredGrams != null && <><dt>Thùng cân</dt><dd>{kg(s.measuredGrams)}{s.deviationPct != null ? ` (lệch ${s.deviationPct}%)` : ''}</dd></>}
          {s.reconcileLabel && <><dt>Đối chiếu</dt><dd>{s.reconcileLabel}</dd></>}
          {s.binName && <><dt>Thùng</dt><dd>{s.binName}</dd></>}
          {s.pointsCredited > 0 && <><dt>Đã cộng</dt><dd className="ok-text">+{s.pointsCredited} điểm Eco</dd></>}
          {s.externalTripId && <><dt>Chuyến</dt><dd>{s.externalTripId}</dd></>}
        </dl>
      </section>

      {s.status === 'picked_up' && (
        <section className="card">
          <b>Bạn có thể gửi thêm pin</b>
          <span className="small muted">Túi này do tài xế giữ. Điểm sẽ được tính riêng sau khi cân. Bạn có thể khai báo cho lượt tiếp theo ngay bây giờ.</span>
          <button className="btn btn-green" onClick={nextSubmission}>Khai báo lượt tiếp theo</button>
        </section>
      )}
      {s.status === 'held' && <HeldCard s={s} onChanged={setData} />}
      {s.status === 'draft' && (
        <div className="alert-info">
          Khai báo đã lưu, chưa gắn chuyến nào. Lần tới đặt xe, bấm “Gửi pin cũ” để gửi kèm, hoặc tự mang pin đến thùng ReLoop gần bạn (vẫn được cộng điểm).
          <button className="btn btn-outline-green btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={() => nav.go({ name: 'self-drop', submissionId: s.id })}>Tự mang đến thùng</button>
        </div>
      )}
      {s.selfDrop && s.pendingCommand && ['dropping', 'deposited'].includes(s.status) && (
        <div className="alert-warn">
          {s.status === 'deposited' ? 'Thùng đang cân pin' : 'Đang chờ mở ngăn'} · {s.pendingCommand}.
          <button className="btn btn-green btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={() => nav.go({ name: 'self-drop', submissionId: s.id, code: s.pendingCommand ?? undefined })}>Theo dõi lệnh</button>
        </div>
      )}
      {s.status === 'rejected' && <div className="alert-danger">Tài xế không nhận pin. Lý do: {s.rejectReason}</div>}
      {s.status === 'cancelled' && <div className="alert-info">Bạn đã hủy lượt gửi này.</div>}
      {s.hold?.status === 'held' && (
        <div className="alert-warn" role="status">
          <b>{s.hold.points} điểm đang tạm giữ.</b> {s.hold.reason}. ReLoop xem xét trong 3 ngày làm việc; bạn có thể gửi khiếu nại kèm ảnh.
        </div>
      )}
      {s.status === 'not_credited' && <div className="alert-danger">Lượt này không được cộng điểm sau khi xem xét. Nếu chưa đồng ý, hãy gửi khiếu nại.</div>}

      {idx >= 0 && (
        <ol className="timeline card">
          {steps.map((st, i) => (
            <li key={st.key} className={i < idx || (i === idx && s.status === 'completed') ? 'done' : i === idx ? 'current' : ''}>
              <span className="dot" aria-hidden="true" />
              <span><b>{st.label}</b><span className="xs muted">
                {st.key === 'picked_up' && s.qrCode ? `Túi ${s.qrCode}` : st.key === 'deposited' && s.depositedAt ? `${s.binName ?? ''} · ${dt(s.depositedAt)}` : st.note}
              </span></span>
            </li>
          ))}
        </ol>
      )}

      {s.canEdit && (
        <>
          <div className="grid2">
            <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'declare', submissionId: s.id })}>Sửa khai báo</button>
            <button className="btn btn-outline-danger" onClick={cancel}>Hủy lượt gửi</button>
          </div>
          <p className="xs muted">Chỉ sửa, hủy được trước khi tài xế quét tem túi.</p>
        </>
      )}
      <div className="grid2">
        {s.docCode && <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'document', submissionId: s.id })}>Xem chứng từ</button>}
        {CAN_COMPLAIN.includes(s.status) && <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'complaint', submissionId: s.id })}>Khiếu nại</button>}
      </div>
      <Err e={err} />
    </Screen>
  );
}
