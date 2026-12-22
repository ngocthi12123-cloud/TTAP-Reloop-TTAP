import { useEffect, useState } from 'react';
import { api, type SubmissionFull } from '../lib/api';
import { sdk } from '../lib/sdk';
import { Err, Screen, Spinner, toast, useApp, useLoad } from '../ui';

type NearBin = { binId: string; name: string; lat: number; lng: number; openHours: string; openNow: boolean; distanceM: number };
type History = { entries: { delta: number; kind: string; note: string | null; at: string; submissionCode: string | null }[] };

const distLabel = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`);
const ago = (s: string) => {
  const d = Math.floor((Date.now() - new Date(s).getTime()) / 86_400_000);
  return d <= 0 ? 'hôm nay' : d === 1 ? 'hôm qua' : `${d} ngày trước`;
};

/**
 * Thẻ "Tài xế không nhận pin chuyến này" (Figma: Thông báo).
 * Lượt gửi đang "Chờ ghép"; khách chọn: ghép chuyến kế tiếp (mặc định), tự mang đến thùng gần nhất, hoặc hủy.
 */
export function HeldCard({ s, onChanged }: { s: SubmissionFull; onChanged: (s: SubmissionFull) => void }) {
  const { host, nav } = useApp();
  const [bin, setBin] = useState<NearBin | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);
  const [confirmDrop, setConfirmDrop] = useState(false);

  useEffect(() => {
    sdk.getLocation()
      .catch(() => host.pickup ?? null)
      .then((p) => (p ? api<{ bins: NearBin[] }>('GET', `/reloop/v1/bins/nearby?lat=${p.lat}&lng=${p.lng}`) : null))
      .then((r) => setBin(r?.bins[0] ?? null))
      .catch(() => {});
  }, [host.pickup]);

  async function choose(choice: 'next_trip' | 'self_drop') {
    setBusy(true);
    try {
      const r = await api<SubmissionFull>('POST', `/reloop/v1/submissions/${s.id}/hold-choice`, { choice });
      if (choice === 'next_trip') { setKept(true); toast('Đã giữ khai báo. Lần đặt xe tới sẽ tự gửi kèm khi có tài xế ReLoop.'); onChanged(r); }
      else { onChanged(r); nav.go({ name: 'self-drop', submissionId: s.id }); }
    } catch (e: any) { toast(e.message); } finally { setBusy(false); setConfirmDrop(false); }
  }
  async function cancel() {
    if (!confirm(`Hủy lượt gửi ${s.code}? Khai báo sẽ bị xóa khỏi danh sách chờ.`)) return;
    setBusy(true);
    try { onChanged(await api<SubmissionFull>('POST', `/reloop/v1/submissions/${s.id}/cancel`)); toast('Đã hủy lượt gửi'); }
    catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }

  const at = s.held?.at ? new Date(s.held.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <section className="notice-card" aria-labelledby={`held-${s.id}`}>
      <div className="notice-head">
        <span className="notice-ico" aria-hidden="true">!</span>
        <span className="grow">
          <b id={`held-${s.id}`}>Tài xế không nhận pin chuyến này</b>
          <span className="xs">{s.held?.reason ?? 'Tài xế không nhận pin'}{at ? ` · ${at}` : ''}</span>
        </span>
      </div>
      <p className="small">Lượt gửi <b>#{s.code}</b> ({s.totalCount} viên) đã quay về “Chờ ghép”. Bạn muốn:</p>

      <button className={`choice ${kept ? 'chosen' : ''}`} disabled={busy} onClick={() => choose('next_trip')}>
        <span className="choice-ico green" aria-hidden="true">⟳</span>
        <span className="grow"><b>Ghép ở chuyến xe kế tiếp</b><span className="xs muted">{kept ? 'Đã chọn · tự gửi kèm lần đặt xe tới' : 'Giữ nguyên khai báo · tự gửi kèm lần đặt xe tới'}</span></span>
        <span aria-hidden="true">{kept ? '✓' : '›'}</span>
      </button>

      <button className="choice" disabled={busy || !bin} onClick={() => setConfirmDrop(true)}>
        <span className="choice-ico green" aria-hidden="true">♻</span>
        <span className="grow"><b>Tự mang đến thùng gần nhất</b>
          <span className="xs muted">{bin ? `${bin.name} · ${distLabel(bin.distanceM)}` : 'Đang tìm thùng gần bạn…'}</span></span>
        <span aria-hidden="true">›</span>
      </button>
      {confirmDrop && bin && (
        <div className="drop-confirm" role="dialog" aria-label="Tự mang đến thùng">
          <b>{bin.name}</b>
          <span className="xs muted">Cách {distLabel(bin.distanceM)} · mở {bin.openHours}{bin.openNow ? '' : ' (đang đóng cửa)'}</span>
          <span className="xs">Khai báo không tự gửi kèm chuyến sau nữa. Tới thùng, quét mã QR trên thùng để mở ngăn; thùng cân xong là <b>cộng điểm Eco</b> như khi gửi qua tài xế.</span>
          <div className="grid2">
            <button className="btn btn-outline-green btn-sm" onClick={() => setConfirmDrop(false)}>Thôi</button>
            <button className="btn btn-green btn-sm" disabled={busy} onClick={() => choose('self_drop')}>Tự mang đến thùng</button>
          </div>
        </div>
      )}

      <button className="choice" disabled={busy} onClick={cancel}>
        <span className="choice-ico red" aria-hidden="true">✕</span>
        <span className="grow"><b>Hủy lượt gửi</b></span>
        <span aria-hidden="true">›</span>
      </button>
    </section>
  );
}

/** Figma – EcoBattery › Thông báo: thẻ lượt gửi "Chờ ghép" ở trên, các thông báo trước đó bên dưới. */
export function Notice({ submissionId }: { submissionId?: string }) {
  const { nav } = useApp();
  const subs = useLoad(() => api<{ submissions: SubmissionFull[] }>('GET', '/reloop/v1/submissions').then((r) => r.submissions));
  const hist = useLoad(() => api<History>('GET', '/reloop/v1/points/history').catch(() => ({ entries: [] })));
  const [list, setList] = useState<SubmissionFull[] | null>(null);
  useEffect(() => { if (subs.data) setList(subs.data); }, [subs.data]);

  const held = (list ?? []).filter((s) => s.status === 'held');
  const update = (n: SubmissionFull) => setList((l) => (l ?? []).map((x) => (x.id === n.id ? n : x)));
  const earlier = (hist.data?.entries ?? []).slice(0, 6);

  return (
    <Screen title="Thông báo">
      {list === null && !subs.err && <Spinner />}
      {held.map((s) => <HeldCard key={s.id} s={s} onChanged={update} />)}
      {list && held.length === 0 && (
        <div className="alert-info">Không có lượt gửi nào đang chờ ghép.{submissionId ? ' Lượt này đã được xử lý.' : ''}</div>
      )}

      <p className="section-title">Trước đó</p>
      {earlier.length === 0 && <p className="small muted">Chưa có thông báo nào khác.</p>}
      {earlier.map((e, i) => (
        <button key={i} className="card list-item note-row" onClick={() => nav.go({ name: 'points' })}>
          <span className={`choice-ico ${e.delta >= 0 ? 'green' : 'red'}`} aria-hidden="true">{e.delta >= 0 ? '✓' : '−'}</span>
          <span className="grow"><b>{e.delta >= 0 ? '+' : ''}{e.delta} điểm Eco {e.delta >= 0 ? 'đã cộng' : 'đã dùng'}</b>
            <span className="xs muted">{e.submissionCode ? `Lượt #${e.submissionCode}` : (e.note ?? 'Điểm Eco')} · {ago(e.at)}</span></span>
        </button>
      ))}
      <Err e={subs.err} />
    </Screen>
  );
}
