import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { areaDraft, areaInput, AREA_LENGTH, MAX_AREAS, type AreaDraft } from '../lib/driverAreas';
import { veo, type User } from '../lib/api';
import { C } from '../lib/config';
import { Button, Card, ErrorText } from './ui';

type EditorProps = { draft: AreaDraft; onChange: (d: AreaDraft) => void; busy: boolean };

export function AreaEditor({ draft, onChange, busy }: EditorProps) {
  const { query, picked } = draft;
  const { canAdd, values, suggestions, problem } = areaInput(draft);
  function add() { if (canAdd && !busy) onChange(areaDraft(values)); }
  return (
    <View style={s.column}>
      <Text style={s.detail}>Nhập quận, huyện, phường hoặc địa danh bất kỳ. Thêm tên tỉnh, thành nếu cần phân biệt.</Text>
      <View style={s.spread}>
        <Text style={s.label}>Đã chọn</Text>
        <Text style={s.detail}>{picked.length}/{MAX_AREAS}</Text>
      </View>
      {picked.length > 0 && <View style={s.wrap}>
        {picked.map(name => (
          <Pressable key={name} accessibilityRole="button" accessibilityLabel={'Bỏ ' + name}
            disabled={busy} style={[s.chip, s.selected]} onPress={() => onChange({ query, picked: picked.filter(x => x !== name) })}>
            <Text style={[s.text, { color: C.greenDark }]}>{name}</Text>
            <Ionicons name="close-circle" color={C.green} size={18} />
          </Pressable>
        ))}
      </View>}
      {picked.length < MAX_AREAS ? <>
        <View style={s.spread}>
          <TextInput accessibilityLabel="Tên khu vực" autoCapitalize="words" autoCorrect={false}
            placeholder="Ví dụ: Quận 12, TP.HCM" placeholderTextColor={C.muted}
            editable={!busy} style={s.input} maxLength={AREA_LENGTH} value={query}
            onChangeText={v => onChange({ picked, query: v })} returnKeyType="done" onSubmitEditing={add} />
          <Button title="Thêm" disabled={!canAdd || busy} onPress={add} small style={{ minHeight: 46 }} />
        </View>
        {!!problem && <ErrorText>{problem}</ErrorText>}
        {canAdd && <Text style={s.detail}>Khi lưu sẽ thêm “{values[values.length - 1]}”.</Text>}
        {suggestions.length > 0 && <>
          <Text style={s.label}>Gợi ý</Text>
          <View style={s.wrap}>
            {suggestions.map(name => (
              <Pressable key={name} accessibilityRole="button" accessibilityLabel={'Thêm ' + name}
                disabled={busy} style={s.chip} onPress={() => onChange(areaDraft([...picked, name]))}>
                <Ionicons name="add" color={C.green} size={16} />
                <Text style={s.text}>{name}</Text>
              </Pressable>
            ))}
          </View>
        </>}
      </> : <Text style={s.detail}>Đã đủ 10 khu vực. Bấm dấu × để bỏ một khu vực.</Text>}
    </View>
  );
}

export function DriverAreas({ user, onSaved }: { user: User; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<AreaDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState<string[] | null>(null);
  const current = saved ?? user.profile?.areas ?? [];
  async function save() {
    if (busy || !draft) return;
    const selection = areaInput(draft);
    if (!selection.valid) return;
    setBusy(true); setError('');
    try {
      const result = await veo<{areas:string[]}>('PATCH','/veo/driver/areas',{areas:selection.values});
      setSaved(result.areas); setDraft(null); setMessage('Đã lưu khu vực.');
      await onSaved().catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa lưu được. Vui lòng thử lại.');
    } finally { setBusy(false); }
  }
  return <Card>
    <View style={s.spread}>
      <Text style={s.heading}>Khu vực hay chạy</Text>
      {!draft && <Button title={current.length ? 'Chỉnh sửa' : 'Thêm'} small variant="soft" onPress={() => {
        setMessage(''); setError(''); setDraft(areaDraft(current));
      }} />}
    </View>
    {draft ? <>
      <AreaEditor draft={draft} busy={busy} onChange={d => {setError('');setDraft(d);}} />
      {!!error && <ErrorText>{error}</ErrorText>}
      <View style={s.spread}>
        <Button title="Hủy" variant="outline" disabled={busy} onPress={() => setDraft(null)} />
        <Button title="Lưu khu vực" loading={busy} disabled={!areaInput(draft).valid} style={{flex:1}} onPress={save} />
      </View>
    </> : <>
      <Text style={s.text}>{current.length ? current.join(' · ') : 'Chưa chọn khu vực'}</Text>
      {!!message && <Text accessibilityRole="alert" style={{color:C.green}}>{message}</Text>}
    </>}
    <Text style={s.detail}>TTAP ghép chuyến theo vị trí GPS khi bạn bật kết nối.</Text>
  </Card>;
}

const s = StyleSheet.create({
  column:{ gap:10 },
  spread:{ flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:8 },
  heading:{ flex:1, fontSize:16, fontWeight:'800', color:C.ink },
  label:{ fontSize:13, fontWeight:'700', color:C.muted },
  detail:{ fontSize:13, lineHeight:19, color:C.muted },
  input:{ flex:1, minWidth:0, borderRadius:12, paddingHorizontal:12, paddingVertical:9, minHeight:46, borderWidth:1.5, borderColor:C.line, backgroundColor:C.white, color:C.ink, fontSize:15 },
  wrap:{ flexDirection:'row', flexWrap:'wrap', gap:8 },
  chip:{ flexDirection:'row', alignItems:'center', gap:5, maxWidth:'100%', borderRadius:18, backgroundColor:C.white, minHeight:40, borderWidth:1, borderColor:C.line, paddingVertical:8, paddingHorizontal:11 },
  selected:{ backgroundColor:C.greenSoft, borderColor:'#AFD9BF' },
  text:{ flexShrink:1, fontWeight:'600', fontSize:14, lineHeight:20, color:C.ink }
});
