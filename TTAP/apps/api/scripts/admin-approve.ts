/**
 * Duyệt nhanh bằng lệnh (thay cho web quản trị ReLoop): hồ sơ tham gia ReLoop đang chờ duyệt (FR-16)
 * đúng từ mức đạt (mặc định 8/10 câu) thì duyệt và cấp lô 3 túi tem QR (FR-17); dưới mức thì từ chối để tài xế làm lại.
 * Chạy: npm run admin:approve   (API phải đang chạy)
 */
const API = process.env.API_URL ?? 'http://localhost:4000';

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
  const l = await call('POST', '/reloop/v1/admin/login', undefined, { email: 'admin@reloop.local', password: 'reloop-admin' });
  // Đăng nhập 2 lớp: bản chạy thử trả sẵn mã OTP
  const token = l.token ?? (await call('POST', '/reloop/v1/admin/login/verify', undefined, { challengeId: l.challengeId, code: l.devCode })).token;
  const { drivers, quizPassScore } = await call('GET', '/reloop/v1/admin/drivers?status=pending_review', token);
  if (!drivers.length) { console.log('Không có hồ sơ nào đang chờ duyệt.'); return; }
  for (const d of drivers) {
    if ((d.quizScore ?? 0) < quizPassScore) {
      await call('POST', `/reloop/v1/admin/drivers/${d.driverId}/review`, token, { decision: 'reject', note: `Bài kiểm tra đúng ${d.quizScore}/${d.quizTotal}, chưa đạt ${quizPassScore}. Đọc lại hướng dẫn an toàn rồi làm lại.` });
      console.log(`❌ Từ chối tài xế ${d.driverId.slice(0, 8)}…: bài kiểm tra ${d.quizScore}/${d.quizTotal}`);
      continue;
    }
    await call('POST', `/reloop/v1/admin/drivers/${d.driverId}/review`, token, { decision: 'approve' });
    const b = await call('POST', '/reloop/v1/admin/tag-batches', token, { driverId: d.driverId, count: 3, issuePoint: 'Quận 1' });
    console.log(`✅ Đã duyệt tài xế ${d.driverId.slice(0, 8)}…, cấp lô ${b.batchCode}: ${b.qrCodes.join(', ')}`);
  }
  console.log('Tài xế vào "Túi tem QR" → "Quét túi mới nhận để kích hoạt" để kích hoạt từng túi.');
}
main().catch((e) => { console.error(e.message); process.exit(1); });
