import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { veo } from '../lib/api';
import { C } from '../lib/config';

export const DOCS = [
  { kind: 'id_front', label: 'CCCD mặt trước', required: true },
  { kind: 'id_back', label: 'CCCD mặt sau', required: true },
  { kind: 'license', label: 'Giấy phép lái xe', required: true },
  { kind: 'vehicle_reg', label: 'Cà-vẹt xe', required: false },
  { kind: 'portrait', label: 'Ảnh chân dung', required: false }
] as const;
export type DocKind = (typeof DOCS)[number]['kind'];
export type DocPhoto = { uri: string; base64: string };

/** Chụp ảnh (hoặc chọn từ thư viện). Ảnh nén còn chất lượng 50% để gửi nhanh qua 4G. square: cắt vuông (ảnh đại diện). */
export async function pickPhoto(o: { title?: string; hint?: string; square?: boolean } = {}): Promise<DocPhoto | null> {
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'], quality: o.square ? 0.4 : 0.5, base64: true, exif: false,
    ...(o.square ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : {})
  };
  let source: 'camera' | 'library' = 'library';
  if (Platform.OS !== 'web') {
    source = await new Promise<'camera' | 'library'>((resolve) => Alert.alert(o.title ?? 'Ảnh giấy tờ', o.hint ?? 'Chụp rõ chữ, không lóa, đủ 4 góc.', [
      { text: 'Chọn từ thư viện', onPress: () => resolve('library') },
      { text: 'Chụp ảnh', onPress: () => resolve('camera') }
    ]));
  }
  if (source === 'camera') {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) throw new Error('Chưa cho phép dùng camera. Mở Cài đặt để cho phép, hoặc chọn ảnh từ thư viện.');
  }
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const a = r.canceled ? null : r.assets[0];
  if (!a?.base64) return null;
  return { uri: a.uri, base64: a.base64 };
}

// Ảnh đại diện nhớ tạm ở Avatar.tsx: đổi ảnh chân dung ở lưới giấy tờ thì báo xóa bản nhớ
let portraitReset: (() => void) | null = null;
export const onPortraitReset = (f: () => void) => { portraitReset = f; };
const forgetPortrait = () => portraitReset?.();

export async function uploadDoc(kind: DocKind, p: DocPhoto) {
  await veo('POST', '/veo/driver/documents', { kind, photoBase64: p.base64 });
}

/** Lưới 5 ô giấy tờ: ô đã có ảnh hiện ảnh nhỏ, ô đã tải lên máy chủ có dấu tích. */
export function DocGrid({ photos, uploaded = [], onPick, busyKind }: {
  photos: Partial<Record<DocKind, DocPhoto>>; uploaded?: string[]; onPick: (k: DocKind) => void; busyKind?: DocKind | null;
}) {
  return (
    <View style={st.grid}>
      {DOCS.map((d) => {
        const ph = photos[d.kind];
        const up = uploaded.includes(d.kind);
        return (
          <Pressable key={d.kind} accessibilityRole="button" accessibilityLabel={`${d.label}${ph || up ? ', đã có ảnh, chạm để chụp lại' : ''}`}
            onPress={() => onPick(d.kind)} style={[st.doc, (ph || up) && st.docOn]}>
            {ph ? <Image source={{ uri: ph.uri }} style={st.thumb} /> : (
              <Ionicons name={up ? 'checkmark-circle' : 'camera-outline'} size={24} color={up ? C.green : C.muted} />
            )}
            <Text style={st.label}>{d.label}{d.required ? ' *' : ''}</Text>
            {busyKind === d.kind ? <ActivityIndicator color={C.green} /> : (ph || up) ? <Text style={st.ok}>{up ? 'Đã gửi' : 'Đã chụp'}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export function useDocUpload(onDone?: () => void) {
  const [busyKind, setBusyKind] = useState<DocKind | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  async function pickAndUpload(kind: DocKind) {
    setErr(null); setSaved(false);
    try {
      const p = await pickPhoto(kind === 'portrait' ? { title: 'Ảnh chân dung', hint: 'Ảnh rõ mặt, nhìn thẳng. Đây cũng là ảnh đại diện khách thấy.', square: true } : {});
      if (!p) return;
      setBusyKind(kind);
      await uploadDoc(kind, p);
      if (kind === 'portrait') forgetPortrait();
      setSaved(true);
      onDone?.();
    } catch (e: any) { setErr(e.message); } finally { setBusyKind(null); }
  }
  return { busyKind, err, saved, pickAndUpload };
}

const st = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  doc: { width: '47%', alignItems: 'center', gap: 6, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 14, borderWidth: 1.5, borderColor: C.line, borderStyle: 'dashed', backgroundColor: C.white },
  docOn: { borderColor: C.green, borderStyle: 'solid', backgroundColor: C.greenSoft },
  thumb: { width: '90%', height: 70, borderRadius: 8 },
  label: { fontSize: 13, color: C.ink, textAlign: 'center' },
  ok: { fontSize: 11, color: C.green, fontWeight: '700' }
});
