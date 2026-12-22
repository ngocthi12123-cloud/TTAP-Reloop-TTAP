import { useState } from 'react';
import { api, dt, kg, type Complaint, type HandoverDoc, type SubmissionFull } from '../lib/api';
import { Err, PhotoButton, Pill, Screen, Spinner, toast, useApp, useLoad } from '../ui';

const REASONS = [
  { id: 'not_credited', label: 'Chưa được cộng điểm / thưởng' },
  { id: 'wrong_weight', label: 'Khối lượng ghi nhận sai' },
  { id: 'driver_issue', label: 'Vấn đề với tài xế hoặc khách' },
  { id: 'other', label: 'Khác' }
];

/** M10 / D18 – Gửi khiếu nại gắn với một lượt gửi (FR-57). Dùng chung cho khách và tài xế. */
export function ComplaintForm({ submissionId }: { submissionId?: string }) {
  const { host, nav } = useApp();
  const driver = host.role === 'driver';
  const base = driver ? '/reloop/v1/driver' : '/reloop/v1';
  const subs = useLoad(async () => {
    if (driver) return (await api<{ documents: { code: string; submissionId: string; submissionCode: string; createdAt: string }[] }>('GET', `${base}/documents`)).documents.map((d) => ({ id: d.submissionId, code: d.submissionCode, docCode: d.code, at: d.createdAt }));
    return (await api<{ submissions: SubmissionFull[] }>('GET', '/reloop/v1/submissions')).submissions
      .filter((s) => ['deposited', 'completed', 'on_hold', 'not_credited', 'rejected'].includes(s.status)).map((s) => ({ id: s.id, code: s.code, docCode: s.docCode, at: s.createdAt }));
  });
  const [sid, setSid] = useState(submissionId ?? '');
  const [reason, setReason] = useState('not_credited');
  const [desc, setDesc] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ code: string; message: string }>('POST', `${base}/complaints`, { submissionId: sid, reason, description: desc.trim(), photoBase64: photo ?? undefined });
      toast(`${r.code}: ${r.message}`);
      nav.replace({ name: 'complaints' });
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  const options = subs.data ?? [];
  return (
    <Screen title="Gửi khiếu nại">
      {!submissionId && (
        <label className="field"><span>Lượt gửi</span>
          <select className="input" value={sid} onChange={(e) => setSid(e.target.value)}>
            <option value="">— Chọn lượt —</option>
            {options.map((o) => <option key={o.code} value={o.id}>{o.code}{o.docCode ? ` · ${o.docCode}` : ''} · {dt(o.at)}</option>)}
          </select>
        </label>
      )}
      <fieldset className="plain"><legend className="label">Lý do</legend>
        {REASONS.map((r) => <label key={r.id} className="radio"><input type="radio" name="reason" checked={reason === r.id} onChange={() => setReason(r.id)} />{r.label}</label>)}
      </fieldset>
      <label className="field"><span>Mô tả</span><textarea className="input" value={desc} maxLength={1000} onChange={(e) => setDesc(e.target.value)} placeholder="Ví dụ: Tôi gửi 12 viên AA nhưng chỉ được ghi nhận 0,1 kg" /></label>
      <PhotoButton value={photo} onChange={setPhoto} label="Đính kèm ảnh" />
      <span className="xs muted">Ảnh được lưu mã hóa, chỉ nhân viên xử lý khiếu nại xem được.</span>
      <Err e={err} />
      <div className="bottom">
        <button className="btn btn-green" disabled={busy || desc.trim().length < 5 || !sid} onClick={submit}>{busy ? 'Đang gửi…' : 'Gửi khiếu nại'}</button>
      </div>
    </Screen>
  );
}

/** Danh sách khiếu nại và kết quả xử lý (FR-57, 58). */
export function Complaints() {
  const { host, nav } = useApp();
  const base = host.role === 'driver' ? '/reloop/v1/driver' : '/reloop/v1';
  const { data, err } = useLoad(() => api<{ complaints: Complaint[] }>('GET', `${base}/complaints`).then((r) => r.complaints));
  return (
    <Screen title="Khiếu nại của tôi">
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <p className="small muted">Chưa có khiếu nại nào.</p> : data.map((c) => (
        <section key={c.code} className="card">
          <div className="row between"><b>{c.code} · {c.submissionCode}</b><Pill status={c.status} label={c.statusLabel} /></div>
          <span className="small">{c.reasonLabel}: {c.description}</span>
          <span className="xs muted">Gửi {dt(c.createdAt)}{c.resolvedAt ? ` · xử lý ${dt(c.resolvedAt)}` : ' · phản hồi trong 3 ngày làm việc'}</span>
          {c.resolutionNote && <div className={c.status === 'accepted' ? 'alert-ok' : 'alert-info'}>{c.resolutionNote}{c.pointsAdjust ? ` (${c.pointsAdjust > 0 ? '+' : ''}${c.pointsAdjust} điểm)` : ''}</div>}
        </section>
      ))}
      <button className="btn btn-green" onClick={() => nav.go({ name: 'complaint' })}>Gửi khiếu nại mới</button>
    </Screen>
  );
}

/** M9 / D17 – Chứng từ bàn giao: khách → tài xế → thùng (FR-38). */
export function DocumentView({ submissionId, code }: { submissionId?: string; code?: string }) {
  const { data: d, err } = useLoad(() => api<HandoverDoc>('GET', code ? `/reloop/v1/driver/documents/${code}` : `/reloop/v1/submissions/${submissionId}/document`));
  return (
    <Screen title="Chứng từ bàn giao">
      {!d ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <section className="card">
            <div className="row between"><b className="code">{d.code}</b><span className="xs muted">{dt(d.createdAt)}</span></div>
            <span className="small">Lượt gửi {d.submissionCode} · {d.items?.map((i: any) => `${i.quantity} ${i.type}`).join(', ')}</span>
          </section>
          <ol className="timeline card">
            {d.selfDrop ? (
              <li className="done"><span className="dot" aria-hidden="true" /><span><b>Khách tự bỏ vào thùng</b><span className="xs muted">{dt(d.customerToBin.at)} · {d.customerToBin.binName} · ngăn {d.customerToBin.slot} · lệnh {d.customerToBin.command}</span></span></li>
            ) : (
              <>
                <li className="done"><span className="dot" aria-hidden="true" /><span><b>Khách giao tài xế</b><span className="xs muted">{d.customerToDriver?.at ? dt(d.customerToDriver.at) : '—'} · túi {d.customerToDriver?.qrCode}{d.customerToDriver?.offlineScan ? ' · quét khi mất mạng' : ''}</span></span></li>
                <li className="done"><span className="dot" aria-hidden="true" /><span><b>Tài xế thả vào thùng</b><span className="xs muted">{dt(d.driverToBin.at)} · {d.driverToBin.binName} · ngăn {d.driverToBin.slot} · lệnh {d.driverToBin.command}</span></span></li>
              </>
            )}
            <li className="done"><span className="dot" aria-hidden="true" /><span><b>Thùng cân</b><span className="xs muted">{kg(d.measuredGrams)} so với khai báo ≈{kg(d.estimatedGrams)} · lệch {d.deviationPct}%</span></span></li>
          </ol>
          <span className="xs muted">Chứng từ do hệ thống tạo tự động, không sửa được. Dùng mã này khi khiếu nại.</span>
        </>
      )}
    </Screen>
  );
}
