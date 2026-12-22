import { useMemo } from 'react';
import { View } from 'react-native';
// Bộ mã hóa QR thuần JS (không cần thư viện native)
// @ts-expect-error: thư viện không kèm kiểu cho đường dẫn nội bộ
import QR from 'qrcode/lib/core/qrcode';

/**
 * Vẽ mã QR bằng View: mỗi hàng gộp các ô đen liền nhau thành một khối để giảm số View.
 * Có viền trắng 4 ô theo chuẩn để app ngân hàng quét được.
 */
export function QrCode({ value, size = 240, color = '#10231A' }: { value: string; size?: number; color?: string }) {
  const { n, runs } = useMemo(() => {
    const m = QR.create(value, { errorCorrectionLevel: 'M' }).modules as { size: number; data: Uint8Array };
    const rows: { y: number; x: number; w: number }[] = [];
    for (let y = 0; y < m.size; y++) {
      let x = 0;
      while (x < m.size) {
        if (m.data[y * m.size + x]) {
          let w = 1;
          while (x + w < m.size && m.data[y * m.size + x + w]) w++;
          rows.push({ y, x, w }); x += w;
        } else x++;
      }
    }
    return { n: m.size, runs: rows };
  }, [value]);
  const quiet = 4;
  const cell = size / (n + quiet * 2);
  return (
    <View accessibilityRole="image" accessibilityLabel="Mã QR chuyển khoản" style={{ width: size, height: size, backgroundColor: '#fff' }}>
      {runs.map((r, i) => (
        <View key={i} style={{ position: 'absolute', left: (r.x + quiet) * cell, top: (r.y + quiet) * cell, width: r.w * cell + 0.5, height: cell + 0.5, backgroundColor: color }} />
      ))}
    </View>
  );
}
