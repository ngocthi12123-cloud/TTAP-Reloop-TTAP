import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, dt, kg } from '../api';
import { orderTone, type Order } from './Collector';
import { Badge, Bar, Empty, Err, Field, Modal, Page, Spinner, Tabs, useAction, useLoad } from '../ui';

type Bin = { binId: string; name: string; qrCode: string; lat: number; lng: number; openHours: string; capacityGrams: number; fillGrams: number; fillPct: number; hidden: boolean; status: string; lastCleanedAt: string | null; lastSeenAt: string | null; compartments: { slot: number; group: string }[]; lastCleaning: { removedGrams: number; collector: string | null; cleanedAt: string } | null; openOrder: Order | null };

/** Figma A5 – thùng thu gom: mức đầy, cảnh báo gần đầy, xác nhận dọn, thêm / sửa / gỡ (FR-48 – 50). */
export function Bins() {
  const { data, err, reload } = useLoad(() => api<{ bins: Bin[]; alerts: { binId: string; message: string; fillPct: number; hasOrder: boolean }[]; nearFullPct: number }>('GET', '/bins'), [], 20_000);
  const [order, setOrder] = useState<Bin | null>(null);
  const [ordersKey, setOrdersKey] = useState(0);
  const refresh = () => { reload(); setOrdersKey((k) => k + 1); };
  const [edit, setEdit] = useState<Bin | 'new' | null>(null);
  const [label, setLabel] = useState<Bin | null>(null);
  const [clean, setClean] = useState<Bin | null>(null);
  const [secret, setSecret] = useState<{ binId: string; deviceSecret: string } | null>(null);
  const rm = useAction();

  return (
    <Page title="Thùng thu gom" sub={data ? `Cảnh báo khi đầy từ ${data.nearFullPct}% · thùng đầy 100% tự ẩn khỏi gợi ý cho tài xế` : undefined} actions={<button className="btn" onClick={() => setEdit('new')}>Thêm thùng</button>}>
      {data?.alerts.map((a) => {
        const b = data.bins.find((x) => x.binId === a.binId);
        return (
          <div key={a.binId} className={`row between gap8 ${a.fillPct >= 100 ? 'note-bad' : 'note-warn'}`}>
            <span>{a.message}</span>
            {!a.hasOrder && b && <button className="btn sm" onClick={() => setOrder(b)}>Báo thu gom</button>}
          </div>
        );
      })}
      {!data ? (err ? <Err e={err} /> : <Spinner />) : (
        <div className="table-wrap"><table>
          <thead><tr><th>Thùng</th><th>Giờ mở</th><th>Ngăn</th><th style={{ width: 200 }}>Mức đầy</th><th>Lần dọn gần nhất</th><th>Thiết bị</th><th></th></tr></thead>
          <tbody>{data.bins.map((b) => (
            <tr key={b.binId}>
              <td><b>{b.name}</b>
                <div className="row gap8">
                  <span className="xs muted mono">{b.binId}</span>
                  {b.status !== 'removed' && <button className="btn outline sm" aria-label={`Mã QR của ${b.binId}`} onClick={() => setLabel(b)}>Mã QR</button>}
                </div>
                {b.status === 'removed' && <Badge>Đã gỡ</Badge>}{b.hidden && b.status !== 'removed' && <Badge tone="red">Ẩn khỏi gợi ý</Badge>}
              </td>
              <td>{b.openHours}</td>
              <td className="xs">{b.compartments.map((c) => `${c.slot}:${c.group}`).join(' · ')}</td>
              <td><div className="row gap8"><div style={{ flex: 1 }}><Bar pct={b.fillPct} warnAt={data.nearFullPct} /></div><b>{b.fillPct}%</b></div><span className="xs muted">{kg(b.fillGrams)} / {kg(b.capacityGrams)}</span></td>
              <td className="xs">{b.openOrder && <div style={{ marginBottom: 4 }}><Badge tone={orderTone(b.openOrder.status)}>{b.openOrder.code} · {b.openOrder.statusLabel}</Badge></div>}{b.lastCleaning ? `${dt(b.lastCleaning.cleanedAt)} · ${kg(b.lastCleaning.removedGrams)}${b.lastCleaning.collector ? ` · ${b.lastCleaning.collector}` : ''}` : '—'}</td>
              <td className="xs">{b.lastSeenAt ? `kết nối ${dt(b.lastSeenAt)}` : 'chưa kết nối'}</td>
              <td className="num">{b.status !== 'removed' && <div className="row gap8" style={{ justifyContent: 'flex-end' }}>
                {!b.openOrder && <button className="btn outline sm" onClick={() => setOrder(b)}>Báo thu gom</button>}
                <button className="btn sm" onClick={() => setClean(b)}>Đã dọn</button>
                <button className="btn outline sm" onClick={() => setEdit(b)}>Sửa</button>
                <button className="btn ghost sm" disabled={rm.busy} onClick={() => confirm(`Gỡ thùng ${b.name}? Thùng sẽ không xuất hiện trong gợi ý nữa.`) && rm.run(() => api('POST', `/bins/${b.binId}/remove`)).then(reload)}>Gỡ</button>
              </div>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Err e={rm.err} />
      {label && <BinLabel bin={label} onClose={() => setLabel(null)} />}
      {edit && <BinForm bin={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={(s) => { setEdit(null); reload(); if (s) setSecret(s); }} />}
      {clean && <CleanModal b={clean} onClose={() => setClean(null)} onDone={() => { setClean(null); refresh(); }} />}
      {order && <OrderModal b={order} onClose={() => setOrder(null)} onDone={() => { setOrder(null); refresh(); }} />}
      <Orders key={ordersKey} onChange={reload} />
      {secret && (
        <Modal title="Khóa thiết bị cho thùng mới" onClose={() => setSecret(null)}>
          <p>Cài khóa này vào thiết bị thùng <b className="mono">{secret.binId}</b>. Khóa chỉ hiện <b>một lần</b>, ReLoop không lưu bản đọc được ở web quản trị.</p>
          <pre className="json mono">{secret.deviceSecret}</pre>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(secret.deviceSecret); setSecret(null); }}>Sao chép và đóng</button>
        </Modal>
      )}
    </Page>
  );
}

function BinLabel({ bin, onClose }: { bin: Bin; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(bin.qrCode, { margin: 5, width: 930, errorCorrectionLevel: 'H' })
      .then(data => { if (active) setUrl(data); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [bin.qrCode]);
  return (
    <Modal title="Mã QR dán trên thùng" onClose={onClose}>
      {failed ? <div className="note-bad">Không tạo được ảnh. Hãy kiểm tra mã QR trong thông tin thùng.</div> : !url ? <Spinner /> : (
        <>
          <div className="bin-print">
            <b>ReLoop Battery · Thùng thu gom</b>
            <img src={url} alt={`Mã QR thùng ${bin.binId}`} />
            <strong className="mono">{bin.binId}</strong>
            <span>{bin.name}</span>
            <span className="muted">Mở ReLoop trong TTAP để quét mã thùng.</span>
          </div>
          <div className="row gap8 no-print" style={{ justifyContent: 'center' }}>
            <a className="btn outline" href={url} download={`${bin.binId}.png`}>Tải PNG</a>
            <button className="btn" onClick={() => window.print()}>In mã thùng</button>
          </div>
        </>
      )}
    </Modal>
  );
}

function BinForm({ bin, onClose, onDone }: { bin: Bin | null; onClose: () => void; onDone: (s?: { binId: string; deviceSecret: string }) => void }) {
  const [f, setF] = useState({
    binId: bin?.binId ?? 'BIN-', name: bin?.name ?? '', qrCode: bin?.qrCode ?? '', lat: String(bin?.lat ?? ''), lng: String(bin?.lng ?? ''),
    allDay: !bin || bin.openHours === '24/7', openFrom: bin?.openHours !== '24/7' ? bin?.openHours.split('–')[0] ?? '07:00' : '07:00', openTo: bin?.openHours !== '24/7' ? bin?.openHours.split('–')[1] ?? '21:00' : '21:00',
    capacityKg: String((bin?.capacityGrams ?? 40000) / 1000), compartments: bin?.compartments.map((c) => `${c.slot}:${c.group}`).join(', ') ?? '1:G1, 2:G2'
  });
  const a = useAction();
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function save() {
    const compartments = f.compartments.split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [slot, group] = x.split(':'); return { slot: Number(slot), group: group?.trim() }; });
    const body = { name: f.name, qrCode: f.qrCode || f.binId, lat: Number(f.lat), lng: Number(f.lng), openFrom: f.allDay ? null : f.openFrom, openTo: f.allDay ? null : f.openTo, capacityKg: Number(f.capacityKg), compartments };
    const r = await a.run(() => bin ? api('PATCH', `/bins/${bin.binId}`, body) : api<{ binId: string; deviceSecret: string }>('POST', '/bins', { ...body, binId: f.binId }));
    if (r) onDone(bin ? undefined : (r as any));
  }
  return (
    <Modal title={bin ? `Sửa ${bin.name}` : 'Thêm thùng thu gom'} onClose={onClose} wide>
      <div className="grid3">
        <Field label="Mã thùng"><input className="input mono" disabled={!!bin} value={f.binId} onChange={set('binId')} /></Field>
        <Field label="Tên / địa chỉ"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label="Mã QR dán trên thùng" hint="Để trống = dùng mã thùng"><input className="input mono" value={f.qrCode} onChange={set('qrCode')} /></Field>
        <Field label="Vĩ độ"><input className="input" value={f.lat} onChange={set('lat')} /></Field>
        <Field label="Kinh độ"><input className="input" value={f.lng} onChange={set('lng')} /></Field>
        <Field label="Sức chứa (kg)"><input className="input" type="number" value={f.capacityKg} onChange={set('capacityKg')} /></Field>
        <Field label="Giờ mở cửa"><label className="row gap8"><input type="checkbox" checked={f.allDay} onChange={set('allDay')} /> Mở 24/7</label></Field>
        {!f.allDay && <Field label="Từ"><input className="input" type="time" value={f.openFrom} onChange={set('openFrom')} /></Field>}
        {!f.allDay && <Field label="Đến"><input className="input" type="time" value={f.openTo} onChange={set('openTo')} /></Field>}
      </div>
      <Field label="Ngăn và nhóm pin" hint="Dạng ngăn:nhóm, cách nhau dấu phẩy. G1 = pin thường, G2 = pin lithium"><input className="input mono" value={f.compartments} onChange={set('compartments')} /></Field>
      <Err e={a.err} />
      <button className="btn" disabled={a.busy} onClick={save}>{bin ? 'Lưu thay đổi' : 'Thêm thùng'}</button>
    </Modal>
  );
}

function CleanModal({ b, onClose, onDone }: { b: Bin; onClose: () => void; onDone: () => void }) {
  const [removed, setRemoved] = useState(String(b.fillGrams / 1000));
  const [collector, setCollector] = useState('');
  const a = useAction();
  return (
    <Modal title={`Xác nhận đã dọn ${b.name}`} onClose={onClose}>
      <p className="muted">Mức đầy về 0% và thùng hiện lại trong gợi ý. Số cân gửi trễ của lệnh trước lúc dọn sẽ bị bỏ qua (NFR-11).</p>
      <div className="grid2">
        <Field label="Khối lượng thu (kg)"><input className="input" type="number" min="0.001" max="1000" step="0.001" required value={removed} onChange={(e) => setRemoved(e.target.value)} /></Field>
        <Field label="Đơn vị thu gom"><input className="input" value={collector} onChange={(e) => setCollector(e.target.value)} placeholder="VD: URENCO" /></Field>
      </div>
      <Err e={a.err} />
      <button className="btn" disabled={a.busy || !(Number(removed) >= 0.001 && Number(removed) <= 1000)} onClick={() => a.run(() => api('POST', `/bins/${b.binId}/cleanings`, { removedKg: Number(removed), collector: collector || undefined })).then((r) => r && onDone())}>Xác nhận đã dọn</button>
    </Modal>
  );
}

function OrderModal({ b, onClose, onDone }: { b: Bin; onClose: () => void; onDone: () => void }) {
  const cs = useLoad(() => api<{ collectors: { id: string; name: string; phone: string; active: boolean }[] }>('GET', '/collectors'), []);
  const [collectorId, setCollectorId] = useState('');
  const [note, setNote] = useState('');
  const a = useAction();
  const list = cs.data?.collectors.filter((c) => c.active) ?? [];
  return (
    <Modal title={`Báo thu gom · ${b.name}`} onClose={onClose}>
      <p className="muted">Thùng đang đầy {b.fillPct}% ({kg(b.fillGrams)}). Lệnh hiện ngay trên trang của đơn vị thu gom; đơn vị đến lấy, quét mã thùng và nhập số kg thì thùng tự về 0%.</p>
      <Field label="Đơn vị thu gom">
        <select className="input" value={collectorId} onChange={(e) => setCollectorId(e.target.value)}>
          <option value="">Tự chọn theo khu vực</option>
          {list.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}
        </select>
      </Field>
      <Field label="Ghi chú cho đơn vị (không bắt buộc)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: Lấy trước 17h, gửi xe ở hẻm bên phải" /></Field>
      <Err e={a.err} />
      <button className="btn" disabled={a.busy} onClick={() => a.run(() => api('POST', `/bins/${b.binId}/collection-orders`, { collectorId: collectorId || undefined, note: note || undefined })).then((r) => r && onDone())}>Gửi lệnh thu gom</button>
    </Modal>
  );
}

function Orders({ onChange }: { onChange: () => void }) {
  const [tab, setTab] = useState<'open' | 'collected' | 'all'>('open');
  const { data, err, reload } = useLoad(() => api<{ orders: Order[] }>('GET', `/collection-orders?status=${tab}`), [tab], 20_000);
  const a = useAction();
  return (
    <section style={{ marginTop: 28 }}>
      <div className="row between"><h3>Lệnh thu gom</h3><Tabs value={tab} onChange={setTab} items={[{ id: 'open', label: 'Đang mở' }, { id: 'collected', label: 'Đã thu gom' }, { id: 'all', label: 'Tất cả' }]} /></div>
      {!data ? (err ? <Err e={err} /> : <Spinner />) : data.orders.length === 0 ? <Empty>Không có lệnh.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Lệnh</th><th>Thùng</th><th>Đơn vị</th><th>Nguồn</th><th>Lúc báo</th><th>Trạng thái</th><th className="num">Đã lấy</th><th></th></tr></thead>
          <tbody>{data.orders.map((o) => (
            <tr key={o.id}>
              <td className="mono">{o.code}</td>
              <td>{o.bin.name}<div className="xs muted">lúc báo {o.fillPctAt}% · hiện {o.bin.fillPct}%</div></td>
              <td>{o.collector.name}<div className="xs muted">{o.collector.phone}</div></td>
              <td>{o.trigger === 'auto' ? 'Tự động' : 'Quản trị'}</td>
              <td>{dt(o.createdAt)}</td>
              <td><Badge tone={orderTone(o.status)}>{o.statusLabel}</Badge>{o.note && <div className="xs muted">{o.note}</div>}</td>
              <td className="num">{o.collectedGrams != null ? kg(o.collectedGrams) : '—'}<div className="xs muted">{dt(o.collectedAt)}</div></td>
              <td className="num">{['sent', 'accepted'].includes(o.status) && <button className="btn ghost sm" disabled={a.busy} onClick={() => confirm(`Hủy lệnh ${o.code}?`) && a.run(() => api('POST', `/collection-orders/${o.id}/cancel`)).then(() => { reload(); onChange(); })}>Hủy</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Err e={a.err} />
    </section>
  );
}
