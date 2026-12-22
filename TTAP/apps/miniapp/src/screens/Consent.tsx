import { useEffect, useState } from 'react';
import { api, type Catalog, type Terms } from '../lib/api';

/** FR-01, 02, 03: liên kết tài khoản, đồng ý điều khoản, giới thiệu loại pin. */
export function Consent({ onAccepted, onDecline }: { onAccepted: () => void; onDecline: () => void }) {
  const [terms, setTerms] = useState<Terms | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<Terms>('GET', '/reloop/v1/terms').then(setTerms).catch(() => {});
    api<Catalog>('GET', '/reloop/v1/battery-types').then(setCatalog).catch(() => {});
  }, []);

  async function accept() {
    setBusy(true); setErr(null);
    try {
      await api('POST', '/reloop/v1/me/consent', { accepted: true });
      onAccepted();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <main className="screen">
      <h1 className="title">Pin cũ đi nhờ chuyến xe của bạn</h1>
      <p className="muted">Lần đầu dùng: liên kết tài khoản TTAP và đồng ý điều khoản. Lần sau chỉ cần khai báo.</p>

      <ol className="steps3">
        <li><b>1</b><span>Khai báo loại pin, số viên</span></li>
        <li><b>2</b><span>Bỏ pin vào túi, tài xế quét mã</span></li>
        <li><b>3</b><span>Thùng cân xong, cộng điểm Eco</span></li>
      </ol>

      <div className="grid2">
        <div className="card">
          <b className="ok-text">Được nhận</b>
          <span className="small">{catalog ? catalog.types.map((t) => t.name).join(', ') : 'Đang tải…'}</span>
        </div>
        <div className="card">
          <b className="danger-text">Không nhận</b>
          <span className="small">{catalog ? catalog.hazards.map((h) => h.label).join(', ') : '…'}</span>
        </div>
      </div>

      <div className="card">
        <div className="row gap8"><span className="veo-badge" aria-hidden="true">T</span><b>Liên kết tài khoản TTAP</b></div>
        <p className="small">Không tạo tài khoản mới. ReLoop chỉ nhận:</p>
        <ul className="small list">{terms?.dataCollected.map((d) => <li key={d}>{d}</li>)}</ul>
        <p className="small">Không nhận: {terms?.dataNotCollected.join(', ').toLowerCase()}.</p>
      </div>

      <label className="check">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>Tôi đồng ý <b className="ok-text">Điều khoản</b> và <b className="ok-text">Chính sách dữ liệu</b> của ReLoop (bản {terms?.version ?? '…'}).</span>
      </label>
      {err && <p className="error-text">{err}</p>}

      <div className="bottom">
        <button className="btn btn-green" disabled={!agreed || busy} onClick={accept}>{busy ? 'Đang lưu…' : 'Liên kết và tiếp tục'}</button>
        <button className="btn btn-ghost" onClick={onDecline}>Để sau, tính năng vẫn tắt</button>
      </div>
    </main>
  );
}
