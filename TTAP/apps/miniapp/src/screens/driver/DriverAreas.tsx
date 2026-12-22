import { useState } from 'react';
import { areaDraft, areaInput, AREA_LENGTH, MAX_AREAS, type AreaDraft } from '../../../../driver/src/lib/driverAreas';
import { api } from '../../lib/api';
import { Err, useLoad } from '../../ui';

const path = '/reloop/v1/driver/areas';
type AreaInfo = { areas: {id: string; name: string}[]; selected: string[] };
export function useAreas() {
  return useLoad(() => api<AreaInfo>('GET', path));
}

type Props = { draft: AreaDraft; onChange: (draft: AreaDraft) => void; info: ReturnType<typeof useAreas>; busy: boolean };
export function AreaField({ draft, onChange, info, busy }: Props) {
  const { picked, query } = draft;
  const { suggestions, problem, values, canAdd } = areaInput(draft, info.data?.areas.map(a => a.name));
  const add = () => { if (canAdd && !busy) onChange(areaDraft(values)); };
  return (
    <fieldset className="plain driver-areas" disabled={busy}>
      <legend className="label">Khu vực hoạt động</legend>
      <div className="small muted">Nhập tên quận, huyện, phường hoặc địa danh bất kỳ. Có thể thêm tên tỉnh, thành.</div>
      <div className="row between small"><b>Đã chọn</b><span>{picked.length}/{MAX_AREAS}</span></div>
      {!!picked.length && <div className="chips">
        {picked.map(name => <button key={name} type="button" className="chip chosen" aria-label={'Bỏ ' + name}
          onClick={() => onChange({ query, picked: picked.filter(x => x !== name) })}>{name} <span aria-hidden="true">×</span></button>)}
      </div>}
      {picked.length < MAX_AREAS ? <>
        <div className="row">
          <input className="input" aria-label="Tên khu vực" placeholder="Ví dụ: Hải Châu, Đà Nẵng" autoComplete="off"
            value={query} maxLength={AREA_LENGTH} onChange={e => onChange({ picked, query: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} />
          <button type="button" className="btn btn-green btn-sm" disabled={!canAdd} onClick={add}>Thêm</button>
        </div>
        {problem && <Err e={problem} />}
        {canAdd && <div className="small muted">Khi lưu sẽ thêm “{values[values.length - 1]}”.</div>}
        {suggestions.length > 0 && <>
          <b className="small">Gợi ý</b>
          <div className="chips">
            {suggestions.map(name => <button type="button" key={name} className="chip" aria-label={'Thêm ' + name}
              onClick={() => onChange(areaDraft([...picked, name]))}>+ {name}</button>)}
          </div>
        </>}
      </> : <span className="small muted">Đã đủ 10 khu vực. Bấm dấu × để bỏ một khu vực.</span>}
      <span className="small muted">Việc nhận pin phụ thuộc vào vùng phục vụ của thùng tại điểm đón.</span>
    </fieldset>
  );
}

export function ProgramAreas() {
  const info = useAreas();
  const [draft,setDraft] = useState<AreaDraft | null>(null);
  const [busy,setBusy] = useState(false);
  const [err,setErr] = useState('');
  const [saved,setSaved] = useState(false);
  async function save() {
    if (!draft || busy || !info.data) return;
    const { values, valid } = areaInput(draft, info.data.areas.map(a => a.name));
    if (!valid) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{areas:string[]}>('PATCH',path,{areas:values});
      info.setData({...info.data,selected:r.areas});
      setDraft(null); setSaved(true);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Chưa lưu được khu vực.'); }
    finally { setBusy(false); }
  }
  return <section className="card">
    {draft ? <>
      <AreaField draft={draft} info={info} busy={busy} onChange={v=>{setDraft(v);setErr('');}} />
      <Err e={err} />
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={()=>setDraft(null)}>Hủy</button>
        <button type="button" className="btn btn-green grow" disabled={busy || !areaInput(draft).valid} onClick={save}>{busy?'Đang lưu…':'Lưu khu vực'}</button>
      </div>
    </> : <>
      <div className="row between"><b>Khu vực hoạt động</b>
        {info.data && <button className="btn btn-ghost btn-sm" onClick={()=>{
          setDraft(areaDraft(info.data?.selected));setErr('');setSaved(false);
        }}>Chỉnh sửa</button>}
      </div>
      {info.err ? <><Err e={info.err}/><button className="btn btn-ghost" onClick={info.reload}>Tải lại khu vực</button></>
        : <span className="small muted" style={{overflowWrap:'anywhere'}}>{info.data ? info.data.selected?.join(' · ') || 'Chưa chọn khu vực' : 'Đang tải khu vực…'}</span>}
      {saved && <span role="status" className="small" style={{color:'var(--green)'}}>Đã lưu khu vực.</span>}
    </>}
  </section>;
}
