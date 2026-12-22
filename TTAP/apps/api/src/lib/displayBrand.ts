// Render the known, built-in labels of earlier installations without rewriting records or IDs.
// Call on system labels only. Never apply this to names, addresses, chat or free-form user input.
const labels = new Map([
  'Vận hành Vèo',
  'Giảm 10.000đ Vèo Bike',
  'Giảm 20% Vèo Car, tối đa 25.000đ',
  'Áp cho chuyến Vèo Bike tiếp theo',
  'Áp cho chuyến Vèo Car tiếp theo',
  'Cảm ơn bạn đã đi cùng Vèo',
  'Chào mừng anh/chị đến với Vèo. Bật kết nối để bắt đầu nhận chuyến.'
].map(value => [value, value.replace('Vèo', 'TTAP')]));

export function displayLabel(value: string): string;
export function displayLabel(value: string | null): string | null;
export function displayLabel(value: string | null) {
  if (!value) return value;
  return labels.get(value) ?? value
    .replace(/^Vèo bù mã giảm /, 'TTAP bù mã giảm ')
    .replace('đ vào ví Vèo (đợt ', 'đ vào ví TTAP (đợt ')
    .replace('Thưởng được chi vào ví Vèo theo đợt hằng tuần.', 'Thưởng được chi vào ví TTAP theo đợt hằng tuần.');
}
export function displaySponsor(id: string, sponsor: string) {
  return (id === 'V-BIKE10' || id === 'V-CAR20') && sponsor === 'Vèo' ? 'TTAP' : sponsor;
}
