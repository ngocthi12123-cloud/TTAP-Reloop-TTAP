import { useState } from 'react';
import { actorLabel, api, dt, kg, vnd, who } from '../api';
import { go } from '../App';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad, type Tone } from '../ui';
import { SecurePhoto } from './Tags';

type Row = { id: string; code: string; status: string; statusLabel: string; qrCode: string | null; externalDriverId: string | null; estimatedGrams: number; measuredGrams: number | null; reconcile: string | null; reconcileLabel: string | null; deviationPct: number | null; binName: string | null; flagged: boolean; updatedAt: string };
type Incident = { id: string; type: string; status: string; reportedAt: string; lat: number | null; lng: number | null; hasPhoto: boolean; submissionCode: string | null; qrCode: string | null; externalDriverId: string };
export const STATUS_TONE: Record<string, Tone> = { draft: 'gray', waiting_driver: 'gray', picked_up: 'blue', dropping: 'blue', deposited: 'green', completed: 'solid', cancelled: 'gray', rejected: 'red', on_hold: 'amber', not_credited: 'red' };
export const REC_TONE: Record<string, Tone> = { match: 'green', review: 'amber', mismatch: 'red' };
const INC: Record<string, string> = { hot: 'Túi nóng', leak: 'Rò rỉ', fire: 'Cháy / khói' };

