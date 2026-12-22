import { api, kg, type MeFull, type SubmissionFull } from '../lib/api';
import { sdk } from '../lib/sdk';
import { Err, Pill, Spinner, useApp, useLoad } from '../ui';

/** M1 – Trang chính ReLoop: điểm Eco, hạn mức tháng, lượt gửi, lối vào các màn hỗ trợ (FR-41, 43, 44, 57, 59, 61). */
export function Home() {
  const { nav } = useApp();
  const me = useLoad(() => api<MeFull>('GET', '/reloop/v1/me'));
  const subs = useLoad(() => api<{ submissions: SubmissionFull[] }>('GET', '/reloop/v1/submissions').then((r) => r.submissions));
  const m = me.data;
  const usagePct = m ? Math.min(100, Math.round((m.monthUsage.submissions / Math.max(1, m.monthUsage.maxSubmissions)) * 100)) : 0;

  return (
    <main className="screen">
      {m?.status === 'disabled' && (
        <div className="alert-warn">ReLoop đang tắt trên tài khoản của bạn. <button className="btn btn-sm btn-green" onClick={() => nav.go({ name: 'consent' })}>Bật lại</button></div>
      )}
      {subs.data?.filter((s) => s.status === 'held').map((s) => (
        <button key={s.id} className="notice-strip" onClick={() => nav.go({ name: 'notice', submissionId: s.id })}>
          <span className="notice-ico" aria-hidden="true">!</span>
          <span className="grow"><b>Lượt {s.code} đang chờ ghép</b><span className="xs">{s.held?.reason ?? 'Tài xế chuyến trước không nhận pin'} · tự gửi kèm lần đặt xe tới</span></span>
          <span aria-hidden="true">›</span>
        </button>
      ))}

      <section className="hero">
        <span className="xs hero-sub">Điểm Eco khả dụng</span>
        <div className="row baseline gap8">
          <b className="hero-num">{m ? m.pointsBalance.toLocaleString('vi-VN') : '…'}</b>
          {!!m?.pointsHeld && <span className="xs hero-sub">+{m.pointsHeld} điểm đang tạm giữ</span>}
        </div>
        <span className="xs hero-sub">{m ? `${kg(m.recycledGrams)} pin đã cân · ${m.submissionsCount} lượt` : ' '}</span>
        <div className="grid2">
          <button className="btn btn-lime" onClick={() => sdk.close()}>Đặt xe kèm pin</button>
          <button className="btn btn-glass" onClick={() => nav.go({ name: 'declare', submissionId: m?.openSubmissionId ?? undefined })}>
            {m?.openSubmissionId ? 'Tiếp tục khai báo' : 'Tạo lượt gửi mới'}
          </button>
        </div>
      </section>

      {m && (
        <section className="card">
          <div className="row between"><b>Hạn mức tháng này</b><span className="xs muted">{m.monthUsage.submissions}/{m.monthUsage.maxSubmissions} lượt · {m.monthUsage.points}/{m.monthUsage.maxPoints} điểm</span></div>
          <div className={`bar ${usagePct >= 100 ? 'full' : usagePct >= 80 ? 'warn' : ''}`} role="progressbar" aria-valuenow={usagePct} aria-valuemin={0} aria-valuemax={100} aria-label="Lượt gửi đã dùng"><i style={{ width: `${usagePct}%` }} /></div>
        </section>
      )}

      <div className="icon-grid">
        <button onClick={() => nav.go({ name: 'vouchers' })}><span aria-hidden="true">🎁</span>Đổi voucher</button>
        <button onClick={() => nav.go({ name: 'points' })}><span aria-hidden="true">⭐</span>Lịch sử điểm</button>
        <button onClick={() => nav.go({ name: 'guide' })}><span aria-hidden="true">🔋</span>Hướng dẫn</button>
        <button onClick={() => nav.go({ name: 'complaints' })}><span aria-hidden="true">💬</span>Khiếu nại</button>
        <button onClick={() => nav.go({ name: 'faq' })}><span aria-hidden="true">❓</span>Câu hỏi</button>
        <button onClick={() => nav.go({ name: 'privacy' })}><span aria-hidden="true">🔒</span>Quyền riêng tư</button>
      </div>

      <h2 className="h2">Lượt gửi</h2>
      {subs.data === null && !subs.err && <Spinner />}
      {subs.data?.length === 0 && <p className="small muted">Chưa có lượt gửi nào. Lần tới đặt xe, bấm “Gửi pin cũ”.</p>}
      {subs.data?.map((s) => (
        <button key={s.id} className="card list-item" onClick={() => nav.go({ name: 'submission', id: s.id })}>
          <span className="row between"><b>{s.code} · {s.totalCount} viên</b><Pill status={s.status} label={s.statusLabel} /></span>
          <span className="xs muted">
            {new Date(s.createdAt).toLocaleDateString('vi-VN')} · {s.measuredGrams != null ? `cân ${kg(s.measuredGrams)}` : `≈${kg(s.estimatedGrams)}`}
            {s.pointsCredited ? ` · +${s.pointsCredited} điểm` : ''}{s.qrCode ? ` · túi ${s.qrCode}` : ''}
          </span>
        </button>
      ))}
      <Err e={me.err ?? subs.err} />
    </main>
  );
}
