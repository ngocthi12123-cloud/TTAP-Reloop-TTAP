import { useEffect, useState } from 'react';
import { api, type Catalog, type SubmissionFull } from '../../lib/api';
import { pendingScan } from '../../lib/queue';
import { sdk } from '../../lib/sdk';
import { Err, PhotoButton, Screen, Spinner, toast, useApp } from '../../ui';

/** Lượt gửi được phân công: lấy từ máy chủ, lưu một bản nhỏ để xem lại khi mất mạng ở điểm đón. */
export function useAssigned(submissionId: string) {
  const [s, setS] = useState<SubmissionFull | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api<{ submissions: SubmissionFull[] }>('GET', '/reloop/v1/driver/submissions');
        for (const x of r.submissions) {
          const { events, ...small } = x as any;
          await sdk.storage.set(`sub:${x.id}`, JSON.stringify(small)).catch(() => {});
        }
        const found = r.submissions.find((x) => x.id === submissionId)
          ?? await api<SubmissionFull>('GET', `/reloop/v1/driver/submissions/${submissionId}`).catch(() => null);
        if (alive) found ? setS(found) : setErr('Lượt gửi không còn được phân công cho anh/chị (khách đã hủy hoặc đổi tài xế).');
      } catch (e: any) {
        const cached = await sdk.storage.get(`sub:${submissionId}`).catch(() => null);
        if (!alive) return;
        if (cached) { setS(JSON.parse(cached)); setOffline(true); } else setErr(e.message);
      }
    })();
    return () => { alive = false; };
  }, [submissionId]);
  return { s, err, offline };
}

/** Kết thúc miniapp và trả kết quả cho TTAP Driver khi được mở từ màn đón khách; nếu không thì về R0. */
export function useFinishCheck() {
  const { host, nav } = useApp();
  return (outcome: 'picked_up' | 'reported', submissionId: string, label: string, qrCode?: string) => {
    if (host.start === 'check') sdk.finish({ type: 'declaration_checked', submissionId, outcome, qrCode, label });
    else { toast(label); nav.reset({ name: 'd-home' }); }
  };
}

const CHECKS = [
  { id: 'type', label: 'Đúng loại pin như khai báo' },
  { id: 'count', label: 'Đúng số viên (đếm lại trước mặt khách)' },
  { id: 'taped', label: 'Pin đã dán băng keo hai cực' },
  { id: 'safe', label: 'Không có pin phồng, rò rỉ, ắc quy' }
] as const;

/** Figma R1 – Kiểm tra khai báo của khách tại điểm đón. */
export function Check({ submissionId }: { submissionId: string }) {
  const { nav } = useApp();
  const finish = useFinishCheck();
  const { s, err, offline } = useAssigned(submissionId);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    pendingScan(submissionId).then(item => {
      if (active && item) nav.replace({ name: 'd-scan', submissionId });
    }).catch(() => {});
    return () => { active = false; };
  }, [submissionId, nav]);
  const all = CHECKS.every((c) => checks[c.id]);

  // Hết túi / túi đầy: không phải lỗi khách → lượt gửi về "Chờ ghép" cho chuyến sau, tự tắt "Nhận pin trong ca này"
  async function release(reason: 'no_bag' | 'bag_full') {
    const label = reason === 'no_bag' ? 'hết túi thu gom' : 'túi thu gom đã đầy';
    if (!confirm(`Báo ${label}? Khách được báo, lượt gửi về "Chờ ghép" cho chuyến sau và anh/chị sẽ tạm tắt nhận pin.`)) return;
    setBusy(true); setE2(null);
    try {
      await api('POST', `/reloop/v1/driver/submissions/${submissionId}/release`, { reason });
      finish('reported', submissionId, 'Đã trả lượt gửi về "Chờ ghép" và tắt nhận pin trong ca. Chuyến xe tiếp tục bình thường.');
    } catch (e: any) { setE2(e.status === 0 ? 'Cần có mạng để báo. Thử lại khi có sóng.' : e.message); } finally { setBusy(false); }
  }

  async function confirmOk() {
    setBusy(true); setE2(null);
    try {
      await api('POST', `/reloop/v1/driver/submissions/${submissionId}/verify`, { checks: { type: true, count: true, taped: true, safe: true } });
      nav.replace({ name: 'd-scan', submissionId });
    } catch (e: any) {
      if (e.status === 0) nav.replace({ name: 'd-scan', submissionId });   // mất mạng: vẫn quét, lượt quét được lưu chờ gửi
      else setE2(e.message);
    } finally { setBusy(false); }
  }

  if (!s) return <Screen title="Kiểm tra khai báo">{err ? <Err e={err} /> : <Spinner />}</Screen>;
  if (s.status !== 'waiting_driver') {
    return (
      <Screen title="Kiểm tra khai báo">
        <div className="center-box">
          <span className="big-icon" aria-hidden="true">✓</span>
          <b>{s.status === 'picked_up' ? `Đã nhận túi ${s.qrCode ?? ''}` : s.statusLabel}</b>
          <p className="small muted">Lượt gửi {s.code} không còn ở bước chờ nhận.</p>
          <button className="btn btn-green btn-block" onClick={() => finish(s.status === 'rejected' ? 'reported' : 'picked_up', s.id, s.statusLabel, s.qrCode ?? undefined)}>Quay lại chuyến</button>
        </div>
      </Screen>
    );
  }

  return (
    <Screen title="Kiểm tra khai báo">
      {offline && <div className="alert-warn">Đang mất mạng: hiển thị khai báo đã lưu. Lượt quét sẽ được gửi khi có mạng.</div>}
      <section className="card">
        <div className="row between"><span className="xs muted">Khai báo của khách · {s.code}</span><span className="pill pill-amber">Chờ kiểm tra</span></div>
        {s.items.map((i) => (
          <div key={i.batteryTypeId} className="row between"><span>{i.typeName}</span><b>{i.quantity} viên</b></div>
        ))}
        <div className="row between" style={{ borderTop: '1px solid var(--line)', paddingTop: 6 }}><span className="small muted">Tổng</span><b>{s.totalCount} viên · ≈{(s.estimatedGrams / 1000).toLocaleString('vi-VN')} kg</b></div>
        <span className="xs muted">Khách đã xác nhận: dán băng keo, pin không phồng hay rò rỉ.</span>
      </section>

      <fieldset className="plain card tight">
        <legend className="label" style={{ padding: '10px 0 0' }}>Đối chiếu túi khách đưa</legend>
        {CHECKS.map((c) => (
          <label key={c.id} className="check"><input type="checkbox" checked={!!checks[c.id]} onChange={(e) => setChecks({ ...checks, [c.id]: e.target.checked })} />{c.label}</label>
        ))}
      </fieldset>
      <Err e={e2} />
      <div className="bottom">
        <button className="btn btn-green" disabled={!all || busy} onClick={confirmOk}>{all ? 'Xác nhận đúng · Quét tem túi' : `Tick đủ ${CHECKS.length} mục để xác nhận`}</button>
        <button className="btn btn-outline-danger" onClick={() => nav.go({ name: 'd-report', submissionId })}>Báo cáo sai khai báo</button>
        <div className="grid2">
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => release('no_bag')}>Tôi đã hết túi</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => release('bag_full')}>Túi thu gom đã đầy</button>
        </div>
      </div>
    </Screen>
  );
}

