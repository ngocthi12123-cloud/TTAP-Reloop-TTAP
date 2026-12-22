import { useState } from 'react';
import { api, type Catalog } from '../lib/api';
import { sdk } from '../lib/sdk';
import { Err, Screen, Spinner, toast, useApp, useLoad } from '../ui';

/** M7 – Loại pin được nhận và cách chuẩn bị (FR-03, 59). */
export function Guide() {
  const { data: c, err } = useLoad(() => api<Catalog>('GET', '/reloop/v1/battery-types'));
  return (
    <Screen title="Hướng dẫn gửi pin">
      {!c ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <p className="section-title">Được nhận</p>
          <section className="card tight">
            {c.types.map((t) => <div className="stepper-row" key={t.id}><span className="big-icon" style={{ width: 36, height: 36, fontSize: 16, borderRadius: 11 }} aria-hidden="true">🔋</span><span className="grow"><b>{t.name}</b><span className="xs muted">≈{t.unitWeight} g/viên</span></span></div>)}
          </section>
          <p className="section-title">Không nhận</p>
          <div className="chips">{c.hazards.map((h) => <span key={h.id} className="chip chip-danger">{h.label}</span>)}</div>
          <p className="section-title">Chuẩn bị trước khi đưa tài xế</p>
          <ol className="card list">{c.preparation.map((p) => <li key={p} className="small" style={{ padding: '4px 0' }}>{p}</li>)}</ol>
          <div className="alert-info">Tối đa {c.maxPerSubmission} viên mỗi lượt. Điểm Eco được cộng theo số cân thực tế của thùng, không theo số viên khai báo.</div>
        </>
      )}
    </Screen>
  );
}

/** M13 – Câu hỏi thường gặp (FR-59). */
export function Faq() {
  const { data, err } = useLoad(() => api<{ faq: { q: string; a: string }[] }>('GET', '/reloop/v1/faq'));
  const { nav } = useApp();
  return (
    <Screen title="Câu hỏi thường gặp">
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.faq.map((f) => (
        <details key={f.q} className="faq"><summary>{f.q}</summary><p>{f.a}</p></details>
      ))}
      <button className="btn btn-outline-green" onClick={() => nav.go({ name: 'complaints' })}>Vẫn cần hỗ trợ? Gửi khiếu nại</button>
    </Screen>
  );
}

type Privacy = { status: string; openSubmissions: number; deletionRequest: null | { status: string; createdAt: string } };

/** M14 – Quyền riêng tư: tắt tính năng ReLoop và yêu cầu xóa dữ liệu (FR-61, NFR-18). */
export function Privacy() {
  const { nav } = useApp();
  const { data: p, err, reload } = useLoad(() => api<Privacy>('GET', '/reloop/v1/me/privacy'));
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState<string | null>(null);

  async function run(path: string, ask: string) {
    if (!confirm(ask)) return;
    setBusy(true); setE2(null);
    try { const r = await api<{ message: string }>('POST', path); toast(r.message); await reload(); }
    catch (e: any) { setE2(e.message); } finally { setBusy(false); }
  }

  return (
    <Screen title="Quyền riêng tư">
      <section className="card">
        <b>ReLoop chỉ nhận những dữ liệu này từ TTAP</b>
        <ul className="list small"><li>Mã tài khoản TTAP (không có tên, số điện thoại)</li><li>Mã chuyến có gửi pin</li><li>Vị trí lúc tài xế nhận túi và thả vào thùng</li></ul>
        <span className="xs muted">Ảnh khiếu nại và ảnh sự cố được lưu mã hóa. Nhật ký thao tác không ghi tọa độ chi tiết.</span>
      </section>
      {!p ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <section className="card">
            <div className="row between"><b>Tính năng ReLoop</b><span className={`pill ${p.status === 'disabled' ? 'pill-gray' : 'pill-green'}`}>{p.status === 'disabled' ? 'Đã tắt' : 'Đang bật'}</span></div>
            {p.status !== 'disabled' ? (
              <>
                <span className="small muted">Tắt rồi thì app TTAP không hỏi gửi pin và không xin vị trí cho ReLoop. Điểm Eco vẫn giữ.</span>
                {p.openSubmissions > 0 && <div className="alert-warn">Bạn còn {p.openSubmissions} lượt gửi đang xử lý. Chờ hoàn tất rồi mới tắt được.</div>}
                <button className="btn btn-outline-danger" disabled={busy || p.openSubmissions > 0} onClick={() => run('/reloop/v1/me/disable', 'Tắt tính năng ReLoop trên tài khoản này?')}>Tắt ReLoop</button>
              </>
            ) : (
              <button className="btn btn-green" onClick={() => nav.go({ name: 'consent' })}>Bật lại ReLoop</button>
            )}
          </section>
          <section className="card">
            <b>Yêu cầu xóa dữ liệu</b>
            <span className="small muted">Áp dụng cho dữ liệu do ReLoop quản lý. Dữ liệu chuyến xe do TTAP quản lý theo chính sách của TTAP. Xử lý trong 30 ngày.</span>
            {p.deletionRequest ? (
              <div className="alert-ok">Đã gửi yêu cầu ngày {new Date(p.deletionRequest.createdAt).toLocaleDateString('vi-VN')} · {p.deletionRequest.status === 'pending' ? 'Đang chờ xử lý' : 'Đã xử lý'}</div>
            ) : (
              <button className="btn btn-outline-danger" disabled={busy || p.status !== 'disabled'} onClick={() => run('/reloop/v1/me/data-deletion', 'Gửi yêu cầu xóa dữ liệu ReLoop? Lịch sử điểm và lượt gửi sẽ bị xóa sau khi xử lý.')}>
                {p.status !== 'disabled' ? 'Tắt ReLoop trước để yêu cầu xóa' : 'Gửi yêu cầu xóa dữ liệu'}
              </button>
            )}
          </section>
          <button className="btn btn-ghost" onClick={() => sdk.close()}>Quản lý quyền miniapp trong Tài khoản TTAP ›</button>
        </>
      )}
      <Err e={e2} />
    </Screen>
  );
}
