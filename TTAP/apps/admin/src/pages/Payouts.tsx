import { api, dt, vnd } from '../api';
import { Badge, Empty, Err, Kpi, Page, Spinner, useAction, useLoad, type Tone } from '../ui';

type P = { payoutId: string; code: string; requestId: string; periodFrom: string; periodTo: string; totalAmount: number; driverCount: number; status: string; statusLabel: string; attempts: number; sentAt: string | null; confirmedAt: string | null; partnerRef: string | null };
const TONE: Record<string, Tone> = { ready: 'blue', sent: 'amber', unknown: 'amber', confirmed: 'green', failed: 'red' };

/**
 * Figma A10 – chi thưởng tài xế về ví TTAP (FR-47, NFR-15).
 * Mất phản hồi khi gửi → "Chờ đối soát": không gửi lại, bấm Đối soát để hỏi TTAP đợt chi đã vào chưa.
 */
export function Payouts() {
  const { data, err, reload } = useLoad(() => api<{ pending: { totalAmount: number; driverCount: number }; held: { totalAmount: number; count: number }; payouts: P[] }>('GET', '/payouts'), [], 15_000);
  const a = useAction();
  return (
    <Page title="Chi thưởng" sub="Gom thưởng đã ghi nhận thành đợt, gửi sang ví TTAP của tài xế. Mỗi đợt có mã yêu cầu cố định nên gửi lại không chi hai lần.">
      {!data ? (err ? <Err e={err} /> : <Spinner />) : (
        <>
          <div className="kpis">
            <Kpi label="Chờ vào đợt chi" value={vnd(data.pending.totalAmount)} sub={`${data.pending.driverCount} tài xế`} />
            <Kpi label="Đang tạm giữ (chưa chi)" value={vnd(data.held.totalAmount)} sub={`${data.held.count} lượt chờ xem xét`} tone={data.held.count ? 'warn' : undefined} />
            <Kpi label="Đợt chờ đối soát" value={data.payouts.filter((p) => ['sent', 'unknown'].includes(p.status)).length} tone={data.payouts.some((p) => p.status === 'unknown') ? 'warn' : undefined} />
          </div>
          <div className="row gap8">
            <button className="btn" disabled={a.busy || !data.pending.totalAmount} onClick={() => a.run(() => api<P>('POST', '/payouts'), (r) => `Đã tạo đợt ${r.code}: ${vnd(r.totalAmount)} cho ${r.driverCount} tài xế`).then(reload)}>Tạo đợt chi</button>
          </div>
          {a.msg && <p className="note-ok">{a.msg}</p>}<Err e={a.err} />
          {data.payouts.some((p) => p.status === 'unknown') && <div className="note-warn"><b>Có đợt chưa rõ kết quả.</b> TTAP không phản hồi khi gửi. Hãy bấm "Đối soát" thay vì gửi lại; hệ thống không cho gửi lại khi chưa đối soát.</div>}
          {data.payouts.length === 0 ? <Empty>Chưa có đợt chi nào.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Đợt</th><th>Kỳ</th><th className="num">Tổng</th><th className="num">Tài xế</th><th>Trạng thái</th><th className="num">Lần gửi</th><th>Xác nhận</th><th></th></tr></thead>
              <tbody>{data.payouts.map((p) => (
                <tr key={p.payoutId}>
                  <td className="mono">{p.code}<div className="xs muted">{p.requestId.slice(0, 8)}…</div></td>
                  <td>{new Date(p.periodFrom).toLocaleDateString('vi-VN')} – {new Date(p.periodTo).toLocaleDateString('vi-VN')}</td>
                  <td className="num">{vnd(p.totalAmount)}</td><td className="num">{p.driverCount}</td>
                  <td><Badge tone={TONE[p.status]}>{p.statusLabel}</Badge></td><td className="num">{p.attempts}</td>
                  <td className="xs">{p.confirmedAt ? `${dt(p.confirmedAt)} · ${p.partnerRef ?? ''}` : p.sentAt ? `gửi ${dt(p.sentAt)}` : '—'}</td>
                  <td className="num">
                    {['ready', 'failed'].includes(p.status) && <button className="btn sm" disabled={a.busy} onClick={() => a.run(() => api<P>('POST', `/payouts/${p.payoutId}/send`), (r) => `${r.code}: ${r.statusLabel}`).then(reload)}>Gửi sang TTAP</button>}
                    {['sent', 'unknown'].includes(p.status) && <button className="btn outline sm" disabled={a.busy} onClick={() => a.run(() => api<P>('POST', `/payouts/${p.payoutId}/reconcile`), (r) => `${r.code}: ${r.statusLabel}`).then(reload)}>Đối soát</button>}
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
    </Page>
  );
}
