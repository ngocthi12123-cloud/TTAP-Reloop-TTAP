import { useState } from 'react';
import { api } from '../lib/api';
import { sdk } from '../lib/sdk';
import { useLoad } from '../ui';

type DemoBin = { binId: string; name: string; lat: number; lng: number };

export function useBinScan() {
  const { data, err, reload } = useLoad(() => api<{ bins: DemoBin[] }>('GET', '/reloop/v1/bins/demo-locations'));
  const [id, select] = useState('');
  const selected = data?.bins.find(b => b.binId === id);
  const position = () => selected ? Promise.resolve({ lat: selected.lat, lng: selected.lng }) : sdk.getLocation(true);

  async function scan() {
    const { code } = await sdk.scanQR('Quét mã QR trên thùng',
      selected ? `Đưa mã của thùng ${selected.binId} vào khung.` : 'Đưa mã QR ở mặt trước thùng vào khung.', true);
    if (/^TAG-/i.test(code)) throw new Error('Đây là tem túi. Hãy quét mã QR trên thùng trước.');
    if (code.length < 3 || code.length > 60) throw new Error('Mã không hợp lệ. Hãy quét lại mã trên thùng ReLoop.');
    return { binQr: code, demoBinId: selected?.binId, ...await position() };
  }

  const picker = (busy: boolean, resetError: () => void) => err ? (
    <section className="card">
      <span className="small muted">Đang dùng GPS hiện tại. Chưa tải được danh sách thùng.</span>
      <button type="button" disabled={busy} className="btn btn-outline-green btn-sm" onClick={reload}>Tải lại danh sách thùng</button>
    </section>
  ) : data?.bins.length ? (
    <section className="card bin-location">
      <label htmlFor="bin-where" className="row between">
        <b>Vị trí khi quét</b>
        <span className={selected ? 'pill pill-amber' : 'pill pill-green'}>{selected ? 'Theo thùng' : 'GPS hiện tại'}</span>
      </label>
      <select className="input" id="bin-where" value={id} onChange={e => { select(e.target.value); resetError(); }} disabled={busy}>
        <option value="">Dùng GPS hiện tại</option>
        {data.bins.map(b => <option key={b.binId} value={b.binId}>{b.binId} · {b.name}</option>)}
      </select>
      <span className="small muted">{selected
        ? `Đang dùng tọa độ của ${selected.name}. Vẫn cần quét đúng QR ${selected.binId}.`
        : 'Đứng gần thùng rồi quét mã QR trên thùng.'}</span>
    </section>
  ) : null;
  return { id, position, scan, picker, selected };
}

export function BinProgress({ status }: { status: string }) {
  const current = ['sent', 'opened', 'weighed'].indexOf(status);
  if (current < 0) return null;
  return (
    <ol className="bin-progress" aria-label="Tiến độ thả pin">
      {['Mở ngăn', 'Chờ cân', 'Kết quả'].map((label, i) =>
        <li key={label} aria-current={i === current ? 'step' : undefined} className={i <= current ? 'reached' : ''}>
          <span>{i < current ? '✓' : i + 1}</span>{label}
        </li>
      )}
    </ol>
  );
}

export function WaitForScale({ status, ageSec }: { status: string; ageSec: number }) {
  if (status !== 'opened' || ageSec < 15) return null;
  return (
    <div className="alert-warn" role="status">
      Chưa có số cân. Nếu đã bỏ pin, bạn chỉ cần đóng nắp và chờ kết quả. Đừng bỏ pin hoặc quét lại.
    </div>
  );
}
