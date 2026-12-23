import { useState } from 'react';
import { api, vnd } from '../api';
import { Badge, Err, Field, Kpi, Modal, Page, Spinner, useAction, useLoad, type Tone } from '../ui';

type V = { id: string; name: string; sponsor: string; kind: string; pointsCost: number; valueVnd: number; vehicleScope: 'all' | 'bike' | 'car'; discountPct: number | null; quantityTotal: number | null; quantityLeft: number | null; redeemed: number; used: number; validTo: string; conditions: string | null; status: string };
const ST: Record<string, [string, Tone]> = { open: ['Đang mở', 'green'], closed: ['Đã đóng', 'gray'], expired: ['Hết hạn', 'gray'], sold_out: ['Hết số lượng', 'amber'] };

/** Figma A7 – voucher tài trợ: nhập, theo dõi đổi / dùng, đóng (FR-44, 45). */
export function Vouchers() {
  const { data, err, reload } = useLoad(() => api<{ stats: { open: number; monthRedeemed: number; redeemed: number; used: number; pointsRedeemed: number }; vouchers: V[] }>('GET', '/vouchers'));
  const [add, setAdd] = useState(false);
  const close = useAction();
  return (
    <Page title="Voucher" sub="Voucher do nhà tài trợ cấp, khách đổi bằng điểm Eco" actions={<button className="btn" onClick={() => setAdd(true)}>Nhập voucher</button>}>
      {!data ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <div className="kpis">
            <Kpi label="Đang mở" value={data.stats.open} /><Kpi label="Đổi trong tháng" value={data.stats.monthRedeemed} />
            <Kpi label="Đã dùng / đã đổi" value={`${data.stats.used}/${data.stats.redeemed}`} /><Kpi label="Điểm đã đổi" value={data.stats.pointsRedeemed.toLocaleString('vi-VN')} />
          </div>
          <div className="table-wrap"><table>
            <thead><tr><th>Voucher</th><th>Loại</th><th className="num">Điểm</th><th className="num">Giá trị</th><th className="num">Còn / tổng</th><th className="num">Đổi · dùng</th><th>Hạn</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>{data.vouchers.map((v) => (
              <tr key={v.id}>
                <td><b>{v.name}</b><div className="xs muted">{v.sponsor} · <span className="mono">{v.id}</span></div></td>
                <td>{v.kind === 'ride_discount' ? ({ bike: 'TTAP Bike', car: 'TTAP Car', all: 'Mọi loại xe' })[v.vehicleScope] : 'Đối tác'}</td>
                <td className="num">{v.pointsCost}</td><td className="num">{v.discountPct ? `${v.discountPct}% · tối đa ` : ''}{vnd(v.valueVnd)}</td>
                <td className="num">{v.quantityTotal == null ? 'Không giới hạn' : `${v.quantityLeft}/${v.quantityTotal}`}</td>
                <td className="num">{v.redeemed} · {v.used}</td><td>{new Date(v.validTo).toLocaleDateString('vi-VN')}</td>
                <td><Badge tone={ST[v.status]?.[1]}>{ST[v.status]?.[0] ?? v.status}</Badge></td>
                <td className="num">{v.status === 'open' && <button className="btn ghost sm" disabled={close.busy} onClick={() => confirm(`Đóng ${v.name}? Khách không đổi thêm được, mã đã đổi vẫn dùng được.`) && close.run(() => api('POST', `/vouchers/${v.id}/close`)).then(reload)}>Đóng</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
      {add && <AddVoucher onClose={() => setAdd(false)} onDone={() => { setAdd(false); reload(); }} />}
    </Page>
  );
}

function AddVoucher({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const next = new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10);
  const [f, setF] = useState({ name: '', sponsor: '', kind: 'partner', vehicleScope: 'all', discountPct: '', pointsCost: '100', valueVnd: '20000', quantity: '100', unlimited: false, validTo: next, conditions: '' });
  const ride = f.kind === 'ride_discount';
  const pct = ride && f.discountPct ? Number(f.discountPct) : null;
  const a = useAction();
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Modal title="Nhập voucher" onClose={onClose}>
      <Field label="Tên voucher"><input className="input" value={f.name} onChange={set('name')} placeholder="Giảm 20.000đ chuyến xe máy" /></Field>
      <div className="grid2">
        <Field label="Nhà tài trợ"><input className="input" value={f.sponsor} onChange={set('sponsor')} /></Field>
        <Field label="Loại"><select className="input" value={f.kind} onChange={set('kind')}><option value="partner">Đối tác (mã riêng)</option><option value="ride_discount">Giảm chuyến TTAP</option></select></Field>
        <Field label="Điểm để đổi"><input className="input" type="number" value={f.pointsCost} onChange={set('pointsCost')} /></Field>
        {ride && <>
          <Field label="Loại xe áp dụng">
            <select className="input" value={f.vehicleScope} onChange={set('vehicleScope')}>
              <option value="all">Mọi loại xe</option><option value="bike">TTAP Bike</option><option value="car">TTAP Car (4 và 7 chỗ)</option>
            </select>
          </Field>
          <Field label="Giảm theo % (nếu có)"><input className="input" type="number" min="1" max="100" placeholder="Để trống nếu giảm số tiền cố định" value={f.discountPct} onChange={set('discountPct')} /></Field>
        </>}
        <Field label={pct !== null ? 'Mức giảm tối đa (đ)' : 'Giá trị (đ)'}><input className="input" type="number" value={f.valueVnd} onChange={set('valueVnd')} /></Field>
        <Field label="Số lượng"><input className="input" type="number" disabled={f.unlimited} value={f.quantity} onChange={set('quantity')} /><label className="row gap8 xs"><input type="checkbox" checked={f.unlimited} onChange={set('unlimited')} /> Không giới hạn</label></Field>
        <Field label="Hạn dùng"><input className="input" type="date" value={f.validTo} onChange={set('validTo')} /></Field>
      </div>
      <Field label="Điều kiện"><textarea className="input" value={f.conditions} onChange={set('conditions')} /></Field>
      <Err e={a.err} />
      <button className="btn" disabled={a.busy || f.name.length < 3 || f.sponsor.length < 2 || (ride && !(Number(f.valueVnd) > 0)) || (pct !== null && (!Number.isInteger(pct) || pct < 1 || pct > 100))} onClick={() => a.run(() => api('POST', '/vouchers', {
        name: f.name, sponsor: f.sponsor, kind: f.kind, vehicleScope: ride ? f.vehicleScope : 'all', discountPct: pct, pointsCost: Number(f.pointsCost), valueVnd: Number(f.valueVnd), quantity: f.unlimited ? null : Number(f.quantity), validTo: f.validTo, conditions: f.conditions || undefined
      })).then((r) => r && onDone())}>Nhập voucher</button>
    </Modal>
  );
}
