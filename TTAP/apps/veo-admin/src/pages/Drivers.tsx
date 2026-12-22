import { useEffect, useState } from 'react';
import { api, blob, dt } from '../api';
import { Badge, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad, type Tone } from '../ui';

type Doc = { kind: string; label: string; uploadedAt: string; updatedAfterReview: boolean };
type Driver = {
  userId: string; name: string; phone: string; email: string | null; vehicleType: string; vehicleName: string; plate: string;
  status: 'pending' | 'active' | 'rejected'; online: boolean; rating: number | null; submittedAt: string; reviewedAt: string | null; reviewedBy: string | null; reviewNote: string | null;
  dob: string | null; idNumber: string | null; address: string | null; licenseNo: string | null; licenseClass: string | null; areas: string[];
  documents: Doc[]; docsUpdated: boolean;
};
type Status = 'pending' | 'updated' | 'active' | 'rejected' | 'all';
const ST: Record<Driver['status'], [string, Tone]> = { pending: ['Chờ duyệt', 'amber'], active: ['Đã duyệt', 'green'], rejected: ['Từ chối', 'red'] };
const ALL_DOCS = [['id_front', 'CCCD mặt trước', true], ['id_back', 'CCCD mặt sau', true], ['license', 'Giấy phép lái xe', true], ['vehicle_reg', 'Cà-vẹt xe', false], ['portrait', 'Ảnh chân dung', false]] as const;
const REQUIRED = ALL_DOCS.filter((x) => x[2]).map((x) => x[0]) as string[];
const vehicle = (d: Driver) => `${d.vehicleType === 'bike' ? 'Xe máy' : d.vehicleType === 'car7' ? 'Ô tô 7 chỗ' : 'Ô tô 4 chỗ'} · ${d.vehicleName}`;

