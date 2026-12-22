import { CameraView, useCameraPermissions } from 'expo-camera';
import { useState } from 'react';
import { Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from './ui';

export function BinScanner({ onResult }: { onResult: (code?: string) => void }) {
  const [permission, request] = useCameraPermissions();
  const [err, setErr] = useState('');
  return (
    <Modal visible animationType="slide" onRequestClose={() => onResult()}>
      <SafeAreaView style={s.page}>
        <Text style={s.title}>Quét mã thùng ReLoop</Text>
        <Text style={s.help}>Đưa mã QR ở mặt trước thùng vào khung. Chỉ quét một mã mỗi lần.</Text>
        {permission?.granted && !err ? (
          <View style={s.preview}>
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onMountError={() => setErr('Không mở được camera. Đóng ứng dụng khác đang dùng camera rồi thử lại.')}
              onBarcodeScanned={({ data }) => { if (data.trim()) onResult(data.trim()); }} />
            <View style={s.frame} pointerEvents="none" />
          </View>
        ) : (
          <View style={s.preview}>
            <Text style={s.help}>{err || 'Cho phép TTAP dùng camera để đọc mã thùng. Ảnh không được lưu.'}</Text>
            {!err && permission && (permission.canAskAgain
              ? <Button title="Cấp quyền camera" onPress={() => request().catch(() => setErr('Hãy bật quyền camera trong cài đặt.'))} />
              : <Button title="Mở cài đặt" onPress={() => Linking.openSettings()} />)}
          </View>
        )}
        <Button title="Hủy quét" variant="outline" onPress={() => onResult()} />
      </SafeAreaView>
    </Modal>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, padding: 20, gap: 16, backgroundColor: '#10231A' },
  title: { fontWeight: '800', color: '#fff', fontSize: 21, textAlign: 'center' },
  help: { color: '#E7F4EC', textAlign: 'center', fontSize: 15, lineHeight: 22 },
  preview: { flex: 1, overflow: 'hidden', borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 20 },
  frame: { width: '75%', maxWidth: 265, aspectRatio: 1, borderWidth: 3, borderRadius: 18, borderColor: '#3DDC97' }
});
