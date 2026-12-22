import { useEffect, useState } from 'react';
import { api, dt } from '../api';
import { Badge, Err, Field, Page, Spinner, useAction, useLoad } from '../ui';

type Cfg = { config: Record<string, any>; batteryTypes: { id: string; name: string; unitWeight: number; binGroup: string; accepted: boolean }[]; pointRule: { id: string; pointsPerGram: number; rewardPerGram: number; effectiveFrom: string } | null; version: { version: number; savedAt: string; by: string } | null };
const FIELDS: { key: string; label: string; unit?: string; step?: number; type?: 'text' }[] = [
  { key: 'max_batteries_per_submission', label: 'Số viên tối đa mỗi lượt', unit: 'viên' },
  { key: 'max_vehicle_grams', label: 'Tải pin tối đa trên xe', unit: 'g' },
  { key: 'tag_hold_hours', label: 'Thời hạn giữ túi trên xe', unit: 'giờ' },
  { key: 'max_submissions_per_month', label: 'Lượt gửi tối đa mỗi khách / tháng', unit: 'lượt' },
  { key: 'max_points_per_month', label: 'Điểm tối đa mỗi khách / tháng', unit: 'điểm' },
  { key: 'bin_scan_radius_m', label: 'Bán kính quét mã thùng', unit: 'm' },
  { key: 'weigh_match_pct', label: 'Ngưỡng lệch cân "khớp"', unit: '%', step: 0.5 },
  { key: 'weigh_review_pct', label: 'Ngưỡng lệch "chờ xem xét"', unit: '%', step: 0.5 },
  { key: 'bin_near_full_pct', label: 'Cảnh báo thùng gần đầy', unit: '%' },
  { key: 'bin_ack_timeout_s', label: 'Chờ thùng xác nhận lệnh', unit: 'giây' },
  { key: 'quiz_pass_score', label: 'Điểm đạt bài kiểm tra (trên 10 câu)', unit: 'câu' },
  { key: 'cert_valid_days', label: 'Hiệu lực chứng nhận an toàn', unit: 'ngày' },
  { key: 'terms_version', label: 'Phiên bản điều khoản', type: 'text' }
];

/** Figma A6 – cấu hình quy tắc có lưu phiên bản (FR-52, NFR-25), loại pin, quy tắc điểm; đối soát sau khôi phục (NFR-05). */
export function Config() {
  const { data, err, reload } = useLoad(() => api<Cfg>('GET', '/config'));
  const [f, setF] = useState<Record<string, any>>({});
  const save = useAction(); const rule = useAction(); const recon = useAction(); const types = useAction();
  const [pr, setPr] = useState({ pointsPerGram: '', rewardPerGram: '' });
  useEffect(() => { if (data) { setF(data.config); setPr({ pointsPerGram: String(data.pointRule?.pointsPerGram ?? ''), rewardPerGram: String(data.pointRule?.rewardPerGram ?? '') }); } }, [data]);
  if (!data) return <Page title="Cấu hình">{err ? <Err e={err} /> : <Spinner />}</Page>;

  const changed = Object.fromEntries(FIELDS.filter((x) => String(f[x.key]) !== String(data.config[x.key])).map((x) => [x.key, x.type === 'text' ? f[x.key] : Number(f[x.key])]));
  return (
    <Page title="Cấu hình" sub={data.version ? `Phiên bản v${data.version.version} · lưu ${dt(data.version.savedAt)} bởi ${data.version.by ?? 'hệ thống'} · lượt gửi đang mở giữ cấu hình cũ` : undefined}>
      {data.config.ledger_frozen && (
        <div className="note-bad row between"><span><b>Cộng điểm và chi thưởng đang khóa</b> sau khôi phục dữ liệu. Chạy đối soát để mở lại (NFR-05).</span>
          <button className="btn danger sm" disabled={recon.busy} onClick={() => recon.run(() => api<{ ok: boolean; message: string; issues?: any[] }>('POST', '/maintenance/reconcile'), (r) => r.message + (r.issues?.length ? `: ${r.issues.map((i) => `${i.issue} ${i.code}`).join(', ')}` : '')).then(reload)}>Đối soát sau khôi phục</button></div>
      )}
      {recon.msg && <div className="note-warn">{recon.msg}</div>}<Err e={recon.err} />
      <section className="card">
        <div className="row between"><h3>Quy tắc vận hành</h3><Badge tone="blue">{Object.keys(changed).length} thay đổi chưa lưu</Badge></div>
        <div className="grid3">
          {FIELDS.map((x) => (
            <Field key={x.key} label={`${x.label}${x.unit ? ` (${x.unit})` : ''}`}>
              <input className="input" type={x.type ?? 'number'} step={x.step ?? 1} value={f[x.key] ?? ''} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} />
            </Field>
          ))}
        </div>
        <Err e={save.err} />{save.msg && <p className="note-ok">{save.msg}</p>}
        <div className="row gap8"><button className="btn" disabled={save.busy || !Object.keys(changed).length} onClick={() => save.run(() => api<{ message: string }>('PUT', '/config', changed), (r) => r.message).then(reload)}>Lưu phiên bản mới</button>
          <button className="btn ghost" onClick={() => setF(data.config)}>Hoàn tác</button></div>
      </section>
      <div className="grid2">
        <section className="card">
          <h3>Quy tắc điểm và thưởng</h3>
          <div className="grid2">
            <Field label="Điểm khách / gram"><input className="input" type="number" step="0.01" value={pr.pointsPerGram} onChange={(e) => setPr({ ...pr, pointsPerGram: e.target.value })} /></Field>
            <Field label="Thưởng tài xế (đ) / gram"><input className="input" type="number" step="0.1" value={pr.rewardPerGram} onChange={(e) => setPr({ ...pr, rewardPerGram: e.target.value })} /></Field>
          </div>
          <span className="xs muted">Đang áp dụng {data.pointRule?.id} từ {data.pointRule ? new Date(data.pointRule.effectiveFrom).toLocaleDateString('vi-VN') : '—'}. Quy tắc mới có hiệu lực từ hôm nay.</span>
          <Err e={rule.err} />{rule.msg && <p className="note-ok">{rule.msg}</p>}
          <button className="btn outline" disabled={rule.busy} onClick={() => rule.run(() => api('PUT', '/point-rule', { pointsPerGram: Number(pr.pointsPerGram), rewardPerGram: Number(pr.rewardPerGram) }), 'Đã lưu quy tắc điểm').then(reload)}>Lưu quy tắc</button>
        </section>
        <section className="card">
          <h3>Loại pin</h3>
          <table><thead><tr><th>Mã</th><th>Tên</th><th className="num">g/viên</th><th>Nhóm</th><th>Nhận</th></tr></thead>
            <tbody>{data.batteryTypes.map((t) => (
              <tr key={t.id}><td className="mono">{t.id}</td><td>{t.name}</td><td className="num">{t.unitWeight}</td><td>{t.binGroup}</td>
                <td><input type="checkbox" aria-label={`Nhận ${t.name}`} checked={t.accepted} disabled={types.busy}
                  onChange={(e) => types.run(() => api('PUT', `/battery-types/${t.id}`, { name: t.name, unitWeight: t.unitWeight, binGroup: t.binGroup, accepted: e.target.checked })).then(reload)} /></td></tr>
            ))}</tbody></table>
          <Err e={types.err} />
        </section>
      </div>
    </Page>
  );
}
