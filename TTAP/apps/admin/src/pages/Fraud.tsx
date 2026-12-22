import { useState } from 'react';
import { api, dt, vnd, who } from '../api';
import { go } from '../App';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad } from '../ui';

type A = { id: string; code: string; rule: string; ruleLabel: string; subjectType: 'driver' | 'customer'; externalId: string; score: number; evidence: any; submissionCodes: string[]; heldPoints: number; heldReward: number; status: string; note: string | null; lockDays: number | null; createdAt: string; resolvedAt: string | null };

/** Figma A8 – cảnh báo gian lận: bằng chứng, xác nhận (hủy khoản giữ, khóa quyền ReLoop) hoặc bác bỏ (FR-55, 56). */
export function Fraud() {
  const [status, setStatus] = useState<'open' | 'confirmed' | 'dismissed'>('open');
  const { data, err, reload } = useLoad(() => api<{ alerts: A[] }>('GET', `/fraud-alerts?status=${status}`).then((r) => r.alerts), [status]);
  const [pick, setPick] = useState<A | null>(null);
  return (
    <Page title="Cảnh báo gian lận" sub="Hệ thống tự gắn cờ theo quy tắc; điểm và thưởng liên quan được tạm giữ cho tới khi xử lý">
      <Tabs value={status} onChange={setStatus} items={[{ id: 'open', label: 'Đang mở' }, { id: 'confirmed', label: 'Đã xác nhận' }, { id: 'dismissed', label: 'Đã bác bỏ' }]} />
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <Empty>Không có cảnh báo.</Empty> : data.map((a) => (
        <section key={a.id} className="card">
          <div className="row between wrap">
            <div className="row gap8"><b className="mono">{a.code}</b><Badge tone="red">{a.ruleLabel}</Badge><Badge tone={a.score >= 80 ? 'red' : 'amber'}>Điểm rủi ro {a.score}</Badge></div>
            <span className="xs muted">{dt(a.createdAt)}</span>
          </div>
          <div className="grid3">
            <span><span className="muted">Đối tượng:</span> <b>{who(a.externalId, a.subjectType === 'driver' ? 'TX' : 'KH')}</b> ({a.subjectType === 'driver' ? 'tài xế' : 'khách'})</span>
            <span><span className="muted">Đang giữ:</span> <b>{a.heldPoints} điểm · {vnd(a.heldReward)}</b></span>
            <span><span className="muted">Lượt liên quan:</span> {a.submissionCodes.map((c) => <button key={c} className="btn ghost sm mono" onClick={() => go(`/trace/${c}`)}>{c}</button>)}</span>
          </div>
          <pre className="json">{JSON.stringify(a.evidence, null, 2)}</pre>
          {a.status === 'open' ? <div className="row gap8"><button className="btn" onClick={() => setPick(a)}>Xử lý</button></div>
            : <p className="muted">{a.status === 'confirmed' ? `Đã xác nhận${a.lockDays ? ` · khóa quyền ReLoop ${a.lockDays} ngày` : ''}` : 'Đã bác bỏ'} · {a.note} · {dt(a.resolvedAt)}</p>}
        </section>
      ))}
      {pick && <Resolve a={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); reload(); }} />}
    </Page>
  );
}

function Resolve({ a, onClose, onDone }: { a: A; onClose: () => void; onDone: () => void }) {
  const [lockDays, setLockDays] = useState(30);
  const [note, setNote] = useState('');
  const act = useAction();
  const go2 = (decision: 'confirm' | 'dismiss') => act.run(() => api('POST', `/fraud-alerts/${a.id}/resolve`, { decision, lockDays: decision === 'confirm' ? lockDays : 0, note })).then((r) => r && onDone());
  return (
    <Modal title={`Xử lý ${a.code}`} onClose={onClose}>
      <p><b>Xác nhận gian lận:</b> hủy {a.heldPoints} điểm và {vnd(a.heldReward)} đang giữ, có thể khóa quyền ReLoop (không ảnh hưởng tài khoản TTAP).<br /><b>Bác bỏ:</b> bỏ cờ, lượt nào cân khớp thì cộng ngay.</p>
      <Field label="Khóa quyền ReLoop (ngày, 0 = không khóa)"><input className="input" type="number" min={0} max={365} value={lockDays} onChange={(e) => setLockDays(Number(e.target.value))} /></Field>
      <Field label="Ghi chú (bắt buộc)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Err e={act.err} />
      <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
        <button className="btn outline" disabled={act.busy || note.length < 2} onClick={() => go2('dismiss')}>Bác bỏ</button>
        <button className="btn danger" disabled={act.busy || note.length < 2} onClick={() => go2('confirm')}>Xác nhận gian lận</button>
      </div>
    </Modal>
  );
}
