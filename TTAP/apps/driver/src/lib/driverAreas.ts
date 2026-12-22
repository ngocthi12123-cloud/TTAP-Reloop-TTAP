// Khu vực tự khai của tài xế, tách biệt với tọa độ GPS và vùng phục vụ của thùng.
export const MAX_AREAS = 10;
export const AREA_LENGTH = 80;
export type AreaDraft = { picked: string[]; query: string };
export const areaDraft = (picked: string[] = []): AreaDraft => ({ picked, query: '' });

export function cleanArea(s: string): string {
  const name = s.normalize('NFC').trim().replace(/\s+/g, ' ');
  const district = /^(?:(?:q(?:uận|uan)?\.?)\s*)?0*([1-9]\d?)$/i.exec(name);
  return district ? 'Quận ' + district[1] : name;
}
export const areaKey = (s: string) => cleanArea(s).toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
export function areaProblem(name: string): string {
  if (!name || !/[a-z0-9\u00c0-\u1ef9]/i.test(name) || /[<>\u0000-\u001f\u007f]/.test(name)) return 'Vui lòng nhập tên khu vực.';
  return name.length > AREA_LENGTH ? 'Tên khu vực dài tối đa 80 ký tự.' : '';
}
const hints = [
  'Quận 1', 'Quận 3', 'Quận 7', 'Quận 10', 'Bình Thạnh', 'Thủ Đức',
  ...Array.from({ length: 12 }, (_, i) => 'Quận ' + (i + 1)),
  'Phú Nhuận', 'Gò Vấp', 'Tân Bình', 'Tân Phú', 'Bình Tân', 'Bình Chánh', 'Nhà Bè',
  'Củ Chi', 'Hóc Môn', 'Cần Giờ', 'Hải Châu, Đà Nẵng', 'Cầu Giấy, Hà Nội', 'Ninh Kiều, Cần Thơ'
];
export function areaInput({ picked, query }: AreaDraft, extra: string[] = []) {
  const name = cleanArea(query);
  const selected = new Set(picked.map(areaKey));
  const key = areaKey(name);
  const candidates = new Map<string, string>();
  for (const hint of [...extra, ...hints]) {
    const k = areaKey(hint);
    if (!selected.has(k) && k.includes(key) && !candidates.has(k)) candidates.set(k, hint);
  }
  const full = picked.length >= MAX_AREAS;
  const problem = !name ? '' : full ? 'Đã đủ 10 khu vực. Hãy bỏ một mục để thêm địa danh khác.'
    : selected.has(key) ? 'Bạn đã chọn khu vực này.' : areaProblem(name);
  const suggestions = full ? [] : [...candidates.values()].slice(0, 6);
  const canAdd = Boolean(name && !problem);
  // Khi lưu, nhận luôn địa danh hợp lệ vừa gõ nếu người dùng chưa bấm Thêm.
  const values = canAdd ? [...picked, candidates.get(key) ?? name] : picked;
  return { suggestions, problem, canAdd, values, valid: !problem && values.length > 0 };
}
