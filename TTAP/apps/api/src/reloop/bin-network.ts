// Danh sách dùng chung cho bộ mô phỏng và lựa chọn vị trí khi quét.
// Tọa độ, tình trạng và dung lượng luôn lấy từ PostgreSQL.
export const NETWORK_BINS = [
  'BIN-BT03', 'BIN-DH01', 'BIN-TD01', 'BIN-Q101', 'BIN-PN02', 'BIN-BT07',
  ...Array.from({length: 19}, (_, i) => 'BIN-HC' + String(i + 7).padStart(2, '0'))
];
