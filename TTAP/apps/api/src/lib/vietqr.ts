import { config } from '../config.js';

/**
 * Sinh chuỗi VietQR (chuẩn EMVCo/NAPAS) để khách quét bằng app ngân hàng.
 * - Có cấu hình VEO_BANK_BIN + VEO_BANK_ACCOUNT: trả về chuỗi EMV thật, có số tiền và nội dung.
 * - Chưa cấu hình: trả về chuỗi minh họa, không phải mã thanh toán (demo = true).
 */
function tlv(id: string, value: string) {
  return id + String(value.length).padStart(2, '0') + value;
}

/** CRC16-CCITT (poly 0x1021, init 0xFFFF) theo EMVCo */
export function crc16(s: string) {
  let crc = 0xffff;
  for (const ch of Buffer.from(s, 'utf8')) {
    crc ^= ch << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Nội dung chuyển khoản chỉ gồm chữ không dấu, số và khoảng trắng */
export function memoFor(tripCode: string) {
  return `VEO ${tripCode.replace(/[^A-Za-z0-9]/g, '')}`.toUpperCase();
}

export function buildVietQr(amount: number, memo: string) {
  const { bin, account, accountName, bankName } = config.bank;
  if (!bin || !account) {
    return {
      demo: true,
      payload: `VEO-DEMO ${memo} ${amount}VND - ma minh hoa, khong dung de thanh toan`,
      bankName, account: '0000 0000 0000', accountName: `${accountName} (mẫu)`, amount, memo
    };
  }
  const merchant = tlv('00', 'A000000727') + tlv('01', tlv('00', bin) + tlv('01', account)) + tlv('02', 'QRIBFTTA');
  let p = tlv('00', '01') + tlv('01', '12') + tlv('38', merchant) + tlv('53', '704') + tlv('54', String(Math.round(amount))) + tlv('58', 'VN') + tlv('62', tlv('08', memo));
  p += '6304';
  p += crc16(p);
  return { demo: false, payload: p, bankName, account, accountName, amount, memo };
}
