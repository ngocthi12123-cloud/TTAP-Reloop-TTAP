import { config } from '../config.js';

/**
 * Mô phỏng sự cố của đối tác để kiểm thử độc lập (NFR-26): mất phản hồi khi chi thưởng,
 * cấp mã giảm giá thất bại... Chỉ có tác dụng khi không chạy production.
 * Mỗi giá trị là số lần sự cố còn lại sẽ xảy ra.
 */
export const faults = {
  /** TTAP nhận lệnh chi nhưng phản hồi bị mất (NFR-15) */
  payoutResponseLost: 0,
  /** TTAP không cấp được mã giảm giá (NFR-12) */
  promoIssueFail: 0
};

export function takeFault(name: keyof typeof faults): boolean {
  if (config.isProduction) return false;
  if (faults[name] > 0) { faults[name]--; return true; }
  return false;
}

export function resetFaults() {
  for (const k of Object.keys(faults) as (keyof typeof faults)[]) faults[k] = 0;
}
