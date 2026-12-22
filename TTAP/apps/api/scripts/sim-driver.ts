/**
 * Mô phỏng tài xế Trần Văn Hùng khi app tài xế chưa dựng xong.
 * Chạy: npm run sim:driver   (API phải đang chạy)
 * Tài xế lên ca ở Lê Lợi, Q.1, tự nhận đơn, đến điểm đón, quét túi nhận pin, chạy và hoàn tất chuyến.
 */
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PHONE = process.env.DRIVER_PHONE ?? '0901000001';
const STEP_MS = Number(process.env.STEP_MS ?? 4000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => null);
  if (res.status >= 400) throw new Error(`${method} ${path} → ${res.status} ${json?.message ?? ''}`);
  return json;
}

async function main() {
  await call('POST', '/veo/auth/otp/request', undefined, { phone: PHONE });
  const { token: veo, user } = await call('POST', '/veo/auth/otp/verify', undefined, { phone: PHONE, code: process.env.DEV_OTP_CODE ?? '123456' });
  await call('POST', '/veo/miniapps/reloop/grants', veo);
  const { linkToken } = await call('POST', '/veo/miniapps/reloop/link-token', veo);
  const { token: reloop } = await call('POST', '/reloop/v1/auth/link', undefined, { linkToken });
  await call('PATCH', '/veo/driver/status', veo, { online: true, lat: 10.7749, lng: 106.7016 });
  console.log(`🛵 ${user.name} đã lên ca, chờ đơn… (Ctrl+C để dừng)`);

  offersLoop: for (;;) {
    const { offers } = await call('GET', '/veo/driver/offers', veo);
    if (!offers.length) { await sleep(2000); continue; }
    const { offerId, trip } = offers[0];
    console.log(`📩 Đơn ${trip.code} · ${trip.fare.toLocaleString('vi-VN')}đ${trip.hasBattery ? ` · CÓ PIN: ${trip.battery.totalCount} viên` : ''}`);
    await sleep(STEP_MS);
    await call('POST', `/veo/driver/offers/${offerId}/accept`, veo);
    console.log('✅ Đã nhận chuyến, đang tới điểm đón');
    await sleep(STEP_MS);
    await call('POST', `/veo/driver/trips/${trip.id}/arrived`, veo);
    console.log('📍 Đã đến điểm đón');
    if (trip.hasBattery) {
      await sleep(STEP_MS);
      const { tags } = await call('GET', '/reloop/v1/driver/tags', reloop);
      const { submissions } = await call('GET', '/reloop/v1/driver/submissions', reloop);
      const sub = submissions.find((s: any) => s.externalTripId === trip.code);
      const tag = tags.find((t: any) => t.status === 'empty');
      if (sub && tag) {
        const r = await call('POST', '/reloop/v1/driver/scans', reloop, {
          clientScanId: randomUUID(), qrCode: tag.qrCode, submissionId: sub.id, scannedAt: new Date().toISOString(),
          lat: 10.7746, lng: 106.702, basedOnVersion: sub.version
        });
        console.log(`🔋 Quét túi ${tag.qrCode}: ${r.result === 'accepted' ? 'hợp lệ' : 'bị từ chối – ' + r.message}`);
      } else {
        console.log('⚠️  Không còn túi trống hoặc lượt gửi đã đổi, bỏ qua phần nhận pin');
      }
    }
    await sleep(STEP_MS);
    let waiting=false;
    for (;;) {
      const current=(await call('GET','/veo/driver/trips/current',veo)).trip;
      if (!current || current.id!==trip.id || current.status!=='arrived') continue offersLoop;
      if (current.paymentMethod!=='transfer' || current.paid) break;
      if (!waiting) console.log('Chờ khách thanh toán trước khi bắt đầu chuyến.');
      waiting=true;
      await sleep(2000);
    }
    await call('POST', `/veo/driver/trips/${trip.id}/start`, veo);
    console.log('🚦 Bắt đầu chuyến');
    await sleep(STEP_MS * 2);
    await call('POST', `/veo/driver/trips/${trip.id}/complete`, veo);
    console.log('🏁 Hoàn tất chuyến\n');
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