/** Figma A4 – lượt gửi, khoản tạm giữ, sự cố pin. */
export function Submissions() {
  const [tab, setTab] = useState<'subs' | 'incidents'>('subs');
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const subs = useLoad(() => api<{ counts: Record<string, number>; submissions: Row[] }>('GET', `/submissions?q=${encodeURIComponent(q)}${status === 'all' ? '' : `&status=${status}`}`), [status, q]);
  const inc = useLoad(() => api<{ incidents: Incident[] }>('GET', '/incidents').then((r) => r.incidents), [tab]);
  const [photo, setPhoto] = useState<Incident | null>(null);
  const [hold, setHold] = useState<Row | null>(null);
  const resolve = useAction();
  const c = subs.data?.counts ?? {};

  return (
    <Page title="Lượt gửi & sự cố" sub="Theo dõi từng lượt, duyệt khoản tạm giữ do lệch cân, xử lý sự cố pin">
      <Tabs value={tab} onChange={setTab} items={[{ id: 'subs', label: 'Lượt gửi' }, { id: 'incidents', label: `Sự cố${inc.data?.filter((i) => i.status === 'new').length ? ` (${inc.data.filter((i) => i.status === 'new').length})` : ''}` }]} />
      {tab === 'subs' && (
        <>
          <div className="row between wrap gap8">
            <Tabs value={status} onChange={setStatus} items={[
              { id: 'all', label: 'Tất cả' }, { id: 'waiting_driver', label: `Chờ tài xế ${c.waiting_driver ?? 0}` }, { id: 'picked_up', label: `Đang chở ${c.picked_up ?? 0}` },
              { id: 'on_hold', label: `Tạm giữ ${c.on_hold ?? 0}` }, { id: 'completed', label: `Hoàn tất ${c.completed ?? 0}` }, { id: 'rejected', label: `Từ chối ${c.rejected ?? 0}` }
            ]} />
            <input className="input search" placeholder="Tìm mã lượt hoặc mã tem" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm lượt gửi" />
          </div>
          {!subs.data ? (subs.err ? <Err e={subs.err} /> : <Spinner />) : subs.data.submissions.length === 0 ? <Empty>Không có lượt gửi.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Mã</th><th>Trạng thái</th><th>Tem</th><th>Tài xế</th><th className="num">Khai báo</th><th className="num">Cân</th><th>Đối chiếu</th><th>Thùng</th><th>Cập nhật</th><th></th></tr></thead>
              <tbody>{subs.data.submissions.map((s) => (
                <tr key={s.id} className="click" onClick={() => go(`/trace/${s.code}`)}>
                  <td className="mono">{s.code}{s.flagged && <> <Badge tone="red">Cờ</Badge></>}</td>
                  <td><Badge tone={STATUS_TONE[s.status]}>{s.statusLabel}</Badge></td>
                  <td className="mono">{s.qrCode ?? '—'}</td><td>{who(s.externalDriverId)}</td>
                  <td className="num">{kg(s.estimatedGrams)}</td><td className="num">{kg(s.measuredGrams)}</td>
                  <td>{s.reconcile ? <Badge tone={REC_TONE[s.reconcile]}>{s.reconcileLabel} · {s.deviationPct}%</Badge> : '—'}</td>
                  <td>{s.binName ?? '—'}</td><td>{dt(s.updatedAt)}</td>
                  <td className="num" onClick={(e) => e.stopPropagation()}>{s.status === 'on_hold' && <button className="btn sm" onClick={() => setHold(s)}>Duyệt giữ</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
      {tab === 'incidents' && (
        !inc.data ? <Spinner /> : inc.data.length === 0 ? <Empty>Chưa có sự cố.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Thời điểm</th><th>Loại</th><th>Trạng thái</th><th>Lượt / tem</th><th>Tài xế</th><th>Vị trí</th><th></th></tr></thead>
            <tbody>{inc.data.map((i) => (
              <tr key={i.id}>
                <td>{dt(i.reportedAt)}</td><td><Badge tone={i.type === 'fire' ? 'red' : 'amber'}>{INC[i.type]}</Badge></td>
                <td><Badge tone={i.status === 'new' ? 'red' : 'green'}>{i.status === 'new' ? 'Mới' : 'Đã xử lý'}</Badge></td>
                <td className="mono">{i.submissionCode ?? '—'}{i.qrCode ? ` · ${i.qrCode}` : ''}</td><td>{who(i.externalDriverId)}</td>
                <td>{i.lat != null ? <a href={`https://www.google.com/maps?q=${i.lat},${i.lng}`} target="_blank" rel="noreferrer">Xem bản đồ</a> : '—'}</td>
                <td className="num row gap8" style={{ justifyContent: 'flex-end' }}>
                  {i.hasPhoto && <button className="btn outline sm" onClick={() => setPhoto(i)}>Ảnh</button>}
                  {i.status === 'new' && <button className="btn sm" disabled={resolve.busy} onClick={() => resolve.run(() => api('POST', `/incidents/${i.id}/resolve`)).then(() => inc.reload())}>Đã xử lý</button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )
      )}
      {photo && <Modal title={`Ảnh sự cố · ${INC[photo.type]}`} onClose={() => setPhoto(null)} wide><SecurePhoto path={`/incidents/${photo.id}/photo`} alt="Ảnh sự cố" /></Modal>}
      {hold && <HoldModal s={hold} onClose={() => setHold(null)} onDone={() => { setHold(null); subs.reload(); }} />}
    </Page>
  );
}

export function HoldModal({ s, onClose, onDone }: { s: { id: string; code: string; estimatedGrams: number; measuredGrams: number | null; deviationPct: number | null }; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const a = useAction();
  const go2 = (decision: 'release' | 'cancel') => a.run(() => api('POST', `/holds/${s.id}/resolve`, { decision, note })).then((r) => r && onDone());
  return (
    <Modal title={`Khoản tạm giữ ${s.code}`} onClose={onClose}>
      <p>Khai báo ≈{kg(s.estimatedGrams)} · thùng cân {kg(s.measuredGrams)} · lệch {s.deviationPct}%.</p>
      <Field label="Ghi chú xử lý (bắt buộc, lưu nhật ký)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Err e={a.err} />
      <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
        <button className="btn outline" disabled={a.busy || note.length < 2} onClick={() => go2('cancel')}>Không cộng</button>
        <button className="btn" disabled={a.busy || note.length < 2} onClick={() => go2('release')}>Cộng điểm & thưởng</button>
      </div>
    </Modal>
  );
}

type TraceData = {
  submission: any; events: { at: string; actor: string; action: string; detail: any }[];
  scans: { at: string; receivedAt: string; qrCode: string; offline: boolean; manual: boolean; result: string; reason: string | null }[];
  commands: { code: string; binId: string; slot: number; status: string; sentAt: string; ackedAt: string | null; weighedAt: string | null }[];
  weights: { messageId: string; grams: number; measuredAt: string; result: string; reason: string | null }[];
  document: { code: string; createdAt: string } | null; points: { delta: number; kind: string; refKey: string; at: string }[];
  rewards: { amount: number; kind: string; at: string; payoutCode: string | null; payoutStatus: string | null }[];
  hold: { points: number; reward: number; reason: string; status: string; note: string | null } | null;
  complaints: { code: string; status: string; reason: string }[]; alerts: { code: string; rule: string; score: number; status: string }[];
};
export const ACTION: Record<string, string> = {
  'submission.created': 'Khách tạo khai báo', 'submission.updated': 'Khách sửa khai báo', 'submission.cancelled': 'Khách hủy lượt gửi',
  'submission.trip_linked': 'Gắn với chuyến TTAP', 'submission.trip_cancelled': 'Chuyến TTAP bị hủy', 'submission.no_driver': 'Không có tài xế đủ điều kiện',
  'self_drop.open_requested': 'Khách quét mã thùng, gửi lệnh mở ngăn', 'self_drop.cancelled': 'Khách hủy lệnh mở ngăn', 'self_drop.too_far': 'Khách quét mã thùng khi ở xa',
  'submission.self_drop': 'Khách chọn tự mang đến thùng',
  'submission.driver_assigned': 'Phân công tài xế', 'submission.declaration_confirmed': 'Tài xế xác nhận khai báo đúng', 'submission.rejected': 'Tài xế báo cáo sai khai báo',
  'submission.picked_up': 'Tài xế nhận túi', 'submission.overdue_reminded': 'Nhắc tài xế túi sắp quá hạn', 'submission.weighed': 'Thùng cân và đối chiếu',
  'scan.rejected': 'Lượt quét bị từ chối', 'deposit.open_requested': 'Gửi lệnh mở ngăn', 'bin.compartment_opened': 'Thùng mở ngăn', 'bin.open_failed': 'Thùng không mở được ngăn',
  'bin.weight_rejected': 'Số cân bị bỏ qua', 'points.earned': 'Cộng điểm khách', 'reward.recorded': 'Ghi thưởng tài xế', 'reward.held': 'Tạm giữ điểm và thưởng',
  'reward.released': 'Duyệt, mở khoản giữ', 'reward.cancelled': 'Hủy khoản giữ', 'complaint.filed': 'Gửi khiếu nại', 'complaint.photo_attached': 'Đính kèm ảnh khiếu nại',
  'complaint.accepted': 'Chấp nhận khiếu nại', 'complaint.rejected': 'Bác bỏ khiếu nại', 'fraud.alert_raised': 'Hệ thống cảnh báo gian lận', 'incident.reported': 'Tài xế báo sự cố'
};

/** Figma A13 – truy vết một lượt gửi từ khai báo tới chi thưởng (NFR-24). */
export function Trace({ code }: { code: string }) {
  const { data: t, err, reload } = useLoad(() => api<TraceData>('GET', `/submissions/${encodeURIComponent(code)}/trace`), [code]);
  const [hold, setHold] = useState(false);
  if (!t) return <Page title={`Truy vết ${code}`}>{err ? <Err e={err} /> : <Spinner />}</Page>;
  const s = t.submission;
  type Ev = { at: string; title: string; sub: string; tone?: 'bad' | 'warn' };
  const evs: Ev[] = [
    ...t.events.map((e) => ({ at: e.at, title: ACTION[e.action] ?? e.action, sub: `${actorLabel(e.actor)}${e.detail?.reason ? ` · ${e.detail.reason}` : ''}`, tone: /rejected|cancel/.test(e.action) ? 'bad' as const : /held/.test(e.action) ? 'warn' as const : undefined })),
    ...t.scans.map((x) => ({ at: x.at, title: `Quét ${x.qrCode} · ${x.result === 'accepted' ? 'chấp nhận' : 'từ chối'}`, sub: `${x.offline ? `quét khi mất mạng, nhận lúc ${dt(x.receivedAt)}` : 'trực tuyến'}${x.manual ? ' · nhập tay' : ''}${x.reason ? ` · ${x.reason}` : ''}`, tone: x.result === 'accepted' ? undefined : 'bad' as const })),
    ...t.commands.map((c) => ({ at: c.sentAt, title: `Lệnh ${c.code} mở ngăn ${c.slot} · ${c.binId}`, sub: `trạng thái ${c.status}${c.ackedAt ? ` · thùng xác nhận ${dt(c.ackedAt)}` : ' · thùng chưa xác nhận'}`, tone: c.status === 'failed' ? 'bad' as const : undefined })),
    ...t.weights.map((w) => ({ at: w.measuredAt, title: `Số cân ${kg(w.grams)} · ${w.result === 'applied' ? 'đã ghi nhận' : 'bỏ qua'}`, sub: `tin ${w.messageId}${w.reason ? ` · ${w.reason}` : ''}`, tone: w.result === 'applied' ? undefined : 'warn' as const })),
    ...t.points.map((p) => ({ at: p.at, title: `${p.delta >= 0 ? '+' : ''}${p.delta} điểm khách`, sub: p.kind === 'earn' ? 'Điểm theo số cân' : p.refKey.split(':')[0] })),
    ...t.rewards.map((r) => ({ at: r.at, title: `${vnd(r.amount)} thưởng tài xế`, sub: r.payoutCode ? `đợt ${r.payoutCode} · ${r.payoutStatus}` : 'chờ đợt chi' }))
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <Page title={`Truy vết ${s.code}`} sub={`Tạo ${dt(s.createdAt)} · ${s.items.map((i: any) => `${i.quantity} ${i.typeName}`).join(', ')}`} actions={<a className="btn outline" href="#/submissions">‹ Danh sách</a>}>
      <div className="kpis">
        <div className="kpi"><span className="muted">Trạng thái</span><b><Badge tone={STATUS_TONE[s.status]}>{s.statusLabel}</Badge></b></div>
        <div className="kpi"><span className="muted">Khai báo / cân</span><b>{kg(s.estimatedGrams)} / {kg(s.measuredGrams)}</b>{s.reconcileLabel && <span className="xs">{s.reconcileLabel} · lệch {s.deviationPct}%</span>}</div>
        <div className="kpi"><span className="muted">Điểm đã cộng</span><b>{s.pointsCredited}</b></div>
        <div className="kpi"><span className="muted">Chứng từ</span><b className="mono">{t.document?.code ?? '—'}</b></div>
      </div>
      {t.hold?.status === 'held' && (
        <div className="note-warn row between"><span>Đang tạm giữ {t.hold.points} điểm và {vnd(t.hold.reward)}: {t.hold.reason}</span><button className="btn sm" onClick={() => setHold(true)}>Duyệt</button></div>
      )}
      {(t.complaints.length > 0 || t.alerts.length > 0) && (
        <div className="row gap8 wrap">
          {t.complaints.map((c) => <a key={c.code} href="#/complaints"><Badge tone="blue">Khiếu nại {c.code} · {c.status}</Badge></a>)}
          {t.alerts.map((a) => <a key={a.code} href="#/fraud"><Badge tone="red">Cảnh báo {a.code} · {a.rule} · {a.score}</Badge></a>)}
        </div>
      )}
      <section className="card">
        <h3>Dòng sự kiện</h3>
        {evs.length === 0 ? <Empty>Chưa có sự kiện.</Empty> : (
          <ol className="timeline">{evs.map((e, i) => (
            <li key={i}><span className="xs muted">{dt(e.at)}</span><span className={`dot ${e.tone ?? ''}`} aria-hidden="true" /><span><b>{e.title}</b><br /><span className="xs muted">{e.sub}</span></span></li>
          ))}</ol>
        )}
      </section>
      {hold && <HoldModal s={{ id: s.id, code: s.code, estimatedGrams: s.estimatedGrams, measuredGrams: s.measuredGrams, deviationPct: s.deviationPct }} onClose={() => setHold(false)} onDone={() => { setHold(false); reload(); }} />}
    </Page>
  );
}
