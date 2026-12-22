import { useState } from 'react';
import { api, dt, kg, who } from '../api';
import { go } from '../App';
import { Badge, Bar, Err, Kpi, Page, Spinner, Tabs, useLoad } from '../ui';

type D = {
  days: number;
  kpi: { collectedKg: number; submissions: number; participationRate: number; costPerKg: number; matchRate: number; vouchersUsed: number; vouchersRedeemed: number; pendingDrivers: number; openIncidents: number; openAlerts: number; openComplaints: number; driversOn: number };
  series: { day: string; grams: number }[];
  bins: { binId: string; name: string; fillPct: number; fillGrams: number; capacityGrams: number; hidden: boolean }[];
  incidents: { id: string; type: string; at: string; submissionCode: string | null; driver: string }[];
};
export type Health = { days: number; target: number; services: { service: string; checks: number; expected: number; ok: number; availability: number; p95Ms: number; lastCheck: string }[] };
export const SERVICE_LABEL: Record<string, string> = { create_submission: 'Tạo lượt gửi', verify_tag: 'Xác thực tem', receive_weight: 'Nhận số cân', points_balance: 'Xem số dư' };
const INC: Record<string, string> = { hot: 'Túi nóng', leak: 'Rò rỉ', fire: 'Cháy / khói' };

/** Dải trạng thái sẵn sàng 4 dịch vụ chính (Figma A11 strip, NFR-04) */
export function HealthStrip() {
  const { data } = useLoad(() => api<Health>('GET', '/health?days=30'), [], 60_000);
  if (!data) return null;
  return (
    <div className="health" aria-label="Tỷ lệ sẵn sàng 30 ngày">
      {data.services.length === 0 && <span className="xs muted">Chưa có số liệu giám sát (bật MONITOR=1 khi chạy API).</span>}
      {data.services.map((s) => (
        <span key={s.service} className="h" title={`${s.ok}/${s.expected} lần kiểm tra đạt · p95 ${s.p95Ms} ms`}>
          <i className={`d ${s.availability < data.target ? 'bad' : ''}`} />{SERVICE_LABEL[s.service] ?? s.service} <b>{s.availability}%</b>
        </span>
      ))}
    </div>
  );
}

/** Figma A1 – Tổng quan (FR-54). */
export function Dashboard() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  const { data: d, err } = useLoad(() => api<D>('GET', `/dashboard?days=${days}`), [days], 30_000);
  const max = Math.max(1, ...(d?.series.map((s) => s.grams) ?? [1]));
  return (
    <Page title="Tổng quan" sub="Số liệu thu gom, đối soát và việc cần xử lý" actions={<Tabs value={days} onChange={setDays} items={[{ id: '7', label: '7 ngày' }, { id: '30', label: '30 ngày' }, { id: '90', label: '90 ngày' }]} />}>
      <HealthStrip />
      {!d ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <div className="kpis">
            <Kpi label="Pin đã thu (cân)" value={`${d.kpi.collectedKg.toLocaleString('vi-VN')} kg`} sub={`${d.kpi.submissions} lượt gửi`} />
            <Kpi label="Tỷ lệ khớp cân" value={`${d.kpi.matchRate}%`} sub="khớp / đã đối chiếu" tone={d.kpi.matchRate && d.kpi.matchRate < 80 ? 'warn' : undefined} />
            <Kpi label="Khách tham gia" value={`${d.kpi.participationRate}%`} sub="có lượt gửi / đã bật ReLoop" />
            <Kpi label="Chi phí mỗi kg" value={`${d.kpi.costPerKg.toLocaleString('vi-VN')}đ`} sub="thưởng tài xế + voucher" />
            <Kpi label="Voucher đã dùng" value={`${d.kpi.vouchersUsed}/${d.kpi.vouchersRedeemed}`} sub="đã dùng / đã đổi" />
            <Kpi label="Tài xế đang nhận pin" value={d.kpi.driversOn} />
          </div>
          <div className="kpis">
            <button className="kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('/drivers')}><span className="muted">Hồ sơ chờ duyệt</span><b className={d.kpi.pendingDrivers ? 'warn' : ''}>{d.kpi.pendingDrivers}</b></button>
            <button className="kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('/submissions')}><span className="muted">Sự cố chưa xử lý</span><b className={d.kpi.openIncidents ? 'bad' : ''}>{d.kpi.openIncidents}</b></button>
            <button className="kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('/fraud')}><span className="muted">Cảnh báo gian lận</span><b className={d.kpi.openAlerts ? 'bad' : ''}>{d.kpi.openAlerts}</b></button>
            <button className="kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('/complaints')}><span className="muted">Khiếu nại đang mở</span><b className={d.kpi.openComplaints ? 'warn' : ''}>{d.kpi.openComplaints}</b></button>
          </div>
          <div className="grid2">
            <section className="card">
              <h3>Khối lượng cân 7 ngày gần nhất</h3>
              <div className="chart" role="img" aria-label={`Khối lượng theo ngày: ${d.series.map((s) => `${s.day} ${kg(s.grams)}`).join(', ')}`}>
                {d.series.map((s) => (
                  <div className="col" key={s.day}>
                    <span className="val">{s.grams ? (s.grams / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : ''}</span>
                    <div className="colbar" style={{ height: `${(s.grams / max) * 100}%` }} />
                    <span className="day">{s.day}</span>
                  </div>
                ))}
              </div>
              <span className="xs muted">Đơn vị: kg</span>
            </section>
            <section className="card">
              <div className="row between"><h3>Thùng đầy nhất</h3><a className="btn outline sm" href="#/bins">Tất cả thùng</a></div>
              {d.bins.map((b) => (
                <div key={b.binId} className="row gap12">
                  <span style={{ width: 170 }}>{b.name}{b.hidden && <> <Badge tone="red">Đã ẩn</Badge></>}</span>
                  <div style={{ flex: 1 }}><Bar pct={b.fillPct} /></div>
                  <b style={{ width: 48, textAlign: 'right' }}>{b.fillPct}%</b>
                </div>
              ))}
            </section>
          </div>
          <section className="card">
            <div className="row between"><h3>Sự cố pin mới</h3><a className="btn outline sm" href="#/submissions">Xử lý</a></div>
            {d.incidents.length === 0 ? <span className="muted">Không có sự cố mới.</span> : (
              <table><thead><tr><th>Thời điểm</th><th>Loại</th><th>Lượt gửi</th><th>Tài xế</th></tr></thead>
                <tbody>{d.incidents.map((i) => <tr key={i.id}><td>{dt(i.at)}</td><td><Badge tone={i.type === 'fire' ? 'red' : 'amber'}>{INC[i.type]}</Badge></td><td className="mono">{i.submissionCode ?? '—'}</td><td>{who(i.driver)}</td></tr>)}</tbody></table>
            )}
          </section>
        </>
      )}
    </Page>
  );
}
