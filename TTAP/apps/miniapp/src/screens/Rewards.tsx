import { useState } from 'react';
import { api, ApiError, dt, type Voucher } from '../lib/api';
import { Err, Screen, Spinner, toast, useLoad } from '../ui';

type History = { balance: number; held: number; monthEarned: number; entries: { delta: number; kind: string; note: string | null; at: string; submissionCode: string | null }[]; heldItems: { submissionCode: string; points: number; reason: string; at: string }[] };
const KIND: Record<string, string> = { earn: 'Cộng điểm lượt gửi', redeem: 'Đổi voucher', adjust: 'Điều chỉnh', release: 'Mở giữ điểm', refund: 'Hoàn điểm' };

/** M11 – Lịch sử điểm và điểm đang tạm giữ (FR-41, 43). */
export function Points() {
  const { data: h, err } = useLoad(() => api<History>('GET', '/reloop/v1/points/history'));
  return (
    <Screen title="Điểm Eco">
      {!h ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <div className="stat3">
            <div className="stat"><b>{h.balance.toLocaleString('vi-VN')}</b><span>Khả dụng</span></div>
            <div className="stat"><b>{h.held.toLocaleString('vi-VN')}</b><span>Đang tạm giữ</span></div>
            <div className="stat"><b>{h.monthEarned.toLocaleString('vi-VN')}</b><span>Tháng này</span></div>
          </div>
          {h.heldItems.length > 0 && (
            <>
              <p className="section-title">Đang tạm giữ</p>
              {h.heldItems.map((x) => (
                <div key={x.submissionCode} className="alert-warn"><b>{x.submissionCode} · {x.points} điểm</b><br />{x.reason}. ReLoop xem xét trong 3 ngày làm việc.</div>
              ))}
            </>
          )}
          <p className="section-title">Lịch sử</p>
          {h.entries.length === 0 && <p className="small muted">Chưa có giao dịch điểm.</p>}
          <section className="card tight">
            {h.entries.map((e, i) => (
              <div key={i} className="stepper-row">
                <span className="grow"><b>{e.note ?? KIND[e.kind] ?? e.kind}</b><span className="xs muted">{dt(e.at)}{e.submissionCode ? ` · ${e.submissionCode}` : ''}</span></span>
                <b className={e.delta >= 0 ? 'ok-text' : 'danger-text'}>{e.delta >= 0 ? '+' : ''}{e.delta}</b>
              </div>
            ))}
          </section>
        </>
      )}
    </Screen>
  );
}

type Mine = { code: string; points: number; redeemedAt: string; usedAt: string | null; name: string; kind: string; validTo: string };

/** M12 – Kho voucher, đổi điểm, voucher của tôi (FR-44, NFR-12). */
export function Vouchers() {
  const [tab, setTab] = useState<'store' | 'mine'>('store');
  const store = useLoad(() => api<{ balance: number; vouchers: Voucher[] }>('GET', '/reloop/v1/vouchers'));
  const mine = useLoad(() => api<{ vouchers: Mine[] }>('GET', '/reloop/v1/my-vouchers').then((r) => r.vouchers), [tab]);
  const [pick, setPick] = useState<Voucher | null>(null);
  const [done, setDone] = useState<{ code: string; voucher: string; message: string; balance: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function redeem(v: Voucher) {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ code: string; voucher: string; message: string; balance: number }>('POST', `/reloop/v1/vouchers/${v.id}/redeem`);
      setDone(r); setPick(null); store.reload();
    } catch (e) {
      const ae = e as ApiError;
      setErr(ae.message);
      if (ae.code === 'sold_out') store.reload();   // Figma M12: hết voucher, số dư giữ nguyên
    } finally { setBusy(false); }
  }

  if (done) return (
    <Screen title="Đổi voucher thành công" onBack={() => setDone(null)}>
      <div className="center-box" style={{ flex: 0 }}>
        <span className="big-icon" aria-hidden="true">🎉</span>
        <b>{done.voucher}</b>
        <div className="ticket code" aria-label="Mã voucher">{done.code}</div>
        <span className="small muted">{done.message}</span>
        <span className="small">Số dư còn {done.balance.toLocaleString('vi-VN')} điểm</span>
        <button className="btn btn-outline-green" onClick={() => { navigator.clipboard?.writeText(done.code); toast('Đã sao chép mã'); }}>Sao chép mã</button>
      </div>
      <button className="btn btn-green" onClick={() => { setDone(null); setTab('mine'); }}>Xem voucher của tôi</button>
    </Screen>
  );

  return (
    <Screen title="Đổi điểm Eco">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'store'} onClick={() => setTab('store')}>Kho voucher</button>
        <button role="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>Voucher của tôi</button>
      </div>
      {tab === 'store' && (
        !store.data ? (store.err ? <Err e={store.err} /> : <Spinner />) : (
          <>
            <div className="alert-ok">Bạn có <b>{store.data.balance.toLocaleString('vi-VN')}</b> điểm khả dụng</div>
            {store.data.vouchers.map((v) => (
              <section key={v.id} className="card">
                <div className="row between"><b>{v.name}</b><span className="pill pill-green">{v.pointsCost} điểm</span></div>
                <span className="xs muted">{v.sponsor ? `${v.sponsor} · ` : ''}HSD {new Date(v.validTo).toLocaleDateString('vi-VN')}{v.quantityLeft != null ? ` · còn ${v.quantityLeft}` : ''}</span>
                {v.conditions && <span className="xs muted">{v.conditions}</span>}
                {pick?.id === v.id ? (
                  <div className="grid2">
                    <button className="btn btn-ghost btn-sm" onClick={() => setPick(null)}>Thôi</button>
                    <button className="btn btn-green btn-sm" disabled={busy} onClick={() => redeem(v)}>{busy ? 'Đang đổi…' : `Trừ ${v.pointsCost} điểm`}</button>
                  </div>
                ) : (
                  <button className="btn btn-outline-green btn-sm" disabled={!v.canRedeem} onClick={() => { setErr(null); setPick(v); }}>{v.reason ?? 'Đổi ngay'}</button>
                )}
              </section>
            ))}
            {store.data.vouchers.length === 0 && <p className="small muted">Chưa có voucher nào đang mở.</p>}
          </>
        )
      )}
      {tab === 'mine' && (
        !mine.data ? <Spinner /> : mine.data.length === 0 ? <p className="small muted">Bạn chưa đổi voucher nào.</p> : mine.data.map((v) => (
          <section key={v.code} className="card">
            <div className="row between"><b>{v.name}</b><span className={`pill ${v.usedAt ? 'pill-gray' : 'pill-green'}`}>{v.usedAt ? 'Đã dùng' : 'Chưa dùng'}</span></div>
            <span className="code">{v.code}</span>
            <span className="xs muted">Đổi {dt(v.redeemedAt)} · {v.points} điểm · HSD {new Date(v.validTo).toLocaleDateString('vi-VN')}{v.kind === 'ride_discount' ? ' · TTAP tự chọn mã phù hợp giảm nhiều nhất' : ''}</span>
          </section>
        ))
      )}
      <Err e={err} />
    </Screen>
  );
}