const REASONS = [
  { id: 'wrong_count', label: 'Sai số viên so với khai báo', needsCount: true },
  { id: 'wrong_type', label: 'Sai loại pin', needsCount: true },
  { id: 'unsafe', label: 'Pin phồng, rò rỉ hoặc chưa dán băng keo' },
  { id: 'hazardous', label: 'Có ắc quy hoặc pin xe điện' },
  { id: 'no_battery', label: 'Khách không mang pin' }
] as const;

/** Figma R2 – Báo cáo sai khai báo, không nhận pin (FR-26). */
export function Report({ submissionId }: { submissionId: string }) {
  const finish = useFinishCheck();
  const { s, err } = useAssigned(submissionId);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [reason, setReason] = useState<(typeof REASONS)[number]['id']>('wrong_count');
  const [actual, setActual] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState<string | null>(null);

  useEffect(() => { api<Catalog>('GET', '/reloop/v1/battery-types').then(setCatalog).catch(() => {}); }, []);
  useEffect(() => { if (s) setActual(Object.fromEntries(s.items.map((i) => [i.batteryTypeId, i.quantity]))); }, [s]);
  const needsCount = REASONS.find((r) => r.id === reason && 'needsCount' in r);

  async function submit() {
    setBusy(true); setE2(null);
    try {
      await api('POST', `/reloop/v1/driver/submissions/${submissionId}/reject`, {
        reason, note: note.trim() || undefined, photoBase64: photo ?? undefined,
        actual: needsCount ? Object.entries(actual).map(([batteryTypeId, quantity]) => ({ batteryTypeId, quantity })) : undefined
      });
      finish('reported', submissionId, 'Đã báo cáo sai khai báo. Chuyến xe tiếp tục bình thường.');
    } catch (e: any) { setE2(e.status === 0 ? 'Cần có mạng để gửi báo cáo. Thử lại khi có sóng.' : e.message); } finally { setBusy(false); }
  }

  if (!s) return <Screen title="Báo cáo sai khai báo">{err ? <Err e={err} /> : <Spinner />}</Screen>;
  const types = catalog?.types ?? s.items.map((i) => ({ id: i.batteryTypeId, name: i.typeName, unitWeight: 0 }));

  return (
    <Screen title="Báo cáo sai khai báo">
      <div className="alert-info">Không nhận túi pin này. Khách được báo lý do, chuyến xe vẫn tiếp tục và không ảnh hưởng đánh giá của anh/chị.</div>
      <fieldset className="plain"><legend className="label">Lý do</legend>
        {REASONS.map((r) => <label key={r.id} className="radio"><input type="radio" name="reason" checked={reason === r.id} onChange={() => setReason(r.id)} />{r.label}</label>)}
      </fieldset>
      {needsCount && (
        <section className="card tight" aria-label="Số viên thực tế">
          <p className="label" style={{ margin: '10px 0 0' }}>Thực tế khách đưa</p>
          {types.map((t) => (
            <div className="stepper-row" key={t.id}>
              <span className="grow"><b>{t.name}</b><span className="xs muted">Khai báo {s.items.find((i) => i.batteryTypeId === t.id)?.quantity ?? 0}</span></span>
              <button className="step" aria-label={`Bớt ${t.name}`} onClick={() => setActual({ ...actual, [t.id]: Math.max(0, (actual[t.id] ?? 0) - 1) })}>−</button>
              <b className="count">{actual[t.id] ?? 0}</b>
              <button className="step plus" aria-label={`Thêm ${t.name}`} onClick={() => setActual({ ...actual, [t.id]: (actual[t.id] ?? 0) + 1 })}>+</button>
            </div>
          ))}
        </section>
      )}
      <label className="field"><span>Ghi chú (không bắt buộc)</span><textarea className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: khách đưa 2 viên pin phồng" /></label>
      <PhotoButton value={photo} onChange={setPhoto} label="Chụp ảnh túi pin" />
      <Err e={e2} />
      <div className="bottom"><button className="btn btn-danger" disabled={busy} onClick={submit}>{busy ? 'Đang gửi…' : 'Gửi báo cáo, không nhận pin'}</button></div>
    </Screen>
  );
}
