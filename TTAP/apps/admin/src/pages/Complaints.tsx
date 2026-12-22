import { useState } from 'react';
import { api, dt, kg, who } from '../api';
import { go } from '../App';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad, type Tone } from '../ui';

type K = { id: string; code: string; submissionId: string; submissionCode: string; filedByRole: 'customer' | 'driver'; filerExternalId: string; reason: string; reasonLabel: string; description: string; status: string; statusLabel: string; estimatedGrams: number; measuredGrams: number | null; deviationPct: number | null; reconcile: string | null; submissionStatus: string; hold: { status: string; points: number } | null; pointsAdjust: number | null; resolutionNote: string | null; createdAt: string; resolvedAt: string | null };
const TONE: Record<string, Tone> = { new: 'blue', processing: 'amber', accepted: 'green', rejected: 'gray' };

/** Figma A9 – khiếu nại của khách và tài xế (FR-58). */
export function Complaints() {
  const [status, setStatus] = useState('open');
  const { data, err, reload } = useLoad(() => api<{ complaints: K[] }>('GET', `/complaints${status === 'open' ? '' : `?status=${status}`}`).then((r) => status === 'open' ? r.complaints.filter((k) => ['new', 'processing'].includes(k.status)) : r.complaints), [status]);
  const [pick, setPick] = useState<K | null>(null);
  return (
    <Page title="Khiếu nại" sub="Phản hồi trong 3 ngày làm việc · mọi quyết định ghi nhật ký và báo người gửi">
      <Tabs value={status} onChange={setStatus} items={[{ id: 'open', label: 'Đang mở' }, { id: 'accepted', label: 'Đã chấp nhận' }, { id: 'rejected', label: 'Đã bác bỏ' }]} />
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <Empty>Không có khiếu nại.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Mã</th><th>Người gửi</th><th>Lượt</th><th>Lý do</th><th className="num">Khai báo / cân</th><th>Giữ</th><th>Trạng thái</th><th>Gửi lúc</th><th></th></tr></thead>
          <tbody>{data.map((k) => (
            <tr key={k.id}>
              <td className="mono">{k.code}</td><td>{who(k.filerExternalId, k.filedByRole === 'driver' ? 'TX' : 'KH')}</td>
              <td><button className="btn ghost sm mono" onClick={() => go(`/trace/${k.submissionCode}`)}>{k.submissionCode}</button></td>
              <td><b>{k.reasonLabel}</b><div className="xs muted" style={{ maxWidth: 280 }}>{k.description}</div></td>
              <td className="num">{kg(k.estimatedGrams)} / {kg(k.measuredGrams)}{k.deviationPct != null ? <div className="xs muted">lệch {k.deviationPct}%</div> : null}</td>
              <td>{k.hold?.status === 'held' ? <Badge tone="amber">{k.hold.points} điểm</Badge> : '—'}</td>
              <td><Badge tone={TONE[k.status]}>{k.statusLabel}</Badge>{k.resolutionNote && <div className="xs muted">{k.resolutionNote}</div>}</td>
              <td>{dt(k.createdAt)}</td>
              <td className="num">{['new', 'processing'].includes(k.status) && <button className="btn sm" onClick={() => setPick(k)}>Xử lý</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {pick && <Resolve k={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); reload(); }} />}
    </Page>
  );
}

function Resolve({ k, onClose, onDone }: { k: K; onClose: () => void; onDone: () => void }) {
  const [adjust, setAdjust] = useState(0);
  const [note, setNote] = useState('');
  const a = useAction();
  const go2 = (decision: 'accept' | 'reject') => a.run(() => api('POST', `/complaints/${k.id}/resolve`, { decision, pointsAdjust: decision === 'accept' ? adjust : 0, note })).then((r) => r && onDone());
  return (
    <Modal title={`Xử lý ${k.code}`} onClose={onClose}>
      <p><b>{k.reasonLabel}.</b> {k.description}</p>
      {k.hold?.status === 'held' && <p className="note-warn">Lượt đang giữ {k.hold.points} điểm. Chấp nhận sẽ cộng khoản giữ này.</p>}
      <Field label="Cộng thêm / trừ điểm khách (nếu chấp nhận)"><input className="input" type="number" value={adjust} onChange={(e) => setAdjust(Number(e.target.value))} /></Field>
      <Field label="Phản hồi gửi người khiếu nại (bắt buộc)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Err e={a.err} />
      <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
        <button className="btn outline" disabled={a.busy || note.length < 2} onClick={() => go2('reject')}>Bác bỏ</button>
        <button className="btn" disabled={a.busy || note.length < 2} onClick={() => go2('accept')}>Chấp nhận</button>
      </div>
    </Modal>
  );
}