/** Hồ sơ tài xế tự đăng ký trên app TTAP Driver (Figma DR1–DR5): xem giấy tờ, duyệt để tài xế được lên ca. */
export function Drivers({ onChange, initial = 'pending' }: { onChange: () => void; initial?: Status }) {
  const [status, setStatus] = useState<Status>(initial);
  useEffect(() => setStatus(initial), [initial]);
  const list = useLoad(() => api<{ drivers: Driver[]; counts: Record<string, number> }>('GET', `/drivers?status=${status}`), [status], 15_000);
  const [open, setOpen] = useState<Driver | null>(null);
  const c = list.data?.counts ?? {};
  const n = (k: string) => (c[k] ? ` (${c[k]})` : '');

  return (
    <Page title={initial === 'updated' ? 'Giấy tờ cập nhật' : 'Hồ sơ tài xế'}
      sub={initial === 'updated' ? 'Tài xế đã duyệt rồi đổi ảnh đại diện hoặc chụp lại giấy tờ. Xem lại và bấm "Đã xem".' : 'Tài xế tự đăng ký trên app TTAP Driver. Kiểm tra ảnh giấy tờ rồi duyệt để tài xế được lên ca.'}>
      <Tabs value={status} onChange={setStatus} items={[
        { id: 'pending', label: `Chờ duyệt${n('pending')}` }, { id: 'updated', label: `Giấy tờ cập nhật${n('updated')}` },
        { id: 'active', label: `Đã duyệt${n('active')}` }, { id: 'rejected', label: `Từ chối${n('rejected')}` }, { id: 'all', label: 'Tất cả' }
      ]} />
      {!list.data ? (list.err ? <Err e={list.err} /> : <Spinner />) : list.data.drivers.length === 0 ? (
        <Empty>{status === 'pending' ? 'Không có hồ sơ nào đang chờ duyệt.' : status === 'updated' ? 'Không có tài xế nào vừa cập nhật giấy tờ.' : 'Không có hồ sơ nào ở mục này.'}</Empty>
      ) : (
        <div className="table-wrap"><table>
          <thead><tr><th>Tài xế</th><th>Xe</th><th>Giấy tờ</th><th>Khu vực</th><th>Gửi lúc</th><th>Trạng thái</th><th></th></tr></thead>
          <tbody>{list.data.drivers.map((d) => {
            const missing = REQUIRED.filter((k) => !d.documents.some((x) => x.kind === k)).length;
            return (
              <tr key={d.userId}>
                <td><div className="row gap8"><Avatar d={d} /><div><b>{d.name}</b><div className="xs muted">{d.phone}{d.email ? ` · ${d.email}` : ''}</div></div></div></td>
                <td>{vehicle(d)}<div className="xs muted mono">{d.plate}</div></td>
                <td>{d.documents.length}/{ALL_DOCS.length} ảnh
                  {missing > 0 && d.status === 'pending' && <div><Badge tone="red">Thiếu {missing} ảnh bắt buộc</Badge></div>}
                  {d.docsUpdated && <div><Badge tone="amber">Vừa cập nhật</Badge></div>}</td>
                <td>{d.areas.join(', ') || '—'}</td>
                <td>{dt(d.submittedAt)}</td>
                <td><Badge tone={ST[d.status][1]}>{ST[d.status][0]}</Badge>
                  {d.status === 'active' && <div className="xs muted">{d.online ? 'Đang trực tuyến' : 'Ngoại tuyến'}{d.rating ? ` · ★ ${d.rating}` : ''}</div>}
                  {d.status === 'rejected' && d.reviewNote && <div className="xs muted">{d.reviewNote}</div>}</td>
                <td className="num"><button className={`btn sm ${d.status === 'pending' || d.docsUpdated ? '' : 'outline'}`} onClick={() => setOpen(d)}>{d.status === 'pending' ? 'Xem & duyệt' : 'Xem'}</button></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {open && <Review d={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); list.reload(); onChange(); }} />}
    </Page>
  );
}

function Avatar({ d }: { d: Driver }) {
  const has = d.documents.some((x) => x.kind === 'portrait');
  const url = useImage(has ? `/drivers/${d.userId}/documents/portrait` : null, d.documents.find((x) => x.kind === 'portrait')?.uploadedAt);
  return <span className="avatar" aria-hidden="true">{url ? <img src={url} alt="" /> : d.name.trim().split(/\s+/).pop()?.[0]}</span>;
}

/** Ảnh cần mã phiên quản trị mới tải được: fetch có token rồi hiện qua URL tạm. */
function useImage(path: string | null, version?: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    let u: string | null = null; let alive = true;
    blob(path).then((b) => { if (alive) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => alive && setUrl(null));
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [path, version]);
  return url;
}

function DocPhoto({ path, alt, version }: { path: string; alt: string; version: string }) {
  const url = useImage(path, version);
  const [big, setBig] = useState(false);
  if (!url) return <Spinner />;
  return (
    <>
      <img src={url} alt={alt} onClick={() => setBig(true)} />
      {big && <div className="scrim" onClick={() => setBig(false)}><img src={url} alt={alt} className="doc-big" /></div>}
    </>
  );
}

function Review({ d, onClose, onDone }: { d: Driver; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const a = useAction();
  const missing = ALL_DOCS.filter(([k, , req]) => req && !d.documents.some((x) => x.kind === k)).map(([, l]) => l);
  useEffect(() => { if (missing.length && d.status === 'pending') setNote(`Thiếu ảnh ${missing.join(', ')}. Chụp bổ sung rồi gửi lại hồ sơ.`); }, []); // eslint-disable-line
  const decide = (decision: 'approve' | 'reject') => a.run(() => api('POST', `/drivers/${d.userId}/review`, { decision, note: note.trim() || undefined })).then((r) => r && onDone());
  const rows: [string, string | null][] = [
    ['Họ và tên', d.name], ['Số điện thoại', d.phone], ['Gmail', d.email], ['Ngày sinh', d.dob], ['Số CCCD', d.idNumber], ['Địa chỉ', d.address],
    ['Phương tiện', vehicle(d)], ['Biển số', d.plate], ['Số GPLX', d.licenseNo ? `${d.licenseNo} · hạng ${d.licenseClass ?? '—'}` : null],
    ['Khu vực hay chạy', d.areas.join(', ') || null], ['Gửi hồ sơ', dt(d.submittedAt)]
  ];
  return (
    <Modal title={`Hồ sơ tài xế · ${d.name}`} onClose={onClose} wide>
      <div className="row between"><Badge tone={ST[d.status][1]}>{ST[d.status][0]}</Badge>
        {d.reviewedAt && <span className="xs muted">{d.status === 'active' ? 'Duyệt' : 'Từ chối'} bởi {d.reviewedBy} · {dt(d.reviewedAt)}</span>}</div>
      <div className="table-wrap"><table><tbody>
        {rows.map(([k, v]) => <tr key={k}><th style={{ width: 180 }}>{k}</th><td>{v || <span className="muted">Chưa khai</span>}</td></tr>)}
        <tr><th>Ảnh giấy tờ</th><td>
          <div className="doc-grid">{ALL_DOCS.map(([k, label, req]) => {
            const doc = d.documents.find((x) => x.kind === k);
            return (
              <figure key={k} className={`doc-cell ${doc ? '' : 'missing'} ${doc?.updatedAfterReview ? 'updated' : ''}`}>
                <div className="ph">{doc ? <DocPhoto path={`/drivers/${d.userId}/documents/${k}`} alt={`${label} của ${d.name}`} version={doc.uploadedAt} /> : <span className="muted xs">Chưa gửi</span>}</div>
                <figcaption><b>{label}{req ? ' *' : ''}</b>{doc && <span>{doc.updatedAfterReview ? 'Cập nhật ' : 'Gửi '}{dt(doc.uploadedAt)}</span>}</figcaption>
              </figure>
            );
          })}</div>
          <div className="xs muted" style={{ marginTop: 4 }}>* bắt buộc. Ảnh lưu mã hóa, chỉ quản trị TTAP xem được. Bấm vào ảnh để phóng to. Viền cam: ảnh tài xế đổi sau khi đã duyệt.</div>
        </td></tr>
      </tbody></table></div>
      {d.status === 'rejected' && d.reviewNote && <p className="error">Lý do đã từ chối: {d.reviewNote}</p>}
      {d.status === 'pending' && (
        <>
          {missing.length > 0 && <div className="note-warn">Còn thiếu ảnh bắt buộc: {missing.join(', ')}. Chưa duyệt được, hãy từ chối để tài xế bổ sung.</div>}
          <Field label="Lý do (bắt buộc khi từ chối, tài xế sẽ thấy trong app)">
            <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: Ảnh GPLX bị mờ, chụp lại giúp" />
          </Field>
          <Err e={a.err} />
          <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
            <button className="btn outline" disabled={a.busy || note.trim().length < 3} onClick={() => decide('reject')}>Từ chối</button>
            <button className="btn" disabled={a.busy || missing.length > 0} onClick={() => decide('approve')}>Duyệt · cho lên ca</button>
          </div>
        </>
      )}
      {d.status === 'active' && d.docsUpdated && (
        <>
          <Err e={a.err} />
          <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" disabled={a.busy} onClick={() => a.run(() => api('POST', `/drivers/${d.userId}/docs-checked`)).then((r) => r && onDone())}>Đã xem giấy tờ cập nhật</button>
          </div>
        </>
      )}
    </Modal>
  );
}
