import { useState } from 'react';
import { actorLabel, api, blob, dt, who } from '../api';
import { Badge, Empty, Err, Field, Page, Spinner, useAction, useLoad } from '../ui';
import { SERVICE_LABEL, type Health } from './Dashboard';

type E = { at: string; actor: string; action: string; targetTable: string; targetId: string; detail: any };

/** Figma A11 – nhật ký thao tác chỉ đọc, lọc, xuất CSV (FR-60) và tỷ lệ sẵn sàng (NFR-04). */
export function Audit() {
  const [f, setF] = useState({ actor: '', action: '', q: '', from: '', to: '' });
  const [applied, setApplied] = useState(f);
  const qs = new URLSearchParams(Object.entries({ ...applied, from: applied.from ? new Date(applied.from).toISOString() : '', to: applied.to ? new Date(applied.to + 'T23:59:59').toISOString() : '' }).filter(([, v]) => v) as [string, string][]).toString();
  const { data, err } = useLoad(() => api<{ entries: E[] }>('GET', `/audit?limit=200&${qs}`).then((r) => r.entries), [qs]);
  const health = useLoad(() => api<Health>('GET', '/health?days=30'), [], 60_000);
  const csv = useAction();

  async function exportCsv() {
    await csv.run(async () => {
      const b = await blob(`/audit.csv?${qs}`);
      const u = URL.createObjectURL(b); const a = document.createElement('a');
      a.href = u; a.download = `nhat-ky-reloop-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(u);
    });
  }

  return (
    <Page title="Nhật ký & sẵn sàng" sub="Nhật ký chỉ đọc, không sửa hay xóa được · không ghi tọa độ chi tiết và mật khẩu">
      <section className="card">
        <h3>Tỷ lệ sẵn sàng 30 ngày (mục tiêu {health.data?.target ?? 99.5}%)</h3>
        {!health.data ? <Spinner /> : health.data.services.length === 0 ? <span className="muted">Chưa có số liệu. Chạy API với MONITOR=1 (mặc định bật) để kiểm tra mỗi phút.</span> : (
          <table><thead><tr><th>Dịch vụ</th><th className="num">Sẵn sàng</th><th className="num">Đạt / kỳ vọng</th><th className="num">p95</th><th>Lần kiểm tra cuối</th></tr></thead>
            <tbody>{health.data.services.map((s) => (
              <tr key={s.service}><td>{SERVICE_LABEL[s.service] ?? s.service}</td>
                <td className="num"><Badge tone={s.availability >= health.data!.target ? 'green' : 'red'}>{s.availability}%</Badge></td>
                <td className="num">{s.ok}/{s.expected}</td><td className="num">{s.p95Ms} ms</td><td>{dt(s.lastCheck)}</td></tr>
            ))}</tbody></table>
        )}
      </section>
      <section className="card">
        <div className="grid3">
          <Field label="Đối tượng"><select className="input" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })}><option value="">Tất cả</option><option value="admin">Quản trị viên</option><option value="driver">Tài xế</option><option value="customer">Khách</option><option value="bin">Thùng</option><option value="system">Hệ thống</option><option value="partner">TTAP</option></select></Field>
          <Field label="Thao tác bắt đầu bằng"><input className="input" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} placeholder="vd: submission. hoặc payout." /></Field>
          <Field label="Mã đối tượng / nội dung"><input className="input" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="RL-…, TAG-…, CMD-…" /></Field>
          <Field label="Từ ngày"><input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Đến ngày"><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <div className="row gap8" style={{ alignItems: 'flex-end' }}><button className="btn" onClick={() => setApplied(f)}>Lọc</button><button className="btn outline" disabled={csv.busy} onClick={exportCsv}>Xuất CSV</button></div>
        </div>
        <Err e={csv.err} />
      </section>
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <Empty>Không có bản ghi.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Thời điểm</th><th>Đối tượng</th><th>Thao tác</th><th>Bảng · mã</th><th>Chi tiết</th></tr></thead>
          <tbody>{data.map((e, i) => (
            <tr key={i}><td className="xs">{dt(e.at)}</td><td className="xs">{actorLabel(e.actor)}</td>
              <td><Badge tone={e.action.includes('fail') || e.action.includes('reject') ? 'red' : 'gray'}>{e.action}</Badge></td>
              <td className="xs mono">{e.targetTable} · {e.targetId?.length > 20 ? `…${e.targetId.slice(-8)}` : e.targetId}</td>
              <td className="xs mono" style={{ maxWidth: 360, wordBreak: 'break-word' }}>{JSON.stringify(e.detail)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </Page>
  );
}

/** FR-61 – yêu cầu xóa dữ liệu của khách. */
export function Privacy() {
  const { data, err, reload } = useLoad(() => api<{ requests: { id: string; status: string; createdAt: string; processedAt: string | null; externalCustomerId: string }[] }>('GET', '/data-requests').then((r) => r.requests));
  const a = useAction();
  return (
    <Page title="Yêu cầu xóa dữ liệu" sub="Xử lý trong 30 ngày. Ẩn danh liên kết tài khoản TTAP và vị trí quét; giữ số liệu bàn giao đã ẩn danh để đối soát.">
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <Empty>Chưa có yêu cầu.</Empty> : (
        <table><thead><tr><th>Khách</th><th>Gửi lúc</th><th>Hạn xử lý</th><th>Trạng thái</th><th></th></tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.id}><td className="mono">{r.externalCustomerId.startsWith('deleted:') ? 'Đã ẩn danh' : who(r.externalCustomerId, 'KH')}</td><td>{dt(r.createdAt)}</td>
              <td>{new Date(new Date(r.createdAt).getTime() + 30 * 86400_000).toLocaleDateString('vi-VN')}</td>
              <td><Badge tone={r.status === 'pending' ? 'amber' : 'green'}>{r.status === 'pending' ? 'Chờ xử lý' : `Đã xử lý ${dt(r.processedAt)}`}</Badge></td>
              <td className="num">{r.status === 'pending' && <button className="btn sm" disabled={a.busy} onClick={() => confirm('Ẩn danh dữ liệu của khách này? Không hoàn tác được.') && a.run(() => api('POST', `/data-requests/${r.id}/process`)).then(reload)}>Xử lý</button>}</td></tr>
          ))}</tbody></table>
      )}
      <Err e={a.err} />
    </Page>
  );
}
