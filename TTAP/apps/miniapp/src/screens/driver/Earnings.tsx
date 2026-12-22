import { useState } from 'react';
import { api, dt, kg, vnd } from '../../lib/api';
import { Err, Screen, Spinner, useApp, useLoad } from '../../ui';

type E = {
  period: string; total: number; grams: number; count: number; held: number; paid: number; unpaid: number;
  recent: { amount: number; kind: string; at: string; submissionCode: string | null; grams: number | null; reconcile: string | null; payoutCode: string | null; payoutStatus: string | null }[];
  heldItems: { submissionCode: string; amount: number; reason: string }[];
};
const PAYOUT: Record<string, string> = { ready: 'Chờ chi', sent: 'Đang chuyển', unknown: 'Đang đối soát', confirmed: 'Đã vào ví TTAP', failed: 'Chi lỗi' };

/** FR-42, 43 – thu nhập ReLoop theo ngày / tuần / tháng; thưởng đang giữ; trạng thái chi trả về ví TTAP. */
export function Earnings() {
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('week');
  const { data: e, err } = useLoad(() => api<E>('GET', `/reloop/v1/driver/earnings?period=${period}`), [period]);
  return (
    <Screen title="Thu nhập ReLoop">
      <div className="tabs" role="tablist">
        {(['day', 'week', 'month'] as const).map((p) => <button key={p} role="tab" aria-selected={period === p} onClick={() => setPeriod(p)}>{{ day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này' }[p]}</button>)}
      </div>
      {!e ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <section className="hero">
            <span className="xs hero-sub">Thưởng thu gom pin</span>
            <b className="hero-num">{vnd(e.total)}</b>
            <span className="xs hero-sub">{e.count} túi · {kg(e.grams)} đã cân</span>
          </section>
          <div className="stat3">
            <div className="stat"><b>{vnd(e.paid)}</b><span>Đã vào ví TTAP</span></div>
            <div className="stat"><b>{vnd(e.unpaid)}</b><span>Chờ chi trả</span></div>
            <div className="stat"><b>{vnd(e.held)}</b><span>Đang tạm giữ</span></div>
          </div>
          <span className="xs muted">ReLoop chi thưởng về ví TTAP Driver theo đợt hằng tuần. Rút tiền trong tab Ví của TTAP Driver.</span>
          {e.heldItems.length > 0 && e.heldItems.map((h) => <div key={h.submissionCode} className="alert-warn"><b>{h.submissionCode} · {vnd(h.amount)}</b> đang tạm giữ: {h.reason}</div>)}
          <p className="section-title">Chi tiết</p>
          <section className="card tight">
            {e.recent.length === 0 && <p className="small muted" style={{ padding: 12 }}>Chưa có khoản thưởng trong kỳ này.</p>}
            {e.recent.map((r, i) => (
              <div key={i} className="stepper-row">
                <span className="grow"><b>{r.submissionCode ?? (r.kind === 'adjust' ? 'Điều chỉnh' : r.kind)}</b>
                  <span className="xs muted">{dt(r.at)}{r.grams ? ` · ${kg(r.grams)}` : ''}{r.payoutCode ? ` · ${r.payoutCode} ${PAYOUT[r.payoutStatus ?? ''] ?? ''}` : ' · chờ chi'}</span></span>
                <b className={r.amount >= 0 ? 'ok-text' : 'danger-text'}>{r.amount >= 0 ? '+' : ''}{vnd(r.amount)}</b>
              </div>
            ))}
          </section>
        </>
      )}
    </Screen>
  );
}

/** FR-38 – danh sách chứng từ bàn giao của tài xế. */
export function Documents() {
  const { nav } = useApp();
  const { data, err } = useLoad(() => api<{ documents: { code: string; createdAt: string; submissionCode: string; measuredGrams: number; reconcile: string }[] }>('GET', '/reloop/v1/driver/documents').then((r) => r.documents));
  return (
    <Screen title="Chứng từ bàn giao">
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.length === 0 ? <p className="small muted">Chưa có chứng từ. Chứng từ tạo tự động khi thùng cân xong.</p> : data.map((d) => (
        <button key={d.code} className="card list-item" onClick={() => nav.go({ name: 'document', code: d.code })}>
          <span className="row between"><b className="code">{d.code}</b><span className="xs muted">{dt(d.createdAt)}</span></span>
          <span className="xs muted">{d.submissionCode} · {kg(d.measuredGrams)}</span>
        </button>
      ))}
    </Screen>
  );
}
