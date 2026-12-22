import { useEffect, useState } from 'react';
import { uid, type Guide } from '../../lib/api';
import { sendOrQueue } from '../../lib/queue';
import { sdk } from '../../lib/sdk';
import { Err, PhotoButton, Screen, useApp } from '../../ui';
import { cacheGuides } from './DriverHome';

// Bản dự phòng khi máy chưa từng tải hướng dẫn (giống nội dung máy chủ)
const FALLBACK: Record<string, Guide> = {
  hot: { title: 'Túi pin nóng bất thường', steps: ['Dừng xe nơi thoáng, tắt máy.', 'Đặt túi xuống đất, cách người và xe ít nhất 3 m.', 'Không mở túi, không đổ nước vào túi.', 'Chờ túi nguội và báo quản lý trước khi chạy tiếp.'] },
  leak: { title: 'Pin rò rỉ chất lỏng', steps: ['Không chạm tay trần vào chất lỏng.', 'Để túi nơi thoáng, xa đồ ăn và hành lý khách.', 'Rửa tay bằng nước sạch nếu đã chạm phải.', 'Không thả túi vào thùng, chờ quản lý hướng dẫn.'] },
  fire: { title: 'Túi pin bốc khói hoặc cháy', steps: ['Tránh xa ngay, đưa mọi người ra xa.', 'Gọi 114.', 'Không dùng nước để dập pin lithium.', 'Chỉ báo cáo trong app khi đã an toàn.'] }
};
const TYPES = [
  { id: 'hot', icon: '🌡️', label: 'Túi pin nóng' },
  { id: 'leak', icon: '💧', label: 'Rò rỉ chất lỏng' },
  { id: 'fire', icon: '🔥', label: 'Bốc khói / cháy' }
] as const;

/** FR-29, NFR-22 – Báo sự cố pin: hướng dẫn xem được khi mất mạng, báo cáo tự gửi lại khi có mạng. */
export function Incident({ submissionId }: { submissionId?: string }) {
  const { nav } = useApp();
  const [guides, setGuides] = useState<Record<string, Guide>>(FALLBACK);
  const [type, setType] = useState<'hot' | 'leak' | 'fire' | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'queued'>('idle');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    sdk.storage.get('guides').then((g) => g && setGuides(JSON.parse(g))).catch(() => {});
    cacheGuides().then(() => sdk.storage.get('guides')).then((g) => g && setGuides(JSON.parse(g))).catch(() => {});
  }, []);

  async function send() {
    if (!type) return;
    setState('busy'); setErr(null);
    const loc = await sdk.getLocation().catch(() => null);
    const base = { type, submissionId, lat: loc?.lat, lng: loc?.lng, clientIncidentId: uid() };
    try {
      // Bản lưu chờ gửi không kèm ảnh (bộ nhớ mã hóa chỉ chứa được mục nhỏ)
      const r = await sendOrQueue({ kind: 'incident', id: base.clientIncidentId, path: '/reloop/v1/driver/incidents', body: base, label: `Sự cố ${guides[type].title.toLowerCase()}` },
        { ...base, photoBase64: photo ?? undefined });
      setState(r ? 'sent' : 'queued');
    } catch (e: any) { setErr(e.message); setState('idle'); }
  }

  const g = type ? guides[type] : null;
  return (
    <Screen title="Báo sự cố pin">
      {!type && (
        <>
          <p className="small muted">Chọn tình huống để xem ngay cách xử lý an toàn. Hướng dẫn xem được cả khi mất mạng.</p>
          {TYPES.map((t) => (
            <button key={t.id} className="card list-item task" onClick={() => setType(t.id)}>
              <span className={`big-icon ${t.id === 'fire' ? 'red' : 'amber'}`} style={{ width: 44, height: 44, fontSize: 20, borderRadius: 13 }} aria-hidden="true">{t.icon}</span>
              <b className="grow">{t.label}</b><span aria-hidden="true">›</span>
            </button>
          ))}
        </>
      )}
      {g && type && (
        <>
          <section className={type === 'fire' ? 'alert-danger' : 'alert-warn'} aria-live="assertive">
            <b>{g.title}</b>
            <ol className="list" style={{ marginTop: 6 }}>{g.steps.map((s) => <li key={s} style={{ padding: '3px 0' }}>{s}</li>)}</ol>
          </section>
          {type === 'fire' && <a className="btn btn-danger" href="tel:114">Gọi 114</a>}
          {state === 'sent' && <div className="alert-ok" role="status">Đã báo quản lý. Giữ an toàn, quản lý sẽ gọi lại cho anh/chị.</div>}
          {state === 'queued' && <div className="alert-warn" role="status">Đang mất mạng: báo cáo đã lưu và sẽ tự gửi khi có sóng. Ảnh không lưu được khi mất mạng, có thể gửi bổ sung sau.</div>}
          {(state === 'idle' || state === 'busy') && (
            <>
              <PhotoButton value={photo} onChange={setPhoto} label="Chụp ảnh túi (khi an toàn)" />
              <Err e={err} />
              <div className="bottom">
                <button className="btn btn-danger" disabled={state === 'busy'} onClick={send}>{state === 'busy' ? 'Đang gửi…' : 'Gửi báo cáo sự cố'}</button>
                <button className="btn btn-ghost" onClick={() => setType(null)}>Chọn tình huống khác</button>
              </div>
            </>
          )}
          {(state === 'sent' || state === 'queued') && <button className="btn btn-green" onClick={() => nav.reset({ name: 'd-home' })}>Về trang ReLoop</button>}
        </>
      )}
    </Screen>
  );
}
