import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorText } from '../components/ui';
import { cancelCamera, resolveCamera } from '../lib/camera';
import { C } from '../lib/config';

/**
 * Màn camera của TTAP Driver dùng cho miniapp: quét mã QR (scanQR) hoặc chụp ảnh (takePhoto).
 * Ảnh được thu nhỏ còn cạnh dài 1024 px, JPEG 60% trước khi trả cho miniapp.
 * Mã thùng luôn dùng máy quét. Trên web, miniapp tự giải mã QR từ camera hoặc ảnh.
 */
export default function Scanner() {
  const router = useRouter();
  const { mode = 'qr', title = 'Quét mã QR', hint, binOnly } = useLocalSearchParams<{ mode?: 'qr' | 'photo'; title?: string; hint?: string; binOnly?: string }>();
  const [perm, requestPerm] = useCameraPermissions();
  const cam = useRef<CameraView>(null);
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = useRef(false);
  const web = Platform.OS === 'web';

  useEffect(() => () => { if (!done.current) cancelCamera(); }, []);   // đóng màn mà chưa có kết quả = hủy
  useEffect(() => { if (!web && perm && !perm.granted && perm.canAskAgain) requestPerm(); }, [perm, web, requestPerm]);

  function finish(v: string) { if (done.current) return; done.current = true; resolveCamera(v); router.back(); }

  async function shoot() {
    setBusy(true); setErr(null);
    try {
      const p = await cam.current?.takePictureAsync({ quality: 0.8, skipProcessing: false });
      if (!p?.uri) throw new Error('Không chụp được ảnh');
      const small = await manipulateAsync(p.uri, [{ resize: { width: 1024 } }], { compress: 0.6, format: SaveFormat.JPEG, base64: true });
      finish(small.base64!);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  function pickWebPhoto() {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.onchange = () => {
      const f = input.files?.[0]; if (!f) return;
      const img = new window.Image();
      img.onload = () => {
        const k = Math.min(1, 1024 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        finish(c.toDataURL('image/jpeg', 0.6).split(',')[1]);
      };
      img.src = URL.createObjectURL(f);
    };
    input.click();
  }

  const canCamera = !web && perm?.granted;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
      <View style={st.top}>
        <Pressable accessibilityRole="button" accessibilityLabel="Đóng camera" onPress={() => router.back()} style={st.close}><Ionicons name="close" size={26} color="#fff" /></Pressable>
        <Text style={st.title} numberOfLines={1}>{title}</Text>
        <View style={{ width: 44 }} />
      </View>

      {canCamera ? (
        <View style={{ flex: 1 }}>
          <CameraView ref={cam} style={{ flex: 1 }} facing="back"
            barcodeScannerSettings={mode === 'qr' ? { barcodeTypes: ['qr'] } : undefined}
            onMountError={() => setErr('Không mở được camera. Đóng camera rồi thử lại.')}
            onBarcodeScanned={mode === 'qr' ? ({ data }) => data && finish(String(data)) : undefined} />
          {mode === 'qr' && <View style={st.frameWrap} pointerEvents="none"><View style={st.frame} /><Text style={st.hint}>{hint || 'Đưa mã vào giữa khung'}</Text></View>}
          {mode === 'photo' && (
            <View style={st.shutterRow}>
              <Pressable accessibilityRole="button" accessibilityLabel="Chụp ảnh" onPress={shoot} disabled={busy} style={[st.shutter, busy && { opacity: 0.5 }]} />
            </View>
          )}
        </View>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12 }}>
          <Ionicons name={mode === 'qr' ? 'qr-code-outline' : 'camera-outline'} size={64} color={C.lime} style={{ alignSelf: 'center' }} />
          <Text style={st.info}>{web ? 'Bản web không dùng camera để quét.' : 'Cần quyền camera để quét mã và chụp ảnh.'} {hint ?? ''}</Text>
          {!web && perm && !perm.granted && (perm.canAskAgain
            ? <Button title="Cấp quyền camera" onPress={requestPerm} />
            : <Button title="Mở cài đặt" onPress={() => Linking.openSettings()} />)}
          {mode === 'photo' && web && <Button title="Chọn ảnh từ máy" onPress={pickWebPhoto} />}
        </View>
      )}

      {mode === 'qr' && binOnly !== '1' && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.manual}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>Không quét được? Nhập mã in dưới tem</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput value={manual} onChangeText={(v) => setManual(v.toUpperCase().replace(/\s/g, ''))} placeholder="TAG-0040" placeholderTextColor="#9AA8A1"
              autoCapitalize="characters" accessibilityLabel="Nhập mã" style={st.input} />
            <Button title="Xong" small onPress={() => manual.length >= 3 && finish(manual)} disabled={manual.length < 3} />
          </View>
        </KeyboardAvoidingView>
      )}
      <ErrorText>{err}</ErrorText>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', padding: 8 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: '#fff', fontSize: 17, fontWeight: '800', textAlign: 'center' },
  frameWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 16 },
  frame: { width: 240, height: 240, borderRadius: 24, borderWidth: 4, borderColor: C.lime },
  hint: { color: '#fff', fontSize: 14, backgroundColor: 'rgba(0,0,0,0.5)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  shutterRow: { position: 'absolute', bottom: 28, left: 0, right: 0, alignItems: 'center' },
  shutter: { width: 76, height: 76, borderRadius: 38, backgroundColor: '#fff', borderWidth: 6, borderColor: 'rgba(255,255,255,0.4)' },
  info: { color: '#fff', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  manual: { backgroundColor: C.dark, padding: 16, gap: 8 },
  input: { flex: 1, height: 44, borderRadius: 12, backgroundColor: C.dark2, color: '#fff', paddingHorizontal: 12, fontSize: 16, fontWeight: '700' }
});
