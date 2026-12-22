import { useEffect, useState } from 'react';
import { api, blob, dt, who } from '../api';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad, type Tone } from '../ui';

type Tag = { qrCode: string; batchCode: string | null; externalDriverId: string; status: string; statusLabel: string; submissionCode: string | null; disabledReason: string | null; reportedReason: string | null; reportedAt: string | null; hasPhoto: boolean };
const TONE: Record<string, Tone> = { issued: 'gray', empty: 'green', assigned: 'blue', used: 'gray', disabled: 'red', reported: 'amber' };

/** Figma A12 – tra cứu tem, xem báo lỗi tem kèm ảnh (TAG-0041), mở khóa hoặc vô hiệu. */
export function Tags() {
  const [status, setStatus] = useState('reported');
  const [q, setQ] = useState('');
  const { data, err, reload } = useLoad(() => api<{ tags: Tag[] }>('GET', `/tags?q=${encodeURIComponent(q)}${status === 'all' ? '' : `&status=${status}`}`).then((r) => r.tags), [status, q]);
  const [open, setOpen] = useState<Tag | null>(null);
  const [disable, setDisable] = useState<Tag | null>(null);
  return (
    <Page title="Tem QR" sub="Trạng thái từng tem, tem tài xế báo lỗi chờ xem xét">
      <div className="row between wrap gap8">
        <Tabs value={status} onChange={setStatus} items={[
          { id: 'reported', label: 'Báo lỗi · chờ xem' }, { id: 'empty', label: 'Trống' }, { id: 'assigned', label: 'Đang chứa pin' },
          { id: 'issued', label: 'Chưa kích hoạt' }, { id: 'disabled', label: 'Vô hiệu' }, { id: 'all', label: 'Tất cả' }
        ]} />
        <input className="input search" placeholder="Tìm mã tem hoặc mã lô" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm tem" />
      </div>
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <Empty>Không có tem nào.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Mã tem</th><th>Lô</th><th>Tài xế</th><th>Trạng thái</th><th>Lượt gửi</th><th>Ghi chú</th><th></th></tr></thead>
          <tbody>{data.map((t) => (
            <tr key={t.qrCode}>
              <td className="mono">{t.qrCode}</td><td className="mono">{t.batchCode ?? '—'}</td><td>{who(t.externalDriverId)}</td>
              <td><Badge tone={TONE[t.status]}>{t.statusLabel}</Badge></td><td className="mono">{t.submissionCode ?? '—'}</td>
              <td className="xs">{t.status === 'reported' ? `${t.reportedReason} · ${dt(t.reportedAt)}` : t.disabledReason ?? ''}</td>
              <td className="num">
                {t.status === 'reported' && <button className="btn sm" onClick={() => setOpen(t)}>Xem báo lỗi</button>}
                {['issued', 'empty'].includes(t.status) && <button className="btn outline sm" onClick={() => setDisable(t)}>Vô hiệu</button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {open && <ReportReview t={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload(); }} />}
      {disable && <DisableModal t={disable} onClose={() => setDisable(null)} onDone={() => { setDisable(null); reload(); }} />}
    </Page>
  );
}

/** Ảnh lưu mã hóa: tải kèm token rồi hiển thị */
export function SecurePhoto({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { let u: string | null = null; blob(path).then((b) => { u = URL.createObjectURL(b); setUrl(u); }).catch((e) => setErr(e.message)); return () => { if (u) URL.revokeObjectURL(u); }; }, [path]);
  return err ? <p className="muted">{err}</p> : url ? <img className="photo" src={url} alt={alt} /> : <Spinner />;
}

function ReportReview({ t, onClose, onDone }: { t: Tag; onClose: () => void; onDone: () => void }) {
  const a = useAction();
  const decide = (decision: 'unlock' | 'disable') => a.run(() => api('POST', `/tags/${encodeURIComponent(t.qrCode)}/review`, { decision })).then((r) => r && onDone());
  return (
    <Modal title={`Báo lỗi tem ${t.qrCode}`} onClose={onClose} wide>
      <div className="grid2">
        <div>{t.hasPhoto ? <SecurePhoto path={`/tags/${encodeURIComponent(t.qrCode)}/photo`} alt={`Ảnh tem ${t.qrCode}`} /> : <Empty>Không có ảnh</Empty>}</div>
        <div className="col">
          <p><b>Lý do:</b> {t.reportedReason}</p>
          <p><b>Tài xế:</b> {who(t.externalDriverId)} · lô {t.batchCode}</p>
          <p><b>Thời điểm:</b> {dt(t.reportedAt)}</p>
          <p className="muted">Tem tạm khóa từ lúc báo. Mở khóa nếu ảnh cho thấy tem còn đọc được; vô hiệu nếu tem hỏng thật.</p>
          <Err e={a.err} />
          <div className="row gap8"><button className="btn outline" disabled={a.busy} onClick={() => decide('unlock')}>Mở khóa tem</button><button className="btn danger" disabled={a.busy} onClick={() => decide('disable')}>Vô hiệu tem</button></div>
        </div>
      </div>
    </Modal>
  );
}

function DisableModal({ t, onClose, onDone }: { t: Tag; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('Thu hồi');
  const a = useAction();
  return (
    <Modal title={`Vô hiệu tem ${t.qrCode}`} onClose={onClose}>
      <Field label="Lý do"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Err e={a.err} />
      <button className="btn danger" disabled={a.busy || reason.length < 2} onClick={() => a.run(() => api('POST', `/tags/${encodeURIComponent(t.qrCode)}/disable`, { reason })).then((r) => r && onDone())}>Vô hiệu</button>
    </Modal>
  );
}
