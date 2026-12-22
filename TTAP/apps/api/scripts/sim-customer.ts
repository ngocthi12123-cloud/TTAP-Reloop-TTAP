/**
 * Mô phỏng khách Minh Anh đặt xe kèm pin, để thử app TTAP Driver khi chưa mở app khách.
 *   npm run sim:customer                       # xe máy, kèm 12 pin AA, trả tiền mặt
 *   npm run sim:customer -- --pay transfer     # trả chuyển khoản VietQR (tự giả lập ngân hàng báo đã nhận trước khi khởi hành)
 *   npm run sim:customer -- --no-battery       # chuyến thường
 * API phải đang chạy và tài xế (vd. Hùng 0901000001) đang bật kết nối gần Lê Lợi, Q.1.
 */
const API = process.env.API_URL ?? 'http://localhost:4000';
const PHONE = process.env.CUSTOMER_PHONE ?? '0912345678';
const args = process.argv.slice(2);
const pay = args.includes('--pay') ? args[args.indexOf('--pay') + 1] : 'cash';
const battery = !args.includes('--no-battery');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  if (res.status >= 400) throw Object.assign(new Error(`${method} ${path} → ${res.status} ${json?.message ?? ''}`), { body: json });
  return json;
}

await call('POST', '/veo/auth/otp/request', undefined, { phone: PHONE });
const { token: veo } = await call('POST', '/veo/auth/otp/verify', undefined, { phone: PHONE, code: process.env.DEV_OTP_CODE ?? '123456' });
const pickup = { name: '12 Lê Lợi, Quận 1', lat: 10.7745, lng: 106.7019 };
const dropoff = { name: 'Landmark 81, Bình Thạnh', lat: 10.7949, lng: 106.7219 };

let submissionId: string | undefined;
if (battery) {
  await call('POST', '/veo/miniapps/reloop/grants', veo);
  const { linkToken } = await call('POST', '/veo/miniapps/reloop/link-token', veo);
  const { token: rl } = await call('POST', '/reloop/v1/auth/link', undefined, { linkToken });
  await call('POST', '/reloop/v1/me/consent', rl, { accepted: true }).catch(() => null);
  const me = await call('GET', '/reloop/v1/me', rl);
  if (me.openSubmissionId) await call('POST', `/reloop/v1/submissions/${me.openSubmissionId}/cancel`, rl).catch(() => null);
  const s = await call('POST', '/reloop/v1/submissions', rl, { items: [{ batteryTypeId: 'AA', quantity: 12 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } });
  submissionId = s.id;
  console.log(`🔋 Khai báo ${s.code}: 12 pin AA ≈${s.estimatedGrams} g`);
}
const cur = await call('GET', '/veo/trips/current', veo);
if (cur.trip && ['searching', 'assigned', 'arrived', 'in_progress'].includes(cur.trip.status)) await call('POST', `/veo/trips/${cur.trip.id}/cancel`, veo).catch(() => null);
const trip = await call('POST', '/veo/trips', veo, { pickup, dropoff, vehicleType: 'bike', paymentMethod: pay === 'transfer' ? 'transfer' : 'cash', ...(submissionId ? { reloopSubmissionId: submissionId } : {}) });
console.log(`🛵 Đã đặt ${trip.code} (${pay === 'transfer' ? 'chuyển khoản' : 'tiền mặt'}, ${trip.total.toLocaleString('vi-VN')}đ). Mở app TTAP Driver để nhận đơn.`);

let last = '', waiting = false;
for (;;) {
  await sleep(2000);
  const t = (await call('GET', '/veo/trips/current', veo)).trip;
  if (!t || t.id!==trip.id) break;
  const line = `${t.status}${t.battery ? ` · pin: ${t.battery.statusLabel}` : ''}`;
  if (line !== last) { console.log(`   → ${line}`); last = line; }
  if (['assigned','arrived'].includes(t.status) && pay==='transfer' && !t.paid && t.paymentMethod==='transfer') {
    const p=await call('GET', '/veo/trips/'+t.id+'/payment',veo);
    if(p.canSimulate && p.vietqr?.demo) {
      await call('POST', '/veo/trips/'+t.id+'/payment/simulate',veo);
      console.log('Đã xác nhận thanh toán mô phỏng trước chuyến.');
    } else if(!waiting) {
      console.log('Mở app khách để kiểm tra thanh toán.');
      waiting=true;
    }
  }
  if (['completed', 'cancelled', 'no_driver'].includes(t.status)) break;
}
