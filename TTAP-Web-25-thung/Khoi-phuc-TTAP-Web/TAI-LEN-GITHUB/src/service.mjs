// apps/api/src/lib/crypto.ts
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// apps/api/src/config.ts
var env = process.env;
for (const name of ["DATABASE_URL","VEO_JWT_SECRET","MINIAPP_LINK_SECRET","RELOOP_JWT_SECRET","PARTNER_SECRET","BANK_WEBHOOK_SECRET","DATA_KEY"]) {
  if (!env[name]) throw new Error(`Thiếu cấu hình ${name}. Hãy khởi động qua start.mjs.`);
}
var config = {
  port: Number(env.PORT ?? 4e3),
  databaseUrl: env.DATABASE_URL,
  // Khóa ký phiên đăng nhập của app TTAP
  veoJwtSecret: env.VEO_JWT_SECRET,
  // Khóa TTAP dùng ký "link token" giao cho miniapp; ReLoop dùng cùng khóa để xác minh (FR-01).
  // Khi triển khai thật nên đổi sang khóa bất đối xứng (TTAP ký bằng khóa riêng, ReLoop xác minh bằng khóa công khai).
  miniappLinkSecret: env.MINIAPP_LINK_SECRET,
  // Khóa phiên của dịch vụ ReLoop
  reloopJwtSecret: env.RELOOP_JWT_SECRET,
  // Khóa HMAC cho API tích hợp hai chiều TTAP ↔ ReLoop (NFR-13)
  partnerSecret: env.PARTNER_SECRET,
  // Khi để trống, TTAP và ReLoop chạy chung một tiến trình và gọi nhau qua HTTP nội bộ (inject).
  reloopBaseUrl: env.RELOOP_BASE_URL ?? "",
  veoBaseUrl: env.VEO_BASE_URL ?? "",

  demoBinLocation: env.DEMO_BIN_LOCATION !== "0",
  isProduction: env.NODE_ENV === "production",
  miniappUrl: env.MINIAPP_URL ?? "http://localhost:5173",
  // NFR-17: khóa mã hóa dữ liệu lưu trữ (ảnh sự cố, bản sao lưu). 32 byte dạng base64.
  dataKey: env.DATA_KEY ?? "",
  dataDir: env.DATA_DIR ?? "",
  // NFR-17: bật HTTPS khi có chứng chỉ
  tlsCertFile: env.TLS_CERT_FILE ?? "",
  tlsKeyFile: env.TLS_KEY_FILE ?? "",
  // NFR-04: tự kiểm tra dịch vụ mỗi phút khi chạy máy chủ
  monitor: env.MONITOR !== "0",
  // Thanh toán chuyển khoản VietQR của TTAP. Để trống số tài khoản thì app chỉ hiện mã minh họa.
  bank: {
    bin: env.VEO_BANK_BIN ?? "",
    // mã BIN ngân hàng theo NAPAS, ví dụ 970436
    account: env.VEO_BANK_ACCOUNT ?? "",
    accountName: env.VEO_BANK_ACCOUNT_NAME ?? "CONG TY TNHH VEO",
    bankName: env.VEO_BANK_NAME ?? "Vietcombank",
    webhookSecret: env.BANK_WEBHOOK_SECRET
  }
};

// apps/api/src/lib/crypto.ts
function key() {
  const k = Buffer.from(config.dataKey, "base64");
  if (k.length !== 32) throw new Error("DATA_KEY phải là 32 byte mã hóa base64");
  return k;
}
function encrypt(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from("RLE1"), iv, c.getAuthTag(), body]);
}
function decrypt(blob) {
  if (blob.subarray(0, 4).toString() !== "RLE1") throw new Error("Kh\xF4ng ph\u1EA3i d\u1EEF li\u1EC7u \u0111\xE3 m\xE3 h\xF3a c\u1EE7a ReLoop");
  const iv = blob.subarray(4, 16), tag = blob.subarray(16, 32), body = blob.subarray(32);
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]);
}
var files;
function useFiles(db) {
  files = db;
}
async function saveEncrypted(folder, name2, plain) {
  const ref = folder + "/" + name2 + ".enc";
  await files.query("INSERT INTO veo.web_files(ref,blob) VALUES($1,$2) ON CONFLICT(ref) DO UPDATE SET blob=excluded.blob", [ref, encrypt(plain)]);
  return ref;
}
async function readEncrypted(rel) {
  const r = await files.query("SELECT blob FROM veo.web_files WHERE ref=$1", [rel]);
  if (!r.rows[0]) throw Error("Kh\xF4ng t\xECm th\u1EA5y \u1EA3nh");
  return decrypt(r.rows[0].blob);
}
var sha256 = (s) => createHash("sha256").update(s).digest("hex");

// apps/api/src/veo/index.ts
import { z as z8 } from "zod";

// apps/api/src/db.ts
import pg from "pg";
pg.types.setTypeParser(1700, (v) => v === null ? null : Number(v));
pg.types.setTypeParser(20, (v) => v === null ? null : Number(v));
async function withTx(db, fn) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {
    });
    throw err;
  } finally {
    client.release();
  }
}
async function one(q, sql, params = []) {
  const r = await q.query(sql, params);
  return r.rows[0] ?? null;
}
async function many(q, sql, params = []) {
  const r = await q.query(sql, params);
  return r.rows;
}

// apps/api/src/lib/hmac.ts
import { createHmac, timingSafeEqual } from "node:crypto";

// apps/api/src/lib/errors.ts
var AppError = class extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  status;
  code;
  details;
};
var badRequest = (code, msg, details) => new AppError(400, code, msg, details);
var unauthorized = (msg = "Phi\xEAn \u0111\u0103ng nh\u1EADp kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n") => new AppError(401, "unauthorized", msg);
var forbidden = (msg = "B\u1EA1n kh\xF4ng c\xF3 quy\u1EC1n th\u1EF1c hi\u1EC7n thao t\xE1c n\xE0y") => new AppError(403, "forbidden", msg);
var notFound = (msg = "Kh\xF4ng t\xECm th\u1EA5y d\u1EEF li\u1EC7u") => new AppError(404, "not_found", msg);
var conflict = (code, msg, details) => new AppError(409, code, msg, details);
var unprocessable = (code, msg, details) => new AppError(422, code, msg, details);

// apps/api/src/lib/hmac.ts
function signPartner(method, path2, timestamp, body, secret = config.partnerSecret) {
  return createHmac("sha256", secret).update(`${method.toUpperCase()}
${path2}
${timestamp}
${body}`).digest("hex");
}
function partnerHeaders(partnerId, method, path2, body) {
  const ts = String(Date.now());
  return { "x-partner-id": partnerId, "x-timestamp": ts, "x-signature": signPartner(method, path2, ts, body) };
}
function verifyPartner(req, expectedPartner) {
  const id = req.headers["x-partner-id"];
  const ts = String(req.headers["x-timestamp"] ?? "");
  const sig = String(req.headers["x-signature"] ?? "");
  if (id !== expectedPartner || !ts || !sig) throw unauthorized("Kh\xF4ng x\xE1c th\u1EF1c \u0111\u01B0\u1EE3c ngu\u1ED3n b\u1EA3n tin");
  if (Math.abs(Date.now() - Number(ts)) > 5 * 6e4) throw unauthorized("B\u1EA3n tin \u0111\xE3 qu\xE1 h\u1EA1n");
  const raw = req.rawBody ?? "";
  const expected = signPartner(req.method, req.url, ts, raw);
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw unauthorized("Ch\u1EEF k\xFD b\u1EA3n tin kh\xF4ng \u0111\xFAng");
}

// apps/api/src/integration/partner.ts
function partnerClient(app, partnerId, baseUrl) {
  return async function call(method, path2, payload) {
    const body = payload === void 0 ? "" : JSON.stringify(payload);
    const headers = { ...partnerHeaders(partnerId, method, path2, body) };
    if (body) headers["content-type"] = "application/json";
    if (!baseUrl) {
      const res2 = await app.inject({ method, url: path2, headers, payload: body || void 0 });
      return { status: res2.statusCode, body: res2.body ? JSON.parse(res2.body) : null };
    }
    const res = await fetch(baseUrl + path2, { method, headers, body: body || void 0, signal: AbortSignal.timeout(5e3) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

// apps/api/src/veo/context.ts
function makeVeoCtx(app, db) {
  return {
    db,
    reloop: partnerClient(app, "veo", config.reloopBaseUrl),
    async notifyUser(q, userId, title, body, data = {}) {
      await q.query(`INSERT INTO veo.notifications (user_id, source, title, body, data) VALUES ($1,'veo',$2,$3,$4)`, [userId, title, body, JSON.stringify(data)]);
    }
  };
}
var MINIAPPS = {
  reloop: {
    id: "reloop",
    name: "ReLoop Battery",
    description: "G\u1EEDi pin c\u0169 k\xE8m chuy\u1EBFn xe, t\xEDch \u0111i\u1EC3m Eco",
    url: config.miniappUrl,
    // Quyền ReLoop xin: chỉ dữ liệu tối thiểu (NFR-22 bản activity)
    scopes: [
      { id: "account_id", label: "M\xE3 t\xE0i kho\u1EA3n TTAP (kh\xF4ng g\u1ED3m t\xEAn, s\u1ED1 \u0111i\u1EC7n tho\u1EA1i)" },
      { id: "trip_context", label: "M\xE3 chuy\u1EBFn c\xF3 g\u1EEDi pin" },
      { id: "handover_location", label: "V\u1ECB tr\xED \u0111\u1EC3 t\xECm v\xE0 x\xE1c nh\u1EADn th\xF9ng khi g\u1EEDi pin" },
      { id: "camera", label: "Camera \u0111\u1EC3 qu\xE9t m\xE3 th\xF9ng khi t\u1EF1 mang pin \u0111\u1EBFn" }
    ],
    // Quyền ReLoop xin trên app tài xế (Figma RP)
    driverScopes: [
      { id: "account_id", label: "M\xE3 t\xE0i kho\u1EA3n t\xE0i x\u1EBF (kh\xF4ng g\u1ED3m h\u1ECD t\xEAn, s\u1ED1 \u0111i\u1EC7n tho\u1EA1i)" },
      { id: "trip_context", label: "\u0110\u01A1n chuy\u1EBFn c\xF3 g\u1EEDi pin v\xE0 khai b\xE1o c\u1EE7a kh\xE1ch" },
      { id: "camera", label: "Camera \u0111\u1EC3 qu\xE9t tem t\xFAi v\xE0 m\xE3 th\xF9ng" },
      { id: "scan_location", label: "V\u1ECB tr\xED l\xFAc qu\xE9t t\xFAi v\xE0 th\u1EA3 v\xE0o th\xF9ng" },
      { id: "secure_storage", label: "L\u01B0u tr\u1EEF m\xE3 h\xF3a l\u01B0\u1EE3t qu\xE9t khi m\u1EA5t m\u1EA1ng" }
    ]
  }
};

// apps/api/src/lib/geo.ts
function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// apps/api/src/veo/dispatch.ts
var num = (v, d) => v && Number.isFinite(Number(v)) ? Number(v) : d;
var DISPATCH = {
  /** Bán kính tìm tài xế cho mọi chuyến (km) */
  searchKm: num(process.env.DISPATCH_RADIUS_KM, 5),
  /** Ưu tiên 1 cho chuyến kèm pin: xét vòng 2 km trước, chưa có ai thì nới ra 3 km */
  batteryRingsKm: (process.env.BATTERY_RADIUS_KM ?? "2,3").split(",").map(Number).filter((n) => n > 0).sort((a, b) => a - b),
  /** Hai tài xế lệch nhau không quá chừng này (km) thì coi như ngang nhau → chọn ngẫu nhiên */
  tieKm: num(process.env.DISPATCH_TIE_M, 100) / 1e3,
  /** Lời mời không ai bấm (tắt màn hình, rớt mạng…) sau chừng này giây thì máy chủ tự hủy và mời người kế tiếp */
  offerTtlSec: num(process.env.OFFER_TTL_S, 20),
  /** Tìm tài xế quá chừng này giây mà chưa ai nhận thì báo khách "Chưa tìm được tài xế" */
  searchTimeoutSec: num(process.env.SEARCH_TIMEOUT_S, 180)
};
function nearestWithTie(cands, tieKm = DISPATCH.tieKm, random = Math.random) {
  if (!cands.length) return null;
  const min = Math.min(...cands.map((c) => c.km));
  const tied = cands.filter((c) => c.km - min <= tieKm + 1e-9);
  return tied[Math.min(tied.length - 1, Math.floor(random() * tied.length))];
}
function planDispatch(cands, battery, random = Math.random) {
  if (!cands.length) return null;
  if (battery) {
    for (const ring of DISPATCH.batteryRingsKm) {
      const inRing = cands.filter((c) => battery.eligible.has(c.id) && c.km <= ring);
      const pick2 = nearestWithTie(inRing, DISPATCH.tieKm, random);
      if (pick2) return { driver: pick2, priority: 1, withBattery: true, holdReason: null };
    }
  }
  const pick = nearestWithTie(cands, DISPATCH.tieKm, random);
  if (!battery) return { driver: pick, priority: 2, withBattery: false, holdReason: null };
  const keeps = battery.eligible.has(pick.id);
  const maxRing = DISPATCH.batteryRingsKm[DISPATCH.batteryRingsKm.length - 1] ?? 3;
  return {
    driver: pick,
    priority: 2,
    withBattery: keeps,
    holdReason: keeps ? null : `Kh\xF4ng c\xF3 t\xE0i x\u1EBF ReLoop \u0111ang b\u1EADt nh\u1EADn pin trong b\xE1n k\xEDnh ${maxRing.toLocaleString("vi-VN")} km quanh \u0111i\u1EC3m \u0111\xF3n`
  };
}
async function dispatchTrip(ctx, tripId) {
  const { db } = ctx;
  const trip = await one(db, `SELECT *, created_at <= clock_timestamp() - make_interval(secs => $2) AS expired
    FROM veo.trips WHERE id = $1 AND battery_sync IS NULL`, [tripId, DISPATCH.searchTimeoutSec]);
  if (!trip || trip.status !== 'searching') return;
  if (trip.expired) { await endSearch(ctx, tripId, true); return; }
  const rows = await many(db, `
    SELECT d.user_id, d.lat, d.lng FROM veo.drivers d
    WHERE d.online AND d.status = 'active' AND d.lat IS NOT NULL AND d.vehicle_type = $2
      AND NOT EXISTS (SELECT 1 FROM veo.trips t WHERE t.driver_id = d.user_id AND t.status IN ('assigned','arrived','in_progress'))
      AND NOT EXISTS (SELECT 1 FROM veo.trip_offers o WHERE o.trip_id = $1 AND o.driver_id = d.user_id)`, [tripId, trip.vehicle_type]);
  const cands = rows
    .map((r) => ({ id: r.user_id, km: distanceKm({ lat: r.lat, lng: r.lng }, trip.pickup) }))
    .filter((c) => c.km <= DISPATCH.searchKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, 100);

  // Chuyến kèm pin: hỏi ReLoop ai đang tham gia và bật nhận pin (FR-22)
  let battery = null;
  if (trip.reloop_submission_id && cands.length) {
    const r = await ctx.reloop('POST', '/integration/v1/trips/eligible-drivers', { externalTripId: trip.code, candidates: cands.map((c) => c.id) }).catch(() => null);
    if (r?.status !== 200 || !Array.isArray(r.body?.eligible)) {
      // Lỗi liên lạc không đồng nghĩa với việc mọi tài xế đều không đủ điều kiện.
      if (r?.status === 404 && (await readTripBattery(ctx, trip))?.released) {
        await db.query(`UPDATE veo.trips SET reloop_submission_id = NULL WHERE id = $1 AND status = 'searching'
          AND reloop_submission_id = $2 AND battery_sync IS NULL`, [tripId, trip.reloop_submission_id]);
      }
      return;
    }
    battery = { eligible: new Set (r.body.eligible) };
  }

  const plan = planDispatch(cands, battery);
  if (!plan) { await endSearch(ctx, tripId, false); return; }
  if (trip.reloop_submission_id && !plan.withBattery) {
    const queued = await db.query(`UPDATE veo.trips SET battery_sync = $2, updated_at = now()
      WHERE id = $1 AND status = 'searching' AND battery_sync IS NULL AND reloop_submission_id = $3
        AND NOT EXISTS (SELECT 1 FROM veo.trip_offers WHERE trip_id = $1 AND status = 'pending')`,
      [tripId, JSON.stringify({ action: 'hold', reason: plan.holdReason }), trip.reloop_submission_id]);
    if (!queued.rowCount || !await syncBattery(ctx, tripId)) return;
  }

  const offered = await withTx(db, async tx => {
    const t = await one(tx, `SELECT id FROM veo.trips WHERE id = $1 AND status = 'searching' AND battery_sync IS NULL
      AND reloop_submission_id IS NOT DISTINCT FROM $2 FOR UPDATE`, [tripId, plan.withBattery ? trip.reloop_submission_id : null]);
    if (!t) return false;
    const inserted = await tx.query(`INSERT INTO veo.trip_offers (trip_id, driver_id, status)
      SELECT id, $2, 'pending' FROM veo.trips WHERE id = $1 AND created_at > clock_timestamp() - make_interval(secs => $3)
        AND NOT EXISTS (SELECT 1 FROM veo.trip_offers WHERE trip_id = $1 AND status = 'pending')
      ON CONFLICT DO NOTHING`, [tripId, plan.driver.id, DISPATCH.searchTimeoutSec]);
    if (!inserted.rowCount) return false;
    await tx.query('UPDATE veo.trips SET dispatch_priority = $2 WHERE id = $1', [tripId, plan.priority]);
    await ctx.notifyUser(tx, plan.driver.id, 'Có đơn mới', plan.withBattery ? 'Đơn có gửi pin ReLoop' : 'Mở app để nhận chuyến', { tripId });
    return true;
  });
  if (!offered) await endSearch(ctx, tripId, true);
}

/** Chỉ tin kết quả cho đúng lượt gửi. Mất phản hồi hoặc thiếu dữ liệu thì phải thử lại. */
async function readTripBattery(ctx, t) {
  const r = await ctx.reloop('GET', `/integration/v1/trips/${encodeURIComponent(t.code)}/battery`).catch(() => null);
  if (r?.status !== 200) return null;
  const b = r.body;
  if (b?.hasBattery === true && b.submission?.id === t.reloop_submission_id && typeof b.submission.status === 'string')
    return { released: false, submission: b.submission };
  if (b?.hasBattery === false && (b.releasedId === t.reloop_submission_id || b.held?.submissionId === t.reloop_submission_id))
    return { released: true, submission: null };
  return null;
}

/** Ghi yêu cầu cùng giao dịch đổi trạng thái. Thử lại sau khi mất mạng hoặc khởi động lại. */
async function syncBattery(ctx, id) {
  const t = await one(ctx.db, `SELECT * FROM veo.trips WHERE id = $1 AND battery_sync IS NOT NULL`, [id]);
  if (!t) return false;
  const { action, reason } = t.battery_sync;
  if (action === 'cancel') {
    const r = await ctx.reloop('POST', '/integration/v1/trips/cancelled', { externalTripId: t.code }).catch(() => null);
    if (r?.status !== 200 || r.body?.ok !== true) return false;
    await ctx.db.query(`UPDATE veo.trips SET battery_sync = NULL WHERE id = $1 AND battery_sync = $2`, [id, t.battery_sync]);
    return true;
  }
  if (action !== 'hold') return false;
  const r = await ctx.reloop('POST', '/integration/v1/trips/no-eligible-driver', { externalTripId: t.code, reason }).catch(() => null);
  const sub = r?.body?.submission;
  if (r?.status !== 200 || r.body?.saved !== true || sub?.id !== t.reloop_submission_id) {
    // Khách có thể hủy lượt gửi trong lúc chuyển sang chờ ghép.
    if (r?.status !== 200 || r.body?.releasedId !== t.reloop_submission_id) return false;
    const cancelled = await ctx.db.query(`UPDATE veo.trips SET reloop_submission_id = NULL, battery_sync = NULL, updated_at = now()
      WHERE id = $1 AND reloop_submission_id = $2 AND battery_sync = $3`, [id, t.reloop_submission_id, t.battery_sync]);
    return !!cancelled.rowCount;
  }
  const note = { submissionId: sub.id, code: sub.code, totalCount: sub.totalCount, reason, at: new Date().toISOString() };
  const result = await ctx.db.query(`UPDATE veo.trips SET reloop_submission_id = NULL, battery_note = $2,
    battery_sync = NULL, updated_at = now() WHERE id = $1 AND reloop_submission_id = $3 AND battery_sync = $4`,
    [id, JSON.stringify(note), sub.id, t.battery_sync]);
  return !!result.rowCount;
}

async function endSearch(ctx, id, timeout) {
  const reason = 'Chưa tìm được tài xế cho chuyến này';
  const trip = await withTx(ctx.db, async tx => {
    const t = await one(tx, `UPDATE veo.trips SET status = 'no_driver', updated_at = now(),
        battery_sync = CASE WHEN reloop_submission_id IS NOT NULL THEN $2::jsonb END
      WHERE id = $1 AND status = 'searching' AND (battery_sync IS NULL OR battery_sync->>'action' = 'hold')
        AND CASE WHEN $3::boolean THEN created_at <= clock_timestamp() - make_interval(secs => $4)
            ELSE battery_sync IS NULL AND NOT EXISTS (SELECT 1 FROM veo.trip_offers WHERE trip_id = $1 AND status = 'pending') END
      RETURNING customer_id, reloop_submission_id`, [id, JSON.stringify({ action: 'hold', reason }), timeout, DISPATCH.searchTimeoutSec]);
    if (!t) return null;
    await tx.query(`UPDATE veo.trip_offers SET status = 'expired' WHERE trip_id = $1 AND status = 'pending'`, [id]);
    await ctx.notifyUser(tx, t.customer_id, 'Chưa tìm được tài xế', 'Các tài xế gần bạn chưa nhận chuyến. Hãy thử đặt lại sau ít phút.', { tripId: id });
    return t;
  });
  if (trip?.reloop_submission_id) await syncBattery(ctx, id);
}

/** Hết hạn toàn chuyến trước khi phát lời mời kế tiếp. */
async function expireStaleOffers(ctx) {
  const stale = await many(ctx.db, `SELECT id FROM veo.trips WHERE status = 'searching'
    AND created_at <= clock_timestamp() - make_interval(secs => $1)`, [DISPATCH.searchTimeoutSec]);
  for (const t of stale) await endSearch(ctx, t.id, true);
  const expired = await many(ctx.db, `UPDATE veo.trip_offers o SET status = 'expired' FROM veo.trips t
    WHERE o.trip_id = t.id AND o.status = 'pending' AND o.created_at <= now() - make_interval(secs => $1)
    RETURNING o.trip_id, o.driver_id, t.status AS trip_status, t.code`, [DISPATCH.offerTtlSec]);
  for (const e of expired) {
    await ctx.notifyUser(ctx.db, e.driver_id, 'Đơn đã chuyển cho tài xế khác', `Anh/chị chưa phản hồi đơn ${e.code} kịp thời gian.`, { tripId: e.trip_id });
    if (e.trip_status === 'searching') await dispatchTrip(ctx, e.trip_id);
  }
  return { expired: expired.length, timedOut: stale.length };
}

async function retryBatterySync(ctx) {
  // Đặt chuyến bị gián đoạn trước khi nhận xác nhận: hoàn mã và trả lượt gửi về bản nháp.
  await ctx.db.query(`UPDATE veo.trips SET status = 'cancelled', battery_sync = '{"action":"cancel"}', updated_at = now()
    WHERE status = 'searching' AND battery_sync->>'action' = 'book' AND updated_at < now() - interval '30 seconds'`);
  const pending = await many(ctx.db, `UPDATE veo.trips SET updated_at = now() WHERE id IN (
    SELECT id FROM veo.trips WHERE battery_sync->>'action' IN ('hold','cancel')
      AND updated_at < now() - interval '4 seconds' ORDER BY updated_at LIMIT 20 FOR UPDATE SKIP LOCKED) RETURNING id`);
  for (const t of pending) await syncBattery(ctx, t.id);
  const waiting = await many(ctx.db, `SELECT id FROM veo.trips t WHERE status = 'searching' AND battery_sync IS NULL
    AND NOT EXISTS (SELECT 1 FROM veo.trip_offers o WHERE o.trip_id = t.id AND o.status = 'pending')`);
  for (const t of waiting) await dispatchTrip(ctx, t.id);
}

// apps/api/src/veo/wallet.ts
import QRCode from "qrcode";
import { z } from "zod";

// apps/api/src/lib/tokens.ts
import { SignJWT, jwtVerify } from "jose";
var accounts;
function useAccounts(db) {
  accounts = db;
}
async function revision(sub) {
  const r = await accounts.query("SELECT web_version FROM veo.users WHERE id=$1", [sub]);
  if (!r.rows.length) throw unauthorized();
  return r.rows[0].web_version;
}
var enc = (s) => new TextEncoder().encode(s);
async function signVeoToken(c) {
  return new SignJWT({ role: c.role, ver: await revision(c.sub) }).setProtectedHeader({ alg: "HS256" }).setSubject(c.sub).setIssuer("veo").setAudience("veo").setIssuedAt().setExpirationTime("7d").sign(enc(config.veoJwtSecret));
}
async function signVeoStaffToken(staffId) {
  return new SignJWT({ role: "staff" }).setProtectedHeader({ alg: "HS256" }).setSubject(staffId).setIssuer("veo").setAudience("veo-admin").setIssuedAt().setExpirationTime("8h").sign(enc(config.veoJwtSecret));
}
async function requireVeoStaff(req) {
  try {
    const { payload } = await jwtVerify(bearer(req), enc(config.veoJwtSecret), { issuer: "veo", audience: "veo-admin" });
    return { sub: String(payload.sub) };
  } catch {
    throw unauthorized("Phi\xEAn qu\u1EA3n tr\u1ECB TTAP \u0111\xE3 h\u1EBFt. H\xE3y \u0111\u0103ng nh\u1EADp l\u1EA1i.");
  }
}
async function signLinkToken(c) {
  return new SignJWT({ role: c.role, app: c.app }).setProtectedHeader({ alg: "HS256" }).setSubject(c.sub).setIssuer("veo").setAudience(`miniapp:${c.app}`).setIssuedAt().setExpirationTime("5m").sign(enc(config.miniappLinkSecret));
}
async function verifyLinkToken(token, app) {
  try {
    const { payload } = await jwtVerify(token, enc(config.miniappLinkSecret), { issuer: "veo", audience: `miniapp:${app}` });
    return { sub: String(payload.sub), role: payload.role, app: String(payload.app) };
  } catch {
    throw unauthorized("Li\xEAn k\u1EBFt t\xE0i kho\u1EA3n TTAP kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n");
  }
}
async function signReloopToken(c) {
  const jwt = new SignJWT({ role: c.role, ext: c.ext }).setProtectedHeader({ alg: "HS256" }).setSubject(c.sub).setIssuer("reloop").setAudience("reloop").setIssuedAt().setExpirationTime(c.role === "admin" ? "8h" : "12h");
  if (c.sid) jwt.setJti(c.sid);
  return jwt.sign(enc(config.reloopJwtSecret));
}
function bearer(req) {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) throw unauthorized();
  return h.slice(7);
}
async function requireVeo(req, role) {
  let claims;
  let version = 0;
  try {
    const { payload } = await jwtVerify(bearer(req), enc(config.veoJwtSecret), { issuer: "veo", audience: "veo" });
    version = Number(payload.ver ?? 0);
    claims = { sub: String(payload.sub), role: payload.role };
  } catch {
    throw unauthorized();
  }
  if (await revision(claims.sub) !== version) throw unauthorized();
  if (role && claims.role !== role) throw forbidden();
  return claims;
}
async function verifyReloop(req) {
  try {
    const { payload } = await jwtVerify(bearer(req), enc(config.reloopJwtSecret), { issuer: "reloop", audience: "reloop" });
    return { sub: String(payload.sub), role: payload.role, ext: payload.ext, sid: payload.jti, iat: Number(payload.iat) };
  } catch {
    throw unauthorized();
  }
}

// apps/api/src/lib/displayBrand.ts
var labels = new Map([
  "V\u1EADn h\xE0nh V\xE8o",
  "Gi\u1EA3m 10.000\u0111 V\xE8o Bike",
  "Gi\u1EA3m 20% V\xE8o Car, t\u1ED1i \u0111a 25.000\u0111",
  "\xC1p cho chuy\u1EBFn V\xE8o Bike ti\u1EBFp theo",
  "\xC1p cho chuy\u1EBFn V\xE8o Car ti\u1EBFp theo",
  "C\u1EA3m \u01A1n b\u1EA1n \u0111\xE3 \u0111i c\xF9ng V\xE8o",
  "Ch\xE0o m\u1EEBng anh/ch\u1ECB \u0111\u1EBFn v\u1EDBi V\xE8o. B\u1EADt k\u1EBFt n\u1ED1i \u0111\u1EC3 b\u1EAFt \u0111\u1EA7u nh\u1EADn chuy\u1EBFn."
].map((value) => [value, value.replace("V\xE8o", "TTAP")]));
function displayLabel(value) {
  if (!value) return value;
  return labels.get(value) ?? value.replace(/^Vèo bù mã giảm /, "TTAP b\xF9 m\xE3 gi\u1EA3m ").replace("\u0111 v\xE0o v\xED V\xE8o (\u0111\u1EE3t ", "\u0111 v\xE0o v\xED TTAP (\u0111\u1EE3t ").replace("Th\u01B0\u1EDFng \u0111\u01B0\u1EE3c chi v\xE0o v\xED V\xE8o theo \u0111\u1EE3t h\u1EB1ng tu\u1EA7n.", "Th\u01B0\u1EDFng \u0111\u01B0\u1EE3c chi v\xE0o v\xED TTAP theo \u0111\u1EE3t h\u1EB1ng tu\u1EA7n.");
}
function displaySponsor(id, sponsor) {
  return (id === "V-BIKE10" || id === "V-CAR20") && sponsor === "V\xE8o" ? "TTAP" : sponsor;
}

// apps/api/src/veo/wallet.ts
var sampleWallet = () => !config.isProduction && !config.bank.bin && !config.bank.account;
async function openingBalance(q, driverId) {
  if (!sampleWallet()) return;
  await q.query(`INSERT INTO veo.wallet_entries(user_id, amount, note, ref)
    SELECT d.user_id, 200000, 'S\u1ED1 d\u01B0 \u0111\u1EA7u k\u1EF3', 'seed:opening:' || d.user_id
    FROM veo.drivers d WHERE ($1::uuid IS NULL OR d.user_id=$1)
      AND NOT EXISTS (SELECT 1 FROM veo.wallet_entries w WHERE w.user_id=d.user_id AND w.ref LIKE 'seed:opening:%')
    ON CONFLICT (ref) DO NOTHING`, [driverId ?? null]);
}
async function walletCredit(q, userId, amount, note, ref) {
  await q.query(`INSERT INTO veo.wallet_entries (user_id, amount, note, ref) VALUES ($1,$2,$3,$4) ON CONFLICT (ref) DO NOTHING`, [userId, Math.round(amount), note, ref]);
}
var reference = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
var banks = ["Vietcombank", "BIDV", "VietinBank", "Agribank", "Techcombank", "MB Bank", "ACB", "TPBank", "VPBank", "Sacombank"];
var guard = () => {
  if (!sampleWallet()) throw notFound();
};
var bankInfo = (d) => d?.bank_account ? { name: d.bank_name, accountMasked: "\u2022\u2022\u2022\u2022 " + String(d.bank_account).slice(-4) } : null;
function walletRoutes(app, db) {
  app.get("/driver/wallet", async (req) => {
    const me = await requireVeo(req, "driver");
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(500).default(50) }).parse(req.query);
    const data = await one(db, `WITH ledger AS (
        SELECT e.*, sum(e.amount) OVER (ORDER BY e.created_at, e.entry_id) AS after
        FROM veo.wallet_entries e WHERE e.user_id=$1
      ), recent AS (
        SELECT e.entry_id AS id, e.ref, e.amount, e.note, e.created_at AS at, e.after AS "balanceAfter",
          t.code, t.fare, t.payment_method AS method, t.discount_vnd AS discount
        FROM (SELECT * FROM ledger ORDER BY created_at DESC,entry_id DESC LIMIT $2) e
        LEFT JOIN veo.trips t ON t.driver_id=$1 AND e.ref IN ('fee:'||t.id,'trip:'||t.id,'promo:'||t.id)
      )
      SELECT d.bank_account, d.bank_name,
        (SELECT coalesce(sum(amount),0) FROM ledger) AS balance,
        (SELECT coalesce(sum(amount),0) FROM ledger WHERE ref LIKE 'payout:%') AS rewards,
        (SELECT count(*) FROM ledger) AS count,
        (SELECT coalesce(json_agg(r ORDER BY r.at DESC,r.id DESC),'[]') FROM recent r) AS entries,
        (SELECT coalesce(sum(fare-discount_vnd),0) FROM veo.trips WHERE driver_id=$1 AND status='completed' AND payment_method='cash') AS cash,
        (SELECT coalesce(sum(fare-round(fare*0.8)),0)::bigint FROM veo.trips WHERE driver_id=$1 AND status='completed') AS fees,
        (SELECT coalesce(sum(amount),0) FROM ledger WHERE ref LIKE 'trip:%') AS transfers
      FROM veo.drivers d WHERE d.user_id=$1`, [me.sub, limit]);
    if (!data) throw notFound("Kh\xF4ng t\xECm th\u1EA5y v\xED");
    return {
      balance: data.balance,
      available: Math.max(0, data.balance),
      debt: Math.max(0, -data.balance),
      bank: bankInfo(data),
      banks,
      simulated: sampleWallet(),
      count: data.count,
      totals: { cash: data.cash, fees: data.fees, transfers: data.transfers, rewards: data.rewards },
      entries: data.entries.map((e) => ({ ...e, note: displayLabel(e.note), kind: e.ref.split(":")[0] }))
    };
  });
  app.patch("/driver/wallet/bank", async (req) => {
    const me = await requireVeo(req, "driver");
    guard();
    const b = z.object({ bank: z.enum(banks), suffix: z.string().regex(/^\d{4}$/) }).strict().parse(req.body);
    const row = await one(db, `UPDATE veo.drivers SET bank_name=$2,bank_account=$3 WHERE user_id=$1
      RETURNING bank_name,bank_account`, [me.sub, b.bank, b.suffix]);
    if (!row) throw notFound();
    return { bank: bankInfo(row) };
  });
  app.post("/driver/wallet/topups", async (req) => {
    const me = await requireVeo(req, "driver");
    guard();
    const b = z.object({ amount: z.number().int().min(1e4).max(5e6), requestId: reference }).strict().parse(req.body);
    const r = await one(db, `INSERT INTO veo.wallet_topups (driver_id,amount,request_id) VALUES($1,$2,$3)
      ON CONFLICT (driver_id,request_id) DO UPDATE SET request_id=excluded.request_id
      RETURNING *, expires_at<=now() AS expired`, [me.sub, b.amount, b.requestId]);
    if (r.amount !== b.amount) throw conflict("amount_changed", "H\xE3y t\u1EA1o m\xE3 m\u1EDBi cho s\u1ED1 ti\u1EC1n \u0111\xE3 thay \u0111\u1ED5i.");
    if (r.expired && !r.credited_at) throw conflict("expired", "M\xE3 \u0111\xE3 h\u1EBFt h\u1EA1n. H\xE3y t\u1EA1o m\xE3 m\u1EDBi.");
    const ref = "TTAP-NAP-" + r.id.slice(0, 8).toUpperCase();
    const image = await QRCode.toDataURL("TTAP-SIM|TOPUP|" + r.id + "|" + r.amount + "|VND", { width: 460, margin: 4 });
    return { id: r.id, ref, amount: r.amount, expiresAt: r.expires_at, credited: !!r.credited_at, image };
  });
  app.post("/driver/wallet/topups/:id/confirm", async (req) => {
    const me = await requireVeo(req, "driver");
    guard();
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return withTx(db, async (tx) => {
      const r = await one(tx, `SELECT *,expires_at<=now() AS expired FROM veo.wallet_topups WHERE id=$1 AND driver_id=$2 FOR UPDATE`, [id, me.sub]);
      if (!r) throw notFound("Kh\xF4ng t\xECm th\u1EA5y m\xE3 n\u1EA1p");
      if (r.credited_at) return { amount: r.amount, duplicate: true };
      if (r.expired) throw conflict("expired", "M\xE3 \u0111\xE3 h\u1EBFt h\u1EA1n. H\xE3y t\u1EA1o m\xE3 m\u1EDBi.");
      await walletCredit(tx, me.sub, r.amount, "N\u1EA1p ti\u1EC1n qua QR", "topup:" + r.id);
      await tx.query("UPDATE veo.wallet_topups SET credited_at=now() WHERE id=$1", [id]);
      return { amount: r.amount, duplicate: false };
    });
  });
}

// apps/api/src/lib/password.ts
import { randomBytes as randomBytes2, scrypt as scryptCb, timingSafeEqual as timingSafeEqual2 } from "node:crypto";
import { promisify } from "node:util";
var scrypt = promisify(scryptCb);
async function hashPassword(pw) {
  const salt = randomBytes2(16);
  const key2 = await scrypt(pw, salt, 32);
  return `scrypt$${salt.toString("base64")}$${key2.toString("base64")}`;
}
async function verifyPassword(pw, stored) {
  const [alg, s, k] = stored.split("$");
  if (alg !== "scrypt" || !s || !k) return false;
  const key2 = await scrypt(pw, Buffer.from(s, "base64"), 32);
  const expected = Buffer.from(k, "base64");
  return key2.length === expected.length && timingSafeEqual2(key2, expected);
}

// apps/api/src/veo/pricing.ts
var PRICE = {
  bike: { name: "TTAP Bike", base: 12e3, perKm: 4e3, note: "1 ng\u01B0\u1EDDi" },
  car4: { name: "TTAP Car 4 ch\u1ED7", base: 25e3, perKm: 11e3, note: "Xe \u0111i\u1EC7n 4 ch\u1ED7" },
  car7: { name: "TTAP Car 7 ch\u1ED7", base: 3e4, perKm: 14e3, note: "Gia \u0111\xECnh, nhi\u1EC1u h\xE0nh l\xFD" }
};
function routeKm(a, b) {
  return Math.round(distanceKm(a, b) * 1.3 * 10) / 10;
}
function fareFor(type, km) {
  const p = PRICE[type];
  return Math.round((p.base + p.perKm * km) / 1e3) * 1e3;
}
function fareOptions(a, b) {
  const km = routeKm(a, b);
  const minutes = Math.round(km / 20 * 60) + 3;
  return {
    distanceKm: km,
    durationMin: minutes,
    options: Object.keys(PRICE).map((t) => ({ vehicleType: t, name: PRICE[t].name, note: PRICE[t].note, fare: fareFor(t, km) }))
  };
}
var VEHICLE_NAME = Object.fromEntries(Object.entries(PRICE).map(([k, v]) => [k, v.name]));

// apps/api/src/veo/payment.ts
import { createHmac as createHmac2, timingSafeEqual as timingSafeEqual3 } from "node:crypto";
import { z as z2 } from "zod";

// apps/api/src/lib/vietqr.ts
function tlv(id, value) {
  return id + String(value.length).padStart(2, "0") + value;
}
function crc16(s) {
  let crc = 65535;
  for (const ch of Buffer.from(s, "utf8")) {
    crc ^= ch << 8;
    for (let i = 0; i < 8; i++) crc = crc & 32768 ? (crc << 1 ^ 4129) & 65535 : crc << 1 & 65535;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function memoFor(tripCode) {
  return `VEO ${tripCode.replace(/[^A-Za-z0-9]/g, "")}`.toUpperCase();
}
function buildVietQr(amount, memo) {
  const { bin, account, accountName, bankName } = config.bank;
  if (!bin || !account) {
    return {
      demo: true,
      payload: `VEO-DEMO ${memo} ${amount}VND - ma minh hoa, khong dung de thanh toan`,
      bankName,
      account: "0000 0000 0000",
      accountName: `${accountName} (m\u1EABu)`,
      amount,
      memo
    };
  }
  const merchant = tlv("00", "A000000727") + tlv("01", tlv("00", bin) + tlv("01", account)) + tlv("02", "QRIBFTTA");
  let p = tlv("00", "01") + tlv("01", "12") + tlv("38", merchant) + tlv("53", "704") + tlv("54", String(Math.round(amount))) + tlv("58", "VN") + tlv("62", tlv("08", memo));
  p += "6304";
  p += crc16(p);
  return { demo: false, payload: p, bankName, account, accountName, amount, memo };
}

// apps/api/src/veo/payment.ts
var DRIVER_SHARE = 0.8;
var hasWebhookKey = () => {
  const secret = config.bank.webhookSecret.trim();
  return !!secret && !secret.startsWith("dev-") && secret !== "doi-thanh-chuoi-ngau-nhien-dai";
};
async function settleCash(q, t) {
  const fee = t.fare - Math.round(t.fare * DRIVER_SHARE);
  await walletCredit(q, t.driver_id, -fee, `Ph\xED n\u1EC1n t\u1EA3ng chuy\u1EBFn ${t.code} (ti\u1EC1n m\u1EB7t)`, `fee:${t.id}`);
  if (t.discount_vnd > 0) await walletCredit(q, t.driver_id, t.discount_vnd, `TTAP b\xF9 m\xE3 gi\u1EA3m ${t.promo_code}`, `promo:${t.id}`);
}
var canPay = (t) => ["assigned", "arrived"].includes(t.status) || t.legacy_payment && ["completed", "in_progress"].includes(t.status);
async function settleTransfer(q, t) {
  await walletCredit(q, t.driver_id, t.fare * DRIVER_SHARE, `Thu nh\u1EADp chuy\u1EBFn ${t.code} (chuy\u1EC3n kho\u1EA3n)`, `trip:${t.id}`);
}
async function markPaid(q, tripId, ref, simulated = false) {
  const t = await one(q, `UPDATE veo.trips SET paid_at=now(), payment_ref=$2, payment_simulated=$3
    WHERE id=$1 AND paid_at IS NULL AND payment_method='transfer'
      AND (status IN ('assigned','arrived') OR (legacy_payment AND status IN ('completed','in_progress'))) RETURNING *`, [tripId, ref, simulated]);
  if (!t) throw conflict("payment_closed", "Chuy\u1EBFn ch\u01B0a nh\u1EADn thanh to\xE1n ho\u1EB7c \u0111\xE3 k\u1EBFt th\xFAc.");
  if (t.status === "completed" && t.driver_id) await settleTransfer(q, t);
}
async function veoPaymentRoutes(app, ctx) {
  const { db } = ctx;
  app.get("/trips/:id/payment", async (req) => {
    const me = await requireVeo(req, "customer");
    const { id } = z2.object({ id: z2.uuid() }).parse(req.params);
    const t = await one(db, "SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2", [id, me.sub]);
    if (!t) throw notFound("Kh\xF4ng t\xECm th\u1EA5y chuy\u1EBFn");
    const amount = t.fare - (t.discount_vnd ?? 0);
    const due = t.payment_method === "transfer" && canPay(t) && !t.paid_at && amount > 0;
    const unavailable = due && !sampleWallet() && !(hasWebhookKey() && config.bank.bin && config.bank.account);
    const qr = due && !unavailable ? buildVietQr(amount, memoFor(t.code)) : null;
    return {
      tripId: t.id,
      code: t.code,
      method: t.payment_method,
      amount,
      paid: !!t.paid_at,
      paidAt: t.paid_at,
      status: t.status,
      refundStatus: t.refund_status,
      unavailable,
      canSimulate: sampleWallet(),
      vietqr: qr
    };
  });
  app.patch("/trips/:id/payment-method", async (req) => {
    const me = await requireVeo(req, "customer");
    const { id } = z2.object({ id: z2.uuid() }).parse(req.params);
    const { method } = z2.object({ method: z2.enum(["cash", "transfer"]) }).parse(req.body);
    await withTx(db, async (tx) => {
      const t = await one(tx, "SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2 FOR UPDATE", [id, me.sub]);
      if (!t || t.paid_at || ["cancelled", "no_driver"].includes(t.status)) throw conflict("cannot_change", "Chuy\u1EBFn kh\xF4ng th\u1EC3 \u0111\u1ED5i ph\u01B0\u01A1ng th\u1EE9c thanh to\xE1n");
      if (t.payment_method === method) return;
      if (!["searching", "assigned", "arrived"].includes(t.status) && !(t.legacy_payment && t.status === "completed" && method === "cash"))
        throw conflict("cannot_change", "Ch\u1EC9 \u0111\u01B0\u1EE3c \u0111\u1ED5i ph\u01B0\u01A1ng th\u1EE9c tr\u01B0\u1EDBc khi b\u1EAFt \u0111\u1EA7u chuy\u1EBFn.");
      if (method === "transfer" && t.fare === t.discount_vnd) throw conflict("covered", "Chuy\u1EBFn \u0111\u01B0\u1EE3c gi\u1EA3m to\xE0n b\u1ED9, kh\xF4ng c\u1EA7n chuy\u1EC3n kho\u1EA3n.");
      await tx.query("UPDATE veo.trips SET payment_method = $2, updated_at = now() WHERE id = $1", [id, method]);
      if (t.status === "completed" && method === "cash") await settleCash(tx, t);
      if (t.driver_id) await ctx.notifyUser(tx, t.driver_id, "Kh\xE1ch \u0111\u1ED5i c\xE1ch thanh to\xE1n", method === "cash" ? `Chuy\u1EBFn ${t.code}: kh\xE1ch tr\u1EA3 ti\u1EC1n m\u1EB7t` : `Chuy\u1EBFn ${t.code}: kh\xE1ch chuy\u1EC3n kho\u1EA3n VietQR, kh\xF4ng thu ti\u1EC1n m\u1EB7t`, { tripId: id });
    });
    return { tripId: id, method };
  });
  app.post("/trips/:id/payment/simulate", async (req) => {
    if (!sampleWallet()) throw notFound();
    const me = await requireVeo(req, "customer");
    const { id } = z2.object({ id: z2.uuid() }).parse(req.params);
    await withTx(db, async (tx) => {
      const t = await one(tx, `SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2 AND payment_method = 'transfer' FOR UPDATE`, [id, me.sub]);
      if (!t) throw notFound("Kh\xF4ng t\xECm th\u1EA5y chuy\u1EBFn chuy\u1EC3n kho\u1EA3n");
      if (t.status === "cancelled" || t.status === "no_driver") throw conflict("payment_closed", "Chuy\u1EBFn \u0111\xE3 h\u1EE7y.");
      if (t.paid_at) return;
      if (!canPay(t)) throw conflict("payment_closed", "H\xE3y ch\u1EDD t\xE0i x\u1EBF nh\u1EADn chuy\u1EBFn.");
      await markPaid(tx, id, `SIM-${Date.now()}`, true);
    });
    return { tripId: id, paid: true };
  });
  app.post("/payments/bank-webhook", async (req) => {
    if (!hasWebhookKey()) throw notFound();
    const sig = String(req.headers["x-bank-signature"] ?? "");
    const expected = createHmac2("sha256", config.bank.webhookSecret).update(req.rawBody ?? "").digest("hex");
    if (!sig || Buffer.byteLength(sig) !== Buffer.byteLength(expected) || !timingSafeEqual3(Buffer.from(sig), Buffer.from(expected))) throw unauthorized("Ch\u1EEF k\xFD webhook kh\xF4ng \u0111\xFAng");
    const b = z2.object({ txnId: z2.string().min(3).max(80), amount: z2.number().int().positive(), memo: z2.string().max(200) }).parse(req.body);
    const m = b.memo.toUpperCase().match(/VEO\s*V?-?(\d+)/);
    return withTx(db, async (tx) => {
      const seen = await one(tx, "SELECT trip_id FROM veo.bank_transactions WHERE txn_id = $1", [b.txnId]);
      if (seen) return { matched: !!seen.trip_id, duplicate: true };
      const t = m ? await one(tx, `SELECT * FROM veo.trips WHERE code = $1 FOR UPDATE`, [`V-${m[1]}`]) : null;
      const ok = !!t && canPay(t) && !t.paid_at && t.payment_method === "transfer" && b.amount === t.fare - (t.discount_vnd ?? 0);
      const inserted = await tx.query("INSERT INTO veo.bank_transactions (txn_id, amount, memo, trip_id) VALUES ($1,$2,$3,$4) ON CONFLICT (txn_id) DO NOTHING", [b.txnId, b.amount, b.memo, ok ? t.id : null]);
      if (!inserted.rowCount) {
        const event = await one(tx, "SELECT trip_id FROM veo.bank_transactions WHERE txn_id=$1", [b.txnId]);
        return { matched: !!event?.trip_id, duplicate: true };
      }
      if (ok) {
        await markPaid(tx, t.id, b.txnId);
        await ctx.notifyUser(tx, t.customer_id, "\u0110\xE3 nh\u1EADn ti\u1EC1n chuy\u1EC3n kho\u1EA3n", `Chuy\u1EBFn ${t.code}: ${b.amount.toLocaleString("vi-VN")}\u0111`, { tripId: t.id });
        if (t.driver_id) await ctx.notifyUser(tx, t.driver_id, "Kh\xE1ch \u0111\xE3 chuy\u1EC3n kho\u1EA3n", `Chuy\u1EBFn ${t.code} \u0111\xE3 thanh to\xE1n qua VietQR`, { tripId: t.id });
      }
      return { matched: ok, duplicate: false };
    });
  });
  app.get('/promos', async (req) => {
    const me = await requireVeo(req, 'customer');
    const promos = await many(db, `SELECT code, title, discount_vnd AS "discountVnd", discount_pct AS "discountPct", max_vnd AS "maxVnd", valid_to AS "validTo", source, vehicle_scope AS "vehicleScope"
      FROM veo.promo_codes WHERE user_id = $1 AND used_at IS NULL AND used_trip_id IS NULL AND valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        AND (discount_vnd > 0 OR (discount_vnd IS NULL AND discount_pct BETWEEN 1 AND 100 AND coalesce(max_vnd,1) > 0))
      ORDER BY valid_to, created_at, code`, [me.sub]);
    return { promos: promos.map(row => ({ ...row, title: displayLabel(row.title) })) };
  });
  walletRoutes(app, db);
  app.post("/driver/wallet/withdraw", async (req) => {
    const me = await requireVeo(req, "driver");
    if (!sampleWallet()) throw notFound();
    const { amount, requestId } = z2.object({ amount: z2.number().int().min(5e4).max(5e7), requestId: z2.string().min(8).max(80) }).parse(req.body);
    return withTx(db, async (tx) => {
      await tx.query("SELECT 1 FROM veo.drivers WHERE user_id = $1 FOR UPDATE", [me.sub]);
      const ref = `withdraw:${me.sub}:${requestId}`;
      const previous = await one(tx, "SELECT amount FROM veo.wallet_entries WHERE user_id = $1 AND ref IN ($2, $3)", [me.sub, ref, `withdraw:${requestId}`]);
      if (previous && previous.amount !== -amount) throw conflict("withdraw_amount_changed", "M\xE3 giao d\u1ECBch \u0111\xE3 \u0111\u01B0\u1EE3c d\xF9ng cho s\u1ED1 ti\u1EC1n kh\xE1c. H\xE3y t\u1EA3i l\u1EA1i v\xED.");
      const bal = await one(tx, `SELECT coalesce(sum(amount),0)::bigint AS b FROM veo.wallet_entries WHERE user_id = $1`, [me.sub]);
      if (!previous) {
        const d = await one(tx, "SELECT bank_name, bank_account FROM veo.drivers WHERE user_id = $1", [me.sub]);
        if (!d?.bank_account) throw conflict("no_bank", "Ch\u01B0a li\xEAn k\u1EBFt t\xE0i kho\u1EA3n ng\xE2n h\xE0ng");
        if (bal.b < amount) throw conflict("insufficient_balance", `S\u1ED1 d\u01B0 kh\u1EA3 d\u1EE5ng ch\u1EC9 c\xF2n ${bal.b.toLocaleString("vi-VN")}\u0111`);
        await walletCredit(tx, me.sub, -amount, `R\xFAt v\u1EC1 ${d.bank_name} \u2022\u2022\u2022 ${String(d.bank_account).slice(-4)}`, ref);
      }
      return {
        amount,
        balance: previous ? bal.b : bal.b - amount,
        duplicate: !!previous,
        message: `\u0110\xE3 ghi nh\u1EADn r\xFAt ${amount.toLocaleString("vi-VN")}\u0111 trong v\xED m\xF4 ph\u1ECFng. Kh\xF4ng chuy\u1EC3n ti\u1EC1n th\u1EADt.`
      };
    });
  });
  app.get("/driver/earnings", async (req) => {
    const me = await requireVeo(req, "driver");
    const { period } = z2.object({ period: z2.enum(["day", "week", "month"]).default("day") }).parse(req.query);
    const start = `date_trunc('${period}', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
    const trips = await many(db, `SELECT code, fare, payment_method AS "paymentMethod", updated_at AS at, (dropoff->>'name') AS dropoff FROM veo.trips
      WHERE driver_id = $1 AND status = 'completed' AND updated_at >= ${start} ORDER BY updated_at DESC`, [me.sub]);
    const reloop = await one(db, `SELECT coalesce(sum(amount),0)::int AS total FROM veo.wallet_entries WHERE user_id = $1 AND ref LIKE 'payout:%' AND created_at >= ${start}`, [me.sub]);
    const tripIncome = Math.round(trips.reduce((a, t) => a + t.fare, 0) * DRIVER_SHARE);
    const online = await one(db, `SELECT online FROM veo.drivers WHERE user_id = $1`, [me.sub]);
    return { period, total: tripIncome + reloop.total, tripIncome, reloopPaid: reloop.total, trips: trips.length, recentTrips: trips.slice(0, 20).map((t) => ({ ...t, income: Math.round(t.fare * DRIVER_SHARE) })), online: online?.online ?? false };
  });
}

// apps/api/src/reloop/common.ts
async function getConfig(q) {
  const rows = await many(q, "SELECT key, value FROM reloop.config");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
async function configVersion(q) {
  const r = await one(q, "SELECT coalesce(max(version), 0)::int AS v FROM reloop.config_version");
  return r.v;
}
async function activeRule(q) {
  const r = await one(
    q,
    `SELECT rule_id, points_per_gram, reward_per_gram FROM reloop.point_rule
     WHERE current_date BETWEEN effective_from AND effective_to ORDER BY effective_from DESC LIMIT 1`
  );
  return r ?? { rule_id: "NONE", points_per_gram: 0, reward_per_gram: 0 };
}
var STATUS_LABEL = {
  draft: "\u0110\xE3 l\u01B0u, ch\u01B0a g\u1EAFn chuy\u1EBFn",
  held: "Ch\u1EDD gh\xE9p",
  waiting_driver: "Ch\u1EDD t\xE0i x\u1EBF nh\u1EADn",
  picked_up: "T\xE0i x\u1EBF \u0111\xE3 nh\u1EADn pin",
  dropping: "\u0110ang b\u1ECF v\xE0o th\xF9ng",
  cancelled: "\u0110\xE3 h\u1EE7y",
  rejected: "T\xE0i x\u1EBF t\u1EEB ch\u1ED1i nh\u1EADn",
  deposited: "\u0110\xE3 b\u1ECF v\xE0o th\xF9ng, ch\u1EDD s\u1ED1 c\xE2n",
  completed: "Ho\xE0n t\u1EA5t, \u0111\xE3 c\u1ED9ng \u0111i\u1EC3m",
  on_hold: "T\u1EA1m gi\u1EEF, ch\u1EDD xem x\xE9t",
  not_credited: "Kh\xF4ng \u0111\u01B0\u1EE3c c\u1ED9ng \u0111i\u1EC3m"
};
var RECONCILE_LABEL = {
  match: "Kh\u1EDBp",
  review: "Ch\u1EDD xem x\xE9t",
  mismatch: "Kh\xF4ng kh\u1EDBp"
};
var HAZARD_LABEL = {
  swollen: "Pin ph\u1ED3ng",
  leaking: "Pin r\xF2 r\u1EC9",
  lead_acid: "\u1EAEc quy",
  ev_battery: "Pin xe \u0111i\u1EC7n"
};
var SECRET_KEYS = /^(lat|lng|latitude|longitude|password|token|code|otp|secret|photo|photoBase64|authorization)$/i;
function sanitize(detail) {
  if (Array.isArray(detail)) return detail.map(sanitize);
  if (detail && typeof detail === "object" && !(detail instanceof Date)) {
    return Object.fromEntries(Object.entries(detail).filter(([k]) => !SECRET_KEYS.test(k)).map(([k, v]) => [k, sanitize(v)]));
  }
  return detail;
}
async function audit(q, actor, action, table, id, detail = {}, adminId) {
  await q.query(
    "INSERT INTO reloop.audit_log (admin_id, actor, action, target_table, target_id, detail) VALUES ($1,$2,$3,$4,$5,$6)",
    [adminId ?? null, actor, action, table, id, JSON.stringify(sanitize(detail))]
  );
}
async function requireCustomer(req, db, opts = {}) {
  const c = await verifyReloop(req);
  if (c.role !== "customer") throw forbidden();
  const row = await one(
    db,
    "SELECT customer_id, status, terms_accepted_at, terms_version, external_customer_id FROM reloop.customer WHERE customer_id = $1",
    [c.sub]
  );
  if (!row) throw unauthorized();
  if (row.status === "locked") throw forbidden("Quy\u1EC1n d\xF9ng ReLoop c\u1EE7a t\xE0i kho\u1EA3n \u0111ang b\u1ECB t\u1EA1m kh\xF3a");
  if (row.status === "disabled" && !opts.allowDisabled) throw forbidden("B\u1EA1n \u0111\xE3 t\u1EAFt t\xEDnh n\u0103ng ReLoop. B\u1EADt l\u1EA1i trong Quy\u1EC1n ri\xEAng t\u01B0 \u0111\u1EC3 ti\u1EBFp t\u1EE5c.");
  return row;
}
async function requireConsent(row) {
  if (!row.terms_accepted_at) throw forbidden("B\u1EA1n c\u1EA7n \u0111\u1ED3ng \xFD \u0111i\u1EC1u kho\u1EA3n ReLoop tr\u01B0\u1EDBc khi g\u1EEDi pin");
}
async function requireDriver(req, db) {
  const c = await verifyReloop(req);
  if (c.role !== "driver") throw forbidden();
  let row = await one(
    db,
    "SELECT driver_id, status, external_driver_id, locked_until FROM reloop.driver WHERE driver_id = $1",
    [c.sub]
  );
  if (!row) throw unauthorized();
  if (row.status === "locked" && row.locked_until && new Date(row.locked_until) <= /* @__PURE__ */ new Date()) {
    await db.query(`UPDATE reloop.driver SET status = 'active', locked_until = NULL WHERE driver_id = $1`, [row.driver_id]);
    row = { ...row, status: "active", locked_until: null };
  }
  if (row.status !== "active") throw forbidden("Quy\u1EC1n d\xF9ng ReLoop c\u1EE7a t\xE0i kho\u1EA3n \u0111ang b\u1ECB t\u1EA1m kh\xF3a");
  return row;
}
async function requireAdmin(req, db, opts = {}) {
  const c = await verifyReloop(req);
  if (c.role !== "admin" || !c.sid) throw forbidden();
  const row = await one(db, `
    SELECT a.admin_id, a.role, a.status, a.email, a.admin_name, s.session_id, a.collector_id
    FROM reloop.admin_session s JOIN reloop.admin a USING (admin_id)
    WHERE s.session_id = $1 AND s.admin_id = $2 AND s.revoked_at IS NULL AND s.expires_at > now()`, [c.sid, c.sub]);
  if (!row || row.status !== "active") throw unauthorized("Phi\xEAn \u0111\u0103ng nh\u1EADp \u0111\xE3 h\u1EBFt ho\u1EB7c \u0111\xE3 \u0111\u0103ng xu\u1EA5t. H\xE3y \u0111\u0103ng nh\u1EADp l\u1EA1i.");
  if (row.role === "collector" && !opts.collector) throw forbidden("T\xE0i kho\u1EA3n \u0111\u01A1n v\u1ECB thu gom ch\u1EC9 d\xF9ng trang L\u1EC7nh thu gom");
  if (opts.collector === "only" && row.role !== "collector") throw forbidden("Trang n\xE0y d\xE0nh cho \u0111\u01A1n v\u1ECB thu gom");
  return row;
}
async function loadSubmission(q, where, params) {
  const s = await one(q, `
    SELECT s.*, t.external_trip_id, tag.qr_code, b.name AS bin_name, d.code AS doc_code,
      h.status AS hold_status, h.customer_points AS hold_points, h.reason AS hold_reason,
      (SELECT scanned_at FROM reloop.scan_event e WHERE e.submission_id = s.submission_id AND e.result = 'accepted' LIMIT 1) AS picked_up_at,
      (SELECT coalesce(sum(p.delta),0)::int FROM reloop.point_entry p WHERE p.submission_id = s.submission_id AND p.kind IN ('earn','adjust')) AS points_credited,
      (SELECT c.code FROM reloop.bin_command c WHERE c.submission_id = s.submission_id AND c.status IN ('sent','opened') ORDER BY c.sent_at DESC LIMIT 1) AS pending_command
    FROM reloop.battery_submission s
    LEFT JOIN reloop.trip t ON t.trip_id = s.trip_id
    LEFT JOIN reloop.qr_tag tag ON tag.submission_id = s.submission_id
    LEFT JOIN reloop.bin b ON b.bin_id = s.bin_id
    LEFT JOIN reloop.handover_doc d ON d.submission_id = s.submission_id
    LEFT JOIN reloop.reward_hold h ON h.submission_id = s.submission_id
    WHERE ${where}`, params);
  if (!s) return null;
  const items2 = await many(q, `
    SELECT d.battery_type_id, b.type_name, d.quantity, b.unit_weight, b.bin_group
    FROM reloop.submission_detail d JOIN reloop.battery_type b USING (battery_type_id)
    WHERE d.submission_id = $1 ORDER BY b.unit_weight DESC`, [s.submission_id]);
  return toSubmissionDto(s, items2);
}
function toSubmissionDto(s, items2) {
  return {
    id: s.submission_id,
    code: s.code,
    status: s.status,
    statusLabel: STATUS_LABEL[s.status] ?? s.status,
    items: items2.map((i) => ({ batteryTypeId: i.battery_type_id, typeName: i.type_name, quantity: i.quantity })),
    totalCount: items2.reduce((a, i) => a + i.quantity, 0),
    estimatedGrams: s.estimated_grams,
    estimatedPoints: s.estimated_points,
    safetyConfirmed: s.safety_confirmed,
    version: s.version,
    externalTripId: s.external_trip_id ?? null,
    qrCode: s.qr_code ?? null,
    pickedUpAt: s.picked_up_at ?? null,
    rejectReason: s.reject_reason ?? null,
    canEdit: s.status === "draft" || s.status === "held" || s.status === "waiting_driver",
    // Chờ ghép: tài xế chuyến trước không nhận pin, lượt gửi tự gắn vào lần đặt xe sau
    held: s.status === "held" ? { at: s.held_at, reason: s.held_reason, tripId: s.held_trip_id, times: s.held_count } : null,
    // GĐ3–4
    measuredGrams: s.measured_grams ?? null,
    reconcileResult: s.reconcile_result ?? null,
    reconcileLabel: s.reconcile_result ? RECONCILE_LABEL[s.reconcile_result] : null,
    deviationPct: s.deviation_pct ?? null,
    binId: s.bin_id ?? null,
    binName: s.bin_name ?? null,
    depositedAt: s.deposited_at ?? null,
    closedAt: s.closed_at ?? null,
    docCode: s.doc_code ?? null,
    pointsCredited: s.points_credited ?? 0,
    hold: s.hold_status ? { status: s.hold_status, points: s.hold_points, reason: s.hold_reason } : null,
    selfDrop: !!s.self_drop,
    pendingCommand: s.pending_command ?? null,
    createdAt: s.created_at,
    updatedAt: s.updated_at
  };
}
function periodStartSql(period) {
  return `date_trunc('${period}', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
}

// apps/api/src/reloop/collection.ts
var ORDER_STATUS = { sent: "\u0110\xE3 b\xE1o, ch\u1EDD \u0111\u01A1n v\u1ECB nh\u1EADn", accepted: "\u0110\u01A1n v\u1ECB \u0111\xE3 nh\u1EADn l\u1EC7nh", collected: "\u0110\xE3 thu gom", cancelled: "\u0110\xE3 h\u1EE7y" };
var SELECT = `SELECT o.*, b.name AS bin_name, b.qr_code, b.lat, b.lng, b.open_from, b.open_to, b.fill_grams, b.capacity_grams,
    c.name AS collector_name, c.phone AS collector_phone
  FROM reloop.collection_order o JOIN reloop.bin b USING (bin_id) JOIN reloop.collector c USING (collector_id)`;
function orderDto(o) {
  return {
    id: o.order_id,
    code: o.code,
    status: o.status,
    statusLabel: ORDER_STATUS[o.status],
    trigger: o.trigger,
    fillPctAt: o.fill_pct_at,
    fillGramsAt: o.fill_grams_at,
    note: o.note,
    createdAt: o.created_at,
    acceptedAt: o.accepted_at,
    collectedAt: o.collected_at,
    collectedGrams: o.collected_grams,
    bin: {
      id: o.bin_id,
      name: o.bin_name,
      lat: o.lat,
      lng: o.lng,
      openHours: o.open_from ? `${String(o.open_from).slice(0, 5)}\u2013${String(o.open_to).slice(0, 5)}` : "24/7",
      fillGrams: o.fill_grams,
      capacityGrams: o.capacity_grams,
      fillPct: Math.min(100, Math.round(o.fill_grams / o.capacity_grams * 100))
    },
    collector: { id: o.collector_id, name: o.collector_name, phone: o.collector_phone }
  };
}
async function listOrders(q, where, params, limit = 100) {
  return (await many(q, `${SELECT} WHERE ${where} ORDER BY o.created_at DESC LIMIT ${limit}`, params)).map(orderDto);
}
async function getOrder(q, id) {
  const o = await one(q, `${SELECT} WHERE o.order_id = $1`, [id]);
  return o ? orderDto(o) : null;
}
async function pickCollector(q, binId) {
  const b = await one(q, "SELECT lat, lng FROM reloop.bin WHERE bin_id = $1", [binId]);
  const areas = b ? (await many(q, `SELECT area_id FROM reloop.service_area
    WHERE active AND 6371 * 2 * asin(sqrt(power(sin(radians(center_lat - $1) / 2), 2) + cos(radians($1)) * cos(radians(center_lat)) * power(sin(radians(center_lng - $2) / 2), 2))) <= radius_km`, [b.lat, b.lng])).map((a) => a.area_id) : [];
  return one(q, `SELECT collector_id FROM reloop.collector WHERE active ORDER BY (areas && $1::text[]) DESC, (areas = '{}') DESC, collector_id LIMIT 1`, [areas]);
}
async function createOrder(q, binId, opts) {
  const open = await one(q, `SELECT order_id FROM reloop.collection_order WHERE bin_id = $1 AND status IN ('sent','accepted')`, [binId]);
  if (open) return { created: false, orderId: open.order_id };
  const c = opts.collectorId ? { collector_id: opts.collectorId } : await pickCollector(q, binId);
  if (!c) return { created: false, orderId: null };
  const b = await one(q, "SELECT fill_grams, capacity_grams FROM reloop.bin WHERE bin_id = $1", [binId]);
  const o = await one(
    q,
    `INSERT INTO reloop.collection_order (code, bin_id, collector_id, trigger, fill_grams_at, fill_pct_at, note, created_by)
    VALUES ('TG-' || reloop.code_suffix(nextval('reloop.collection_seq')), $1, $2, $3, $4, $5, $6, $7) RETURNING order_id, code`,
    [binId, c.collector_id, opts.trigger, b.fill_grams, Math.min(100, Math.round(b.fill_grams / b.capacity_grams * 100)), opts.note ?? null, opts.adminId ?? null]
  );
  await audit(q, opts.adminId ? `admin:${opts.adminId}` : "system", "collection.ordered", "bin", binId, { code: o.code, trigger: opts.trigger, collectorId: c.collector_id }, opts.adminId);
  return { created: true, orderId: o.order_id, code: o.code };
}
async function autoOrderIfNearFull(q, binId, fillAfter, capacity) {
  const cfg = await getConfig(q);
  if (fillAfter / capacity * 100 < cfg.bin_near_full_pct) return null;
  return createOrder(q, binId, { trigger: "auto" });
}

// apps/api/src/seed.ts
// Tài khoản minh họa khi cài mới. Web xác thực quản trị viên tại cổng quản trị.
var samplePhone = n => "00000" + String(n).padStart(5, "0");
var samplePasswordHash = () => hashPassword(randomBytes(32).toString("base64url"));
var SEED = {
  customer: { id: "11111111-1111-4111-8111-111111111111", phone: samplePhone(1), name: "Minh Anh" },
  customer2: { id: "11111111-1111-4111-8111-222222222222", phone: samplePhone(2), name: "Qu\u1ED1c B\u1EA3o" },
  driverHung: { id: "22222222-2222-4222-8222-000000000001", phone: samplePhone(3), name: "Tr\u1EA7n V\u0103n H\xF9ng" },
  driverMai: { id: "22222222-2222-4222-8222-000000000002", phone: samplePhone(4), name: "L\xEA Th\u1ECB Mai" },
  driverPhuc: { id: "22222222-2222-4222-8222-000000000003", phone: samplePhone(5), name: "Nguy\u1EC5n V\u0103n Ph\xFAc" },
  admin: { email: "admin@reloop.local" },
  veoAdmin: { email: "admin@veo.local" },
  collector: { email: "thugom@reloop.local" },
  place: {
    pickup: { name: "12 L\xEA L\u1EE3i, Qu\u1EADn 1", lat: 10.7745, lng: 106.7019 },
    dropoff: { name: "Landmark 81, B\xECnh Th\u1EA1nh", lat: 10.795, lng: 106.7218 },
    outside: { name: "Khu c\xF4ng ngh\u1EC7 cao, TP. Th\u1EE7 \u0110\u1EE9c", lat: 10.8411, lng: 106.81 },
    // Điểm thử nghiệm ghép tài xế: thùng ReLoop trong hẻm 107 Đào Duy Từ (gần UBND phường cũ, ĐH Kinh tế cơ sở B)
    dh01: { name: "H\u1EBBm 107 \u0110\xE0o Duy T\u1EEB, Ph\u01B0\u1EDDng Di\xEAn H\u1ED3ng", lat: 10.76012, lng: 106.66625 }
  },
  /**
   * 3 tài xế thử nghiệm quanh thùng hẻm 107 Đào Duy Từ (vị trí lúc lên ca nếu máy không có GPS):
   *  - Phúc: chưa tham gia ReLoop, gần nhất (~0,5 km)
   *  - Mai: đã tham gia nhưng đang tắt "Nhận pin trong ca này" (~1,2 km)
   *  - Hùng: đã tham gia, đang bật nhận pin (~2,6 km, trong bán kính 3 km)
   */
  testDrivers: {
    phuc: { lat: 10.76462, lng: 106.66625 },
    mai: { lat: 10.76012, lng: 106.67725 },
    hung: { lat: 10.77712, lng: 106.68275 }
  }
};
async function seed(db) {
  await withTx(db, async (tx) => {
    const users = [
      [SEED.customer.id, SEED.customer.phone, SEED.customer.name, "customer"],
      [SEED.customer2.id, SEED.customer2.phone, SEED.customer2.name, "customer"],
      [SEED.driverHung.id, SEED.driverHung.phone, SEED.driverHung.name, "driver"],
      [SEED.driverMai.id, SEED.driverMai.phone, SEED.driverMai.name, "driver"],
      [SEED.driverPhuc.id, SEED.driverPhuc.phone, SEED.driverPhuc.name, "driver"]
    ];
    for (const [i, u] of users.entries()) {
      await tx.query("INSERT INTO veo.users (id, phone, name, role, email, password_hash) VALUES ($1,$2,$3,$4,$5,$6)",
        [...u, `sample-${i + 1}@ttap.example`, await samplePasswordHash()]);
    }
    await tx.query(`INSERT INTO veo.staff (email, name, password_hash) VALUES ($1, 'V\u1EADn h\xE0nh TTAP', $2)`, [SEED.veoAdmin.email, await samplePasswordHash()]);
    const td = SEED.testDrivers;
    await tx.query(
      `INSERT INTO veo.drivers (user_id, vehicle_type, vehicle_name, plate, rating, online, lat, lng) VALUES
       ($1,'bike','Honda Vision tr\u1EAFng','59-X1 234.56',4.9,false,$4,$5),
       ($2,'bike','Yamaha Janus \u0111\u1ECF','59-T2 118.20',4.8,false,$6,$7),
       ($3,'bike','Honda Wave xanh','59-K3 552.10',4.7,false,$8,$9)`,
      [SEED.driverHung.id, SEED.driverMai.id, SEED.driverPhuc.id, td.hung.lat, td.hung.lng, td.mai.lat, td.mai.lng, td.phuc.lat, td.phuc.lng]
    );
    await tx.query(`INSERT INTO reloop.battery_type (battery_type_id, type_name, unit_weight, bin_group) VALUES
      ('AA','Pin AA',25,'G1'), ('AAA','Pin AAA',10,'G1'), ('BUTTON','Pin c\xFAc \xE1o',3,'G1'), ('LI_SMALL','Pin s\u1EA1c lithium nh\u1ECF',45,'G2')`);
    await tx.query(`INSERT INTO reloop.point_rule VALUES ('R01','Quy t\u1EAFc th\xED \u0111i\u1EC3m',2,10,'2026-01-01','2027-12-31')`);
    const cfg = {
      terms_version: "v1-2026-12",
      max_batteries_per_submission: 20,
      // FR-08
      max_vehicle_grams: 2e3,
      // FR-25
      tag_hold_hours: 24,
      // FR-32
      quiz_pass_score: 8,
      // FR-15: bài kiểm tra 10 câu, đúng từ 8 câu mới được duyệt
      cert_valid_days: 365,
      blocked_hazards: ["swollen", "leaking", "lead_acid", "ev_battery"],
      // FR-07
      bin_scan_radius_m: 50,
      // FR-33
      weigh_match_pct: 15,
      // FR-36: lệch ≤ 15% → Khớp
      weigh_review_pct: 50,
      // FR-36: lệch ≤ 50% → Chờ xem xét, lớn hơn → Không khớp
      bin_near_full_pct: 80,
      // FR-49
      max_submissions_per_month: 8,
      // FR-46
      max_points_per_month: 5e3,
      // FR-46
      bin_ack_timeout_s: 5,
      // NFR-14
      ledger_frozen: false,
      // NFR-05
      fraud_rules: {
        // FR-55
        weight_mismatch: { days: 7, minCount: 3, deviationPct: 25 },
        repeated_pair: { days: 30, minCount: 8 },
        burst_submissions: { hours: 24, minCount: 4 }
      }
    };
    for (const [k, v] of Object.entries(cfg)) await tx.query("INSERT INTO reloop.config (key, value) VALUES ($1,$2)", [k, JSON.stringify(v)]);
    await tx.query("INSERT INTO reloop.config_version (version, snapshot) VALUES (1, $1)", [JSON.stringify(cfg)]);
    const bins = [
      ["BIN-BT03", "Landmark 81, B\xECnh Th\u1EA1nh", 10.795, 106.7218, null, null, 4e4, 16400, [[1, "G1"], [2, "G2"]]],
      ["BIN-Q101", "12 L\xEA L\u1EE3i, Qu\u1EADn 1", 10.7746, 106.702, null, null, 36e3, 33100, [[1, "G1"], [2, "G2"]]],
      ["BIN-PN02", "Phan X\xEDch Long, Ph\xFA Nhu\u1EADn", 10.7998, 106.6873, "07:00", "21:00", 4e4, 7200, [[1, "G1"]]],
      ["BIN-BT07", "H\xE0ng Xanh, B\xECnh Th\u1EA1nh", 10.8016, 106.7112, "06:00", "22:00", 3e4, 3e4, [[1, "G1"]]],
      ["BIN-DH01", "H\u1EBBm 107 \u0110\xE0o Duy T\u1EEB, P. Di\xEAn H\u1ED3ng", SEED.place.dh01.lat, SEED.place.dh01.lng, null, null, 3e4, 0, [[1, "G1"], [2, "G2"]]]
    ];
    for (const [id, name2, lat, lng, from, to, cap, fill, slots] of bins) {
      await tx.query(`INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, open_from, open_to, capacity_grams, fill_grams, hidden, device_secret)
        VALUES ($1,$1,$2,$3,$4,$5::time,$6::time,$7::int,$8::int,$8::int >= $7::int,$9)`, [id, name2, lat, lng, from, to, cap, fill, randomBytes(32).toString("base64url")]);
      for (const [slot, g] of slots) await tx.query("INSERT INTO reloop.bin_compartment VALUES ($1,$2,$3)", [id, slot, g]);
    }
    await tx.query(
      `INSERT INTO reloop.issue_point (point_id, name, address, lat, lng, open_hours, phone) VALUES
      ('IP-DH', '\u0110i\u1EC3m c\u1EA5p t\xFAi Di\xEAn H\u1ED3ng', 'H\u1EBBm 107 \u0110\xE0o Duy T\u1EEB, P. Di\xEAn H\u1ED3ng (c\u1EA1nh th\xF9ng BIN-DH01)', $1, $2, '08:00\u201320:00', '000 000 0000'),
      ('IP-Q1', '\u0110i\u1EC3m c\u1EA5p t\xFAi Qu\u1EADn 1', '12 L\xEA L\u1EE3i, P. B\u1EBFn Ngh\xE9, Qu\u1EADn 1', 10.7746, 106.7020, '08:00\u201317:00', '000 000 0000'),
      ('IP-BT', 'Kho ReLoop B\xECnh Th\u1EA1nh', '720A \u0110i\u1EC7n Bi\xEAn Ph\u1EE7, B\xECnh Th\u1EA1nh (g\u1EA7n Landmark 81)', 10.7950, 106.7218, '08:00\u201317:00', '000 000 0000')`,
      [SEED.place.dh01.lat + 4e-5, SEED.place.dh01.lng + 4e-5]
    );
    await tx.query(`INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, capacity_grams, hidden, device_secret) VALUES ('BIN-MON','BIN-MON','Th\xF9ng gi\xE1m s\xE1t (kh\xF4ng d\xF9ng)',0,0,1000,true,$1)`, [randomBytes(32).toString("base64url")]);
    await tx.query(`INSERT INTO reloop.customer (external_customer_id, terms_accepted_at, terms_version) VALUES ('monitor-customer', now(), 'v1-2026-12')`);
    await tx.query(`INSERT INTO reloop.driver (external_driver_id) VALUES ('monitor-driver')`);
    await tx.query(`INSERT INTO reloop.voucher (voucher_id, name, sponsor, kind, points_cost, value_vnd, quantity_total, quantity_left, valid_to, conditions) VALUES
      ('V-BIKE10','Gi\u1EA3m 10.000\u0111 TTAP Bike','TTAP','ride_discount',1000,10000,NULL,NULL,'2027-12-31','\xC1p cho chuy\u1EBFn TTAP Bike ti\u1EBFp theo'),
      ('V-CAR20','Gi\u1EA3m 20% TTAP Car, t\u1ED1i \u0111a 25.000\u0111','TTAP','ride_discount',1200,25000,2000,2000,'2027-03-31','\xC1p cho chuy\u1EBFn TTAP Car ti\u1EBFp theo'),
      ('V-HL20','Voucher Highlands 20.000\u0111','Highlands Coffee','partner',1800,20000,120,120,'2027-01-31','H\xF3a \u0111\u01A1n t\u1EEB 60.000\u0111'),
      ('V-BOTTLE','B\xECnh n\u01B0\u1EDBc t\u1EEB nh\u1EF1a t\xE1i ch\u1EBF','Green Hub','partner',3000,50000,100,100,'2027-06-30','Nh\u1EADn t\u1EA1i \u0111i\u1EC3m thu gom')`);
    await tx.query(`INSERT INTO reloop.service_area VALUES
      ('Q1','Qu\u1EADn 1',10.7769,106.7009,3,true), ('BT','B\xECnh Th\u1EA1nh',10.8106,106.7091,3,true), ('PN','Ph\xFA Nhu\u1EADn',10.7992,106.6803,2,true),
      ('DH','Di\xEAn H\u1ED3ng (Qu\u1EADn 10)',$1,$2,3,true)`, [SEED.place.dh01.lat, SEED.place.dh01.lng]);
    await tx.query(
      `INSERT INTO reloop.admin (admin_name, email, role, password_hash) VALUES ('Qu\u1EA3n tr\u1ECB A',$1,'admin',$2)`,
      [SEED.admin.email, await samplePasswordHash()]
    );
    await tx.query(`INSERT INTO reloop.collector (collector_id, name, phone, email, areas) VALUES
      ('DV-01', 'C\xF4ng ty M\xF4i tr\u01B0\u1EDDng Xanh', '000 000 0000', 'collector@ttap.example', '{}')`);
    await tx.query(
      `INSERT INTO reloop.admin (admin_name, email, role, password_hash, collector_id) VALUES ('M\xF4i tr\u01B0\u1EDDng Xanh',$1,'collector',$2,'DV-01')`,
      [SEED.collector.email, await samplePasswordHash()]
    );
    await createOrder(tx, "BIN-BT07", { trigger: "auto" });
    const hung = (await tx.query(`INSERT INTO reloop.driver (external_driver_id) VALUES ($1) RETURNING driver_id`, [SEED.driverHung.id])).rows[0].driver_id;
    await tx.query(`INSERT INTO reloop.driver_program (driver_id, vehicle_type, areas, status, quiz_score, quiz_total, quiz_answers, quiz_submitted_at, quiz_passed_at, cert_expires_at, accepting_pins, reviewed_at)
      VALUES ($1,'bike',ARRAY['Q1','BT','DH'],'active',10,10,ARRAY[1,1,0,1,0,2,1,0,2,2],now(),now(),now() + interval '365 days',true,now())`, [hung]);
    const batch = (await tx.query(`INSERT INTO reloop.tag_batch (code, driver_id, issue_point) VALUES ('L-1218-07',$1,'B\xECnh Th\u1EA1nh') RETURNING batch_id`, [hung])).rows[0].batch_id;
    for (const [code, status] of [["TAG-0040", "empty"], ["TAG-0041", "empty"], ["TAG-0043", "empty"], ["TAG-0044", "issued"]]) {
      await tx.query(
        `INSERT INTO reloop.qr_tag (driver_id, qr_code, status, batch_id, activated_at) VALUES ($1,$2,$3,$4, CASE WHEN $3='empty' THEN now() END)`,
        [hung, code, status, batch]
      );
    }
    const mai = (await tx.query(`INSERT INTO reloop.driver (external_driver_id) VALUES ($1) RETURNING driver_id`, [SEED.driverMai.id])).rows[0].driver_id;
    await tx.query(`INSERT INTO reloop.driver_program (driver_id, vehicle_type, areas, status, quiz_score, quiz_total, quiz_answers, quiz_submitted_at, quiz_passed_at, cert_expires_at, accepting_pins, reviewed_at)
      VALUES ($1,'bike',ARRAY['Q1','DH'],'active',9,10,ARRAY[1,1,0,1,0,2,1,0,0,2],now(),now(),now() + interval '365 days',false,now())`, [mai]);
    await tx.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, activated_at) VALUES ($1,'TAG-0090','empty',now())`, [mai]);

    await openingBalance(tx);
  });
}
async function addSamples(db) {
  if (config.isProduction) throw new Error("Kh\xF4ng n\u1EA1p d\u1EEF li\u1EC7u m\u1EABu trong m\xF4i tr\u01B0\u1EDDng v\u1EADn h\xE0nh.");
  return withTx(db, async (tx) => {
    const accounts2 = [SEED.customer2, SEED.driverHung, SEED.driverMai];
    for (const a of accounts2) {
      const exists = await tx.query("SELECT 1 FROM veo.users WHERE id=$1 AND phone=$2", [a.id, a.phone]);
      if (!exists.rowCount) throw new Error("Thi\u1EBFu t\xE0i kho\u1EA3n m\u1EABu " + a.name + ". Gi\u1EEF nguy\xEAn d\u1EEF li\u1EC7u hi\u1EC7n t\u1EA1i.");
    }

    let tags = 0, trips = 0;
    for (const [driver, codes] of [
      [SEED.driverHung, ["TAG-0045", "TAG-0046", "TAG-0047"]],
      [SEED.driverMai, ["TAG-0091", "TAG-0092", "TAG-0093", "TAG-0094", "TAG-0095"]]
    ]) {
      const d = await tx.query("SELECT driver_id FROM reloop.driver WHERE external_driver_id=$1", [driver.id]);
      if (!d.rowCount) throw new Error("Thi\u1EBFu h\u1ED3 s\u01A1 ReLoop c\u1EE7a " + driver.name);
      for (const code of codes) {
        const added = await tx.query(`INSERT INTO reloop.qr_tag(driver_id,qr_code,status,activated_at)
          VALUES ($1,$2,'empty',now()) ON CONFLICT(qr_code) DO NOTHING`, [d.rows[0].driver_id, code]);
        tags += added.rowCount ?? 0;
      }
    }
    const market = { name: "Ch\u1EE3 B\u1EBFn Th\xE0nh, Qu\u1EADn 1", lat: 10.7725, lng: 106.698 };
    const library = { name: "Th\u01B0 vi\u1EC7n Khoa h\u1ECDc T\u1ED5ng h\u1EE3p, Qu\u1EADn 1", lat: 10.7748, lng: 106.6992 };
    const { pickup, dropoff, dh01 } = SEED.place;
    for (const [id, code, from, to, days, minutes] of [
      ["31000000-0000-4100-8100-000000000001", "V-87121", dh01, library, 9, 21],
      ["31000000-0000-4100-8100-000000000002", "V-87482", market, dropoff, 5, 19],
      ["31000000-0000-4100-8100-000000000003", "V-88031", pickup, dh01, 2, 23]
    ]) {
      const km = routeKm(from, to);
      const fare = fareFor("bike", km);
      const created = await tx.query(
        `INSERT INTO veo.trips
        (id,code,customer_id,driver_id,vehicle_type,pickup,dropoff,distance_km,fare,status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,'bike',$5,$6,$7,$8,'completed',
          now()-make_interval(days=>$9,mins=>$10),now()-make_interval(days=>$9))
        ON CONFLICT DO NOTHING RETURNING updated_at`,
        [id, code, SEED.customer2.id, SEED.driverMai.id, from, to, km, fare, days, minutes]
      );
      if (!created.rowCount) continue;
      const at = created.rows[0].updated_at;
      await tx.query(`INSERT INTO veo.trip_offers(trip_id,driver_id,status,created_at)
        SELECT id,driver_id,'accepted',created_at FROM veo.trips WHERE id=$1`, [id]);
      await tx.query(`INSERT INTO veo.wallet_entries(user_id,amount,note,ref,created_at)
        VALUES ($1,$2,$3,$4,$5)`, [
        SEED.driverMai.id,
        Math.round(fare * DRIVER_SHARE) - fare,
        "Ph\xED n\u1EC1n t\u1EA3ng chuy\u1EBFn " + code + " (ti\u1EC1n m\u1EB7t)",
        "fee:" + id,
        at
      ]);
      trips++;
    }
    return { trips, tags };
  });
}

// apps/api/src/veo/auth.routes.ts
import { createHash as createHash2, createHmac as createHmac3, randomInt, randomBytes as randomBytes3 } from "node:crypto";
import { z as z4 } from "zod";

// apps/api/src/lib/driverAreas.ts
import { z as z3 } from "zod";

// apps/driver/src/lib/driverAreas.ts
var MAX_AREAS = 10;
var AREA_LENGTH = 80;
function cleanArea(s) {
  const name2 = s.normalize("NFC").trim().replace(/\s+/g, " ");
  const district = /^(?:(?:q(?:uận|uan)?\.?)\s*)?0*([1-9]\d?)$/i.exec(name2);
  return district ? "Qu\u1EADn " + district[1] : name2;
}
var areaKey = (s) => cleanArea(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
function areaProblem(name2) {
  if (!name2 || !/[a-z0-9\u00c0-\u1ef9]/i.test(name2) || /[<>\u0000-\u001f\u007f]/.test(name2)) return "Vui l\xF2ng nh\u1EADp t\xEAn khu v\u1EF1c.";
  return name2.length > AREA_LENGTH ? "T\xEAn khu v\u1EF1c d\xE0i t\u1ED1i \u0111a 80 k\xFD t\u1EF1." : "";
}
var hints = [
  "Qu\u1EADn 1",
  "Qu\u1EADn 3",
  "Qu\u1EADn 7",
  "Qu\u1EADn 10",
  "B\xECnh Th\u1EA1nh",
  "Th\u1EE7 \u0110\u1EE9c",
  ...Array.from({ length: 12 }, (_, i) => "Qu\u1EADn " + (i + 1)),
  "Ph\xFA Nhu\u1EADn",
  "G\xF2 V\u1EA5p",
  "T\xE2n B\xECnh",
  "T\xE2n Ph\xFA",
  "B\xECnh T\xE2n",
  "B\xECnh Ch\xE1nh",
  "Nh\xE0 B\xE8",
  "C\u1EE7 Chi",
  "H\xF3c M\xF4n",
  "C\u1EA7n Gi\u1EDD",
  "H\u1EA3i Ch\xE2u, \u0110\xE0 N\u1EB5ng",
  "C\u1EA7u Gi\u1EA5y, H\xE0 N\u1ED9i",
  "Ninh Ki\u1EC1u, C\u1EA7n Th\u01A1"
];

// apps/api/src/lib/driverAreas.ts
var name = z3.string().max(256).transform(cleanArea).refine((s) => !areaProblem(s), "T\xEAn khu v\u1EF1c ph\u1EA3i c\xF3 t\u1EEB 1 \u0111\u1EBFn 80 k\xFD t\u1EF1");
var driverAreas = z3.array(name).min(1, "H\xE3y ch\u1ECDn \xEDt nh\u1EA5t m\u1ED9t khu v\u1EF1c").max(MAX_AREAS, "Ch\u1ECDn t\u1ED1i \u0111a 10 khu v\u1EF1c").refine((names) => new Set(names.map(areaKey)).size === names.length, "Khu v\u1EF1c kh\xF4ng \u0111\u01B0\u1EE3c tr\xF9ng nhau");

// apps/api/src/veo/auth.routes.ts
var DOC_KINDS = ["id_front", "id_back", "license", "vehicle_reg", "portrait"];
var DOC_LABEL = { id_front: "CCCD m\u1EB7t tr\u01B0\u1EDBc", id_back: "CCCD m\u1EB7t sau", license: "Gi\u1EA5y ph\xE9p l\xE1i xe", vehicle_reg: "C\xE0-v\u1EB9t xe", portrait: "\u1EA2nh ch\xE2n dung" };
var normalizePhone = (value) => value.replace(/\s/g, "").replace(/^\+84/, "0");
var phoneSchema = z4.string().transform(normalizePhone).pipe(z4.string().regex(/^0\d{9}$/, "S\u1ED1 \u0111i\u1EC7n tho\u1EA1i kh\xF4ng h\u1EE3p l\u1EC7"));
var hash = (s) => createHash2("sha256").update(s).digest("hex");
var emailSchema = z4.string().trim().toLowerCase().pipe(z4.email("Email kh\xF4ng h\u1EE3p l\u1EC7"));
var passwordSchema = z4.string().min(6, "M\u1EADt kh\u1EA9u c\u1EA7n \xEDt nh\u1EA5t 6 k\xFD t\u1EF1").max(72);
var ME_SQL = `SELECT u.id, u.name, u.phone, u.email, u.role, d.vehicle_type AS "vehicleType", d.vehicle_name AS "vehicleName",
  d.plate, d.rating, d.online, d.lat, d.lng, d.status AS "driverStatus", d.profile, d.review_note AS "reviewNote",
  (SELECT coalesce(array_agg(kind), '{}') FROM veo.driver_documents x WHERE x.user_id = u.id) AS "documents" FROM veo.users u LEFT JOIN veo.drivers d ON d.user_id = u.id WHERE u.id = $1`;
var input = z4.object({ phone: phoneSchema, role: z4.enum(["customer", "driver"]) });
var demoId = (id) => Object.values(SEED).some((v) => typeof v === "object" && "id" in v && v.id === id);
var otpDigest = (phone, purpose, code) => createHmac3("sha256", config.veoJwtSecret).update([purpose, phone, code].join("/")).digest("hex");
async function requestCode(db, raw, purpose) {
  const { phone, role } = input.parse(raw);
  const account = await one(db, "SELECT id,role FROM veo.users WHERE phone=$1", [phone]);
  if (purpose === "register" && account) throw conflict("phone_taken", "S\u1ED1 n\xE0y \u0111\xE3 c\xF3 t\xE0i kho\u1EA3n. H\xE3y \u0111\u0103ng nh\u1EADp ho\u1EB7c ch\u1ECDn s\u1ED1 kh\xE1c.");
  if (purpose !== "register" && (!account || account.role !== role || demoId(account.id))) throw notFound("Sai s\u1ED1 \u0111i\u1EC7n tho\u1EA1i ho\u1EB7c ch\u01B0a \u0111\u0103ng k\xFD.");
  const code = purpose === "register" ? String(randomInt(1e5, 1e6)) : void 0;
  const digest = code ? otpDigest(phone, purpose, code) : null;
  await db.query(`INSERT INTO veo.web_challenges(phone,role,purpose,digest,expires_at) VALUES($1,$2,$3,$4,now()+interval '5 minutes')
    ON CONFLICT(phone,role,purpose) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,attempts=0`, [phone, role, purpose, digest]);
  return { sent: false, expiresInSec: 300, devCode: code, mode: code ? "practice" : "staff" };
}
async function staffCode(db, payload) {
  const { phone, role, purpose } = input.extend({ purpose: z4.enum(["login", "reset"]) }).parse(payload);
  const code = String(randomInt(1e5, 1e6));
  const changed = await db.query(`UPDATE veo.web_challenges SET digest=$4,expires_at=now()+interval '5 minutes',attempts=0
   WHERE phone=$1 AND role=$2 AND purpose=$3 AND digest IS NULL AND expires_at>now()`, [phone, role, purpose, otpDigest(phone, purpose, code)]);
  if (!changed.rowCount) throw notFound("Ch\u01B0a c\xF3 y\xEAu c\u1EA7u t\u01B0\u01A1ng \u1EE9ng. Ng\u01B0\u1EDDi d\xF9ng c\u1EA7n b\u1EA5m Y\xEAu c\u1EA7u m\xE3 OTP r\u1ED3i th\u1EED l\u1EA1i trong 5 ph\xFAt.");
  return { code };
}
async function consumeCode(db, phone, role, purpose, code, password) {
  const result = await withTx(db, async (tx) => {
    const args = [phone, role, purpose];
    const otp = await one(tx, `SELECT * FROM veo.web_challenges WHERE phone=$1 AND role=$2 AND purpose=$3 AND expires_at>now() FOR UPDATE`, args);
    if (!otp || otp.attempts >= 5 || !otp.digest) return null;
    if (otp.digest !== otpDigest(phone, purpose, code)) {
      await tx.query("UPDATE veo.web_challenges SET attempts=attempts+1 WHERE phone=$1 AND role=$2 AND purpose=$3", args);
      return null;
    }
    await tx.query("DELETE FROM veo.web_challenges WHERE phone=$1 AND role=$2 AND purpose=$3", args);
    if (purpose === "register") {
      const regToken = randomBytes3(24).toString("base64url");
      await tx.query(`INSERT INTO veo.web_challenges(phone,role,purpose,digest,expires_at) VALUES($1,$2,'complete',$3,now()+interval '30 minutes')
       ON CONFLICT(phone,role,purpose) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,attempts=0`, [phone, role, hash("reg:" + regToken)]);
      return { phone, regToken };
    }
    const user = await one(tx, "SELECT id,role FROM veo.users WHERE phone=$1 AND role=$2 FOR UPDATE", [phone, role]);
    if (!user || demoId(user.id)) return null;
    if (purpose === "reset" && password) {
      await tx.query("UPDATE veo.users SET password_hash=$2,web_version=web_version+1 WHERE id=$1", [user.id, await hashPassword(password)]);
      await tx.query("DELETE FROM veo.web_challenges WHERE phone=$1", [phone]);
    }
    return { user: await one(tx, ME_SQL, [user.id]) };
  });
  if (!result) throw unauthorized("M\xE3 ch\u01B0a \u0111\xFAng, \u0111\xE3 \u0111\u01B0\u1EE3c d\xF9ng ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n. H\xE3y ki\u1EC3m tra l\u1EA1i.");
  if ("regToken" in result) return result;
  return { token: await signVeoToken({ sub: result.user.id, role: result.user.role }), user: result.user };
}
async function veoAuthRoutes(app, { db }) {
  app.post("/auth/otp/request", async (req) => requestCode(db, req.body, "login"));
  app.post("/auth/otp/verify", async (req) => {
    const { phone, role, code } = input.extend({ code: z4.string().regex(/^\d{6}$/) }).parse(req.body);
    return consumeCode(db, phone, role, "login", code);
  });
  app.post("/auth/password/otp", async (req) => requestCode(db, req.body, "reset"));
  app.post("/auth/password/reset", async (req) => {
    const { phone, role, code, password } = input.extend({ code: z4.string().regex(/^\d{6}$/), password: passwordSchema }).parse(req.body);
    return consumeCode(db, phone, role, "reset", code, password);
  });
  app.post("/auth/register/otp", async (req) => requestCode(db, req.body, "register"));
  app.post("/auth/register/verify", async (req) => {
    const { phone, role, code } = input.extend({ code: z4.string().regex(/^\d{6}$/) }).parse(req.body);
    return consumeCode(db, phone, role, "register", code);
  });
  app.get("/me", async (req) => {
    const c = await requireVeo(req);
    const user = await one(db, ME_SQL, [c.sub]);
    if (!user) throw unauthorized("Phi\xEAn kh\xF4ng c\xF2n t\xE0i kho\u1EA3n t\u01B0\u01A1ng \u1EE9ng. Vui l\xF2ng \u0111\u0103ng nh\u1EADp l\u1EA1i.");
    return { user };
  });
  app.post("/auth/login", async (req) => {
    const body = z4.object({ email: z4.string().trim().min(3), password: z4.string().min(1), role: z4.enum(["customer", "driver"]).optional() }).parse(req.body);
    const id = body.email.toLowerCase();
    const u = await one(db, `SELECT id, role, password_hash FROM veo.users WHERE lower(email) = $1 OR phone = $1`, [id.includes("@") ? id : normalizePhone(id)]);
    if (!u || demoId(u.id) || !u.password_hash || !await verifyPassword(body.password, u.password_hash)) throw unauthorized("Email, s\u1ED1 \u0111i\u1EC7n tho\u1EA1i ho\u1EB7c m\u1EADt kh\u1EA9u kh\xF4ng \u0111\xFAng");
    if (body.role && u.role !== body.role) {
      throw forbidden(u.role === "driver" ? "T\xE0i kho\u1EA3n n\xE0y l\xE0 t\xE0i x\u1EBF. H\xE3y d\xF9ng app TTAP Driver." : "T\xE0i kho\u1EA3n n\xE0y l\xE0 kh\xE1ch h\xE0ng. H\xE3y d\xF9ng app TTAP.");
    }
    return { token: await signVeoToken({ sub: u.id, role: u.role }), user: await one(db, ME_SQL, [u.id]) };
  });
  app.post("/me/password", async (req) => {
    const me = await requireVeo(req);
    const { current, password } = z4.object({ current: z4.string().min(1), password: passwordSchema }).parse(req.body);
    if (demoId(me.sub)) throw forbidden("Kh\xF4ng \u0111\u1ED5i m\u1EADt kh\u1EA9u c\u1EE7a t\xE0i kho\u1EA3n m\u1EABu.");
    const u = await one(db, "SELECT password_hash FROM veo.users WHERE id = $1", [me.sub]);
    if (!u?.password_hash || !await verifyPassword(current, u.password_hash)) throw unauthorized("M\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i kh\xF4ng \u0111\xFAng");
    await db.query("UPDATE veo.users SET password_hash = $2 WHERE id = $1", [me.sub, await hashPassword(password)]);
    return { ok: true };
  });
  app.patch("/me", async (req) => {
    const me = await requireVeo(req);
    if (demoId(me.sub)) throw forbidden("H\xE3y \u0111\u0103ng nh\u1EADp t\xE0i kho\u1EA3n ri\xEAng \u0111\u1EC3 s\u1EEDa h\u1ED3 s\u01A1.");
    const body = z4.object({ name: z4.string().trim().min(2, "Nh\u1EADp h\u1ECD v\xE0 t\xEAn").max(80).optional(), email: emailSchema.optional() }).parse(req.body);
    if (body.email && await one(db, "SELECT 1 FROM veo.users WHERE lower(email) = $1 AND id <> $2", [body.email, me.sub])) {
      throw conflict("email_taken", "Email n\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c d\xF9ng cho t\xE0i kho\u1EA3n kh\xE1c");
    }
    await db.query("UPDATE veo.users SET name = coalesce($2, name), email = coalesce($3, email) WHERE id = $1", [me.sub, body.name ?? null, body.email ?? null]);
    return { user: await one(db, ME_SQL, [me.sub]) };
  });
  app.post("/driver/documents", async (req, reply) => {
    const me = await requireVeo(req, "driver");
    if (demoId(me.sub)) throw forbidden("D\xF9ng t\xE0i kho\u1EA3n ri\xEAng \u0111\u1EC3 g\u1EEDi \u1EA3nh.");
    const { kind, photoBase64 } = z4.object({ kind: z4.enum(DOC_KINDS), photoBase64: z4.string().min(100).max(6e6) }).parse(req.body);
    const buf = Buffer.from(photoBase64.replace(/^data:image\/\w+;base64,/, ""), "base64");
    if (buf.length < 64 || !(buf[0] === 255 && buf[1] === 216 || buf.subarray(1, 4).toString() === "PNG" || buf.subarray(8, 12).toString() === "WEBP")) throw badRequest("bad_photo", "Ch\u1ECDn \u1EA3nh JPG, PNG ho\u1EB7c WebP.");
    if (buf.length > 4e6) throw badRequest("photo_too_large", "\u1EA2nh qu\xE1 l\u1EDBn, h\xE3y ch\u1EE5p l\u1EA1i");
    const file = await saveEncrypted("driver-docs", `${me.sub}-${kind}`, buf);
    await db.query(`INSERT INTO veo.driver_documents (user_id, kind, file) VALUES ($1,$2,$3)
      ON CONFLICT (user_id, kind) DO UPDATE SET file = EXCLUDED.file, uploaded_at = now()`, [me.sub, kind, file]);
    reply.code(201);
    return { kind, uploaded: true };
  });
  app.get("/driver/documents/:kind", async (req, reply) => {
    const me = await requireVeo(req, "driver");
    const { kind } = z4.object({ kind: z4.enum(DOC_KINDS) }).parse(req.params);
    const d = await one(db, "SELECT file, uploaded_at FROM veo.driver_documents WHERE user_id = $1 AND kind = $2", [me.sub, kind]);
    if (!d) throw notFound("Ch\u01B0a c\xF3 \u1EA3nh n\xE0y");
    reply.header("cache-control", "no-store");
    return { kind, uploadedAt: d.uploaded_at, mime: "image/jpeg", base64: (await readEncrypted(d.file)).toString("base64") };
  });
  const driverSchema = z4.object({
    dob: z4.string().max(20).optional(),
    idNumber: z4.string().regex(/^\d{9,12}$/, "S\u1ED1 CCCD g\u1ED3m 12 ch\u1EEF s\u1ED1").optional(),
    address: z4.string().max(200).optional(),
    vehicleType: z4.enum(["bike", "car4", "car7"]).default("bike"),
    vehicleName: z4.string().trim().min(2, "Nh\u1EADp h\xE3ng v\xE0 \u0111\u1EDDi xe").max(60),
    plate: z4.string().trim().min(5, "Nh\u1EADp bi\u1EC3n s\u1ED1 xe").max(20),
    color: z4.string().max(30).optional(),
    licenseNo: z4.string().max(20).optional(),
    licenseClass: z4.string().max(5).optional(),
    areas: driverAreas.optional().default([]),
    docs: z4.array(z4.string().max(40)).max(10).default([])
  });
  app.post("/auth/register/complete", async (req, reply) => {
    const body = z4.object({
      phone: phoneSchema,
      regToken: z4.string().min(10),
      role: z4.enum(["customer", "driver"]),
      name: z4.string().trim().min(2, "Nh\u1EADp h\u1ECD v\xE0 t\xEAn").max(80),
      email: emailSchema,
      password: passwordSchema,
      driver: driverSchema.optional()
    }).parse(req.body);
    if (body.role === "driver" && !body.driver) throw badRequest("driver_profile_required", "Thi\u1EBFu th\xF4ng tin xe c\u1EE7a t\xE0i x\u1EBF");
    const id = await withTx(db, async (tx) => {
      const otp = await one(tx, "SELECT digest AS code_hash,expires_at FROM veo.web_challenges WHERE phone=$1 AND role=$2 AND purpose='complete' FOR UPDATE", [body.phone, body.role]);
      if (!otp || otp.code_hash !== hash("reg:" + body.regToken) || new Date(otp.expires_at) < /* @__PURE__ */ new Date()) {
        throw unauthorized("Phi\xEAn \u0111\u0103ng k\xFD \u0111\xE3 h\u1EBFt h\u1EA1n, h\xE3y x\xE1c minh l\u1EA1i s\u1ED1 \u0111i\u1EC7n tho\u1EA1i");
      }
      if (await one(tx, "SELECT 1 FROM veo.users WHERE phone = $1", [body.phone])) throw conflict("phone_taken", "S\u1ED1 \u0111i\u1EC7n tho\u1EA1i n\xE0y \u0111\xE3 c\xF3 t\xE0i kho\u1EA3n. H\xE3y \u0111\u0103ng nh\u1EADp.");
      if (await one(tx, "SELECT 1 FROM veo.users WHERE lower(email) = $1", [body.email])) throw conflict("email_taken", "Email n\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c d\xF9ng cho t\xE0i kho\u1EA3n kh\xE1c");
      const u = await one(
        tx,
        `INSERT INTO veo.users (phone, name, role, email, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [body.phone, body.name, body.role, body.email, await hashPassword(body.password)]
      );
      if (body.role === "driver") {
        const d = body.driver;
        await tx.query(
          `INSERT INTO veo.drivers (user_id, vehicle_type, vehicle_name, plate, online, status, profile) VALUES ($1,$2,$3,$4,false,'pending',$5)`,
          [
            u.id,
            d.vehicleType,
            d.vehicleName + (d.color ? ` ${d.color.toLowerCase()}` : ""),
            d.plate.toUpperCase(),
            JSON.stringify({ dob: d.dob, idNumber: d.idNumber, address: d.address, licenseNo: d.licenseNo, licenseClass: d.licenseClass, areas: d.areas, docs: d.docs, submittedAt: (/* @__PURE__ */ new Date()).toISOString() })
          ]
        );
        await openingBalance(tx, u.id);
      }
      await tx.query("DELETE FROM veo.web_challenges WHERE phone = $1", [body.phone]);
      return u.id;
    });
    reply.code(201);
    return { token: await signVeoToken({ sub: id, role: body.role }), user: await one(db, ME_SQL, [id]) };
  });
  app.post("/driver/resubmit", async (req) => {
    const me = await requireVeo(req, "driver");
    const r = await db.query(`UPDATE veo.drivers SET status = 'pending', profile = jsonb_set(coalesce(profile,'{}'), '{submittedAt}', to_jsonb(now()::text))
      WHERE user_id = $1 AND status = 'rejected'`, [me.sub]);
    if (!r.rowCount) throw conflict("not_rejected", "H\u1ED3 s\u01A1 kh\xF4ng \u1EDF tr\u1EA1ng th\xE1i b\u1ECB t\u1EEB ch\u1ED1i");
    return { user: await one(db, ME_SQL, [me.sub]) };
  });
}

// apps/api/src/veo/admin.routes.ts
import { z as z5 } from "zod";
async function veoAdminRoutes(app, ctx) {
  const { db } = ctx;
  const staffOf = async (req) => {
    const { sub } = await requireVeoStaff(req);
    const s = await one(db, "SELECT id, name, email, active FROM veo.staff WHERE id = $1", [sub]);
    if (!s?.active) throw forbidden("T\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB TTAP \u0111\xE3 b\u1ECB kh\xF3a");
    return s;
  };
  app.post("/admin/otp", async (req) => {
    await staffOf(req);
    return staffCode(db, req.body);
  });
  app.post("/admin/login", async (req) => {
    const b = z5.object({ email: z5.string().trim().min(3), password: z5.string().min(1) }).parse(req.body);
    const s = await one(db, "SELECT * FROM veo.staff WHERE lower(email) = lower($1)", [b.email]);
    if (s?.locked_until && new Date(s.locked_until) > /* @__PURE__ */ new Date()) throw unauthorized("Sai m\u1EADt kh\u1EA9u qu\xE1 nhi\u1EC1u l\u1EA7n. Th\u1EED l\u1EA1i sau 15 ph\xFAt.");
    if (!s || !s.active || !await verifyPassword(b.password, s.password_hash)) {
      if (s) await db.query(`UPDATE veo.staff SET failed_logins = failed_logins + 1,
          locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' END WHERE id = $1`, [s.id]);
      throw unauthorized("Email ho\u1EB7c m\u1EADt kh\u1EA9u kh\xF4ng \u0111\xFAng");
    }
    await db.query("UPDATE veo.staff SET failed_logins = 0, locked_until = NULL WHERE id = $1", [s.id]);
    return { token: await signVeoStaffToken(s.id), staff: { name: displayLabel(s.name), email: s.email } };
  });
  app.get("/admin/me", async (req) => {
    const s = await staffOf(req);
    return { name: displayLabel(s.name), email: s.email };
  });
  app.get("/admin/overview", async (req) => {
    await staffOf(req);
    const k = await one(db, `SELECT
        (SELECT count(*)::int FROM veo.drivers WHERE profile IS NOT NULL AND status = 'pending') AS pending,
        (SELECT count(*)::int FROM veo.drivers WHERE status = 'active') AS active,
        (SELECT count(*)::int FROM veo.drivers WHERE status = 'active' AND online) AS online,
        (SELECT count(*)::int FROM veo.drivers WHERE profile IS NOT NULL AND status = 'rejected') AS rejected,
        (SELECT count(*)::int FROM veo.drivers d WHERE d.status = 'active' AND EXISTS (SELECT 1 FROM veo.driver_documents x WHERE x.user_id = d.user_id
            AND x.uploaded_at > coalesce(d.docs_checked_at, d.reviewed_at, '-infinity'))) AS doc_updates,
        (SELECT count(*)::int FROM veo.trips WHERE created_at >= date_trunc('day', now())) AS trips_today,
        (SELECT count(*)::int FROM veo.trips WHERE status = 'searching') AS searching`);
    return { pendingSignups: k.pending, activeDrivers: k.active, onlineDrivers: k.online, rejectedSignups: k.rejected, docUpdates: k.doc_updates, tripsToday: k.trips_today, searchingTrips: k.searching };
  });
  app.get("/admin/drivers", async (req) => {
    await staffOf(req);
    const { status } = z5.object({ status: z5.enum(["pending", "active", "rejected", "updated", "all"]).default("pending") }).parse(req.query);
    const rows = await many(db, `SELECT u.id, u.name, u.phone, u.email, u.created_at, d.vehicle_type, d.vehicle_name, d.plate, d.status, d.profile, d.online, d.rating,
        d.reviewed_at, d.reviewed_by, d.review_note, d.docs_checked_at,
        (SELECT coalesce(json_agg(json_build_object('kind', x.kind, 'uploadedAt', x.uploaded_at) ORDER BY x.kind), '[]') FROM veo.driver_documents x WHERE x.user_id = u.id) AS docs
      FROM veo.drivers d JOIN veo.users u ON u.id = d.user_id
      WHERE ($1 = 'all' AND (d.profile IS NOT NULL OR d.status = 'active'))
         OR ($1 IN ('pending','rejected') AND d.profile IS NOT NULL AND d.status = $1)
         OR ($1 = 'active' AND d.status = 'active')
         OR ($1 = 'updated' AND d.status = 'active' AND EXISTS (SELECT 1 FROM veo.driver_documents x WHERE x.user_id = d.user_id
              AND x.uploaded_at > coalesce(d.docs_checked_at, d.reviewed_at, '-infinity')))
      ORDER BY coalesce(d.reviewed_at, u.created_at) DESC LIMIT 300`, [status]);
    const counts = await one(db, `SELECT
        count(*) FILTER (WHERE profile IS NOT NULL AND status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'active')::int AS active,
        count(*) FILTER (WHERE profile IS NOT NULL AND status = 'rejected')::int AS rejected,
        count(*) FILTER (WHERE status = 'active' AND EXISTS (SELECT 1 FROM veo.driver_documents x WHERE x.user_id = d.user_id
            AND x.uploaded_at > coalesce(d.docs_checked_at, d.reviewed_at, '-infinity')))::int AS updated
      FROM veo.drivers d`);
    return {
      counts,
      drivers: rows.map((r) => {
        const seenAt = r.docs_checked_at ?? r.reviewed_at;
        const documents = r.docs.map((x) => ({
          kind: x.kind,
          label: DOC_LABEL[x.kind] ?? x.kind,
          uploadedAt: x.uploadedAt,
          updatedAfterReview: r.status === "active" && !!seenAt && new Date(x.uploadedAt) > new Date(seenAt)
        }));
        return {
          userId: r.id,
          name: r.name,
          phone: r.phone,
          email: r.email,
          vehicleType: r.vehicle_type,
          vehicleName: r.vehicle_name,
          plate: r.plate,
          status: r.status,
          online: r.online,
          rating: r.rating == null ? null : Number(r.rating),
          submittedAt: r.profile?.submittedAt ?? r.created_at,
          reviewedAt: r.reviewed_at,
          reviewedBy: displayLabel(r.reviewed_by),
          reviewNote: r.review_note,
          dob: r.profile?.dob ?? null,
          idNumber: r.profile?.idNumber ?? null,
          address: r.profile?.address ?? null,
          licenseNo: r.profile?.licenseNo ?? null,
          licenseClass: r.profile?.licenseClass ?? null,
          areas: r.profile?.areas ?? [],
          documents,
          docsUpdated: documents.some((x) => x.updatedAfterReview)
        };
      })
    };
  });
  app.get("/admin/drivers/:userId/documents/:kind", async (req, reply) => {
    await staffOf(req);
    const { userId, kind } = z5.object({ userId: z5.uuid(), kind: z5.enum(DOC_KINDS) }).parse(req.params);
    const d = await one(db, "SELECT file FROM veo.driver_documents WHERE user_id = $1 AND kind = $2", [userId, kind]);
    if (!d) throw notFound("Ch\u01B0a c\xF3 \u1EA3nh n\xE0y");
    reply.type("image/jpeg").header("cache-control", "no-store");
    return readEncrypted(d.file);
  });
  app.post("/admin/drivers/:userId/review", async (req) => {
    const s = await staffOf(req);
    const { userId } = z5.object({ userId: z5.uuid() }).parse(req.params);
    const b = z5.object({ decision: z5.enum(["approve", "reject"]), note: z5.string().max(300).optional() }).parse(req.body);
    const d = await one(db, "SELECT status FROM veo.drivers WHERE user_id = $1 AND profile IS NOT NULL", [userId]);
    if (!d) throw notFound("Kh\xF4ng t\xECm th\u1EA5y h\u1ED3 s\u01A1 t\xE0i x\u1EBF");
    if (d.status !== "pending") throw conflict("not_pending", "H\u1ED3 s\u01A1 kh\xF4ng c\xF2n \u1EDF tr\u1EA1ng th\xE1i ch\u1EDD duy\u1EC7t");
    if (b.decision === "reject" && (b.note?.trim().length ?? 0) < 3) throw unprocessable("note_required", "H\xE3y ghi l\xFD do t\u1EEB ch\u1ED1i \u0111\u1EC3 t\xE0i x\u1EBF b\u1ED5 sung");
    if (b.decision === "approve") {
      const docs = (await many(db, "SELECT kind FROM veo.driver_documents WHERE user_id = $1", [userId])).map((x) => x.kind);
      const missing = ["id_front", "id_back", "license"].filter((k) => !docs.includes(k)).map((k) => DOC_LABEL[k]);
      if (missing.length) throw unprocessable("docs_missing", `C\xF2n thi\u1EBFu \u1EA3nh: ${missing.join(", ")}. H\xE3y t\u1EEB ch\u1ED1i \u0111\u1EC3 t\xE0i x\u1EBF b\u1ED5 sung.`);
    }
    const status = b.decision === "approve" ? "active" : "rejected";
    const reviewed = await db.query(
      `UPDATE veo.drivers SET status = $2, reviewed_at = now(), reviewed_by = $3, review_note = $4, docs_checked_at = now(),
        rating = CASE WHEN $2 = 'active' THEN 5.0 ELSE rating END WHERE user_id = $1 AND status = 'pending'`,
      [userId, status, s.name, b.decision === "reject" ? b.note.trim() : null]
    );
    if (!reviewed.rowCount) throw conflict("not_pending", "Hồ sơ không còn ở trạng thái chờ duyệt");
    await ctx.notifyUser(
      db,
      userId,
      b.decision === "approve" ? "H\u1ED3 s\u01A1 t\xE0i x\u1EBF \u0111\xE3 \u0111\u01B0\u1EE3c duy\u1EC7t" : "H\u1ED3 s\u01A1 t\xE0i x\u1EBF ch\u01B0a \u0111\u01B0\u1EE3c duy\u1EC7t",
      b.decision === "approve" ? "Ch\xE0o m\u1EEBng anh/ch\u1ECB \u0111\u1EBFn v\u1EDBi TTAP. B\u1EADt k\u1EBFt n\u1ED1i \u0111\u1EC3 b\u1EAFt \u0111\u1EA7u nh\u1EADn chuy\u1EBFn." : `L\xFD do: ${b.note.trim()}. B\u1ED5 sung r\u1ED3i g\u1EEDi l\u1EA1i h\u1ED3 s\u01A1 trong app.`,
      {}
    );
    return { userId, status };
  });
  app.post("/admin/drivers/:userId/docs-checked", async (req) => {
    await staffOf(req);
    const { userId } = z5.object({ userId: z5.uuid() }).parse(req.params);
    const r = await db.query("UPDATE veo.drivers SET docs_checked_at = now() WHERE user_id = $1", [userId]);
    if (!r.rowCount) throw notFound("Kh\xF4ng c\xF3 t\xE0i x\u1EBF");
    return { userId, checked: true };
  });
}

// apps/api/src/veo/customer.routes.ts
import { z as z6 } from "zod";

// apps/api/src/veo/places.ts
var PLACES = [
  { id: "himlam", name: "Him Lam Ph\xFA \u0110\xF4ng", address: "\u0110\u01B0\u1EDDng C, khu Him Lam Ph\xFA \u0110\xF4ng", lat: 10.86715, lng: 106.755, source: "popular" },
  { id: "anbinh", name: "Ch\u1EE3 An B\xECnh", address: "An B\xECnh, D\u0129 An", lat: 10.87247, lng: 106.75725, source: "popular" },
  { id: "lm81", name: "Landmark 81", address: "720A \u0110i\u1EC7n Bi\xEAn Ph\u1EE7, B\xECnh Th\u1EA1nh", lat: 10.795, lng: 106.7218, source: "popular" },
  { id: "leloi12", name: "12 L\xEA L\u1EE3i", address: "B\u1EBFn Ngh\xE9, Qu\u1EADn 1", lat: 10.7745, lng: 106.7019, source: "popular" },
  { id: "ddt107", name: "H\u1EBBm 107 \u0110\xE0o Duy T\u1EEB", address: "Ph\u01B0\u1EDDng Di\xEAn H\u1ED3ng (P.5, Qu\u1EADn 10 c\u0169) \xB7 c\xF3 th\xF9ng ReLoop", lat: 10.76012, lng: 106.66625, source: "popular" },
  { id: "hlpd", name: "Him Lam Ph\xFA \u0110\xF4ng", address: "D\u0129 An, B\xECnh D\u01B0\u01A1ng \xB7 gi\xE1p Th\u1EE7 \u0110\u1EE9c", lat: 10.86715, lng: 106.755, source: "popular" },
  { id: "td01", name: "47 \u0110\u01B0\u1EDDng C", address: "Him Lam Ph\xFA \u0110\xF4ng, D\u0129 An, B\xECnh D\u01B0\u01A1ng \xB7 c\xF3 th\xF9ng ReLoop", lat: 10.8673586, lng: 106.7547046, source: "popular" },
  { id: "tsn", name: "S\xE2n bay T\xE2n S\u01A1n Nh\u1EA5t", address: "Tr\u01B0\u1EDDng S\u01A1n, T\xE2n B\xECnh", lat: 10.8185, lng: 106.6588, source: "popular" },
  { id: "benthanh", name: "Ch\u1EE3 B\u1EBFn Th\xE0nh", address: "L\xEA L\u1EE3i, Qu\u1EADn 1", lat: 10.7725, lng: 106.698, source: "popular" },
  { id: "ducba", name: "Nh\xE0 th\u1EDD \u0110\u1EE9c B\xE0", address: "01 C\xF4ng x\xE3 Paris, Qu\u1EADn 1", lat: 10.7798, lng: 106.699, source: "popular" },
  { id: "bitexco", name: "Bitexco Financial Tower", address: "2 H\u1EA3i Tri\u1EC1u, Qu\u1EADn 1", lat: 10.7716, lng: 106.7044, source: "popular" },
  { id: "tcv", name: "Th\u1EA3o C\u1EA7m Vi\xEAn", address: "2 Nguy\u1EC5n B\u1EC9nh Khi\xEAm, Qu\u1EADn 1", lat: 10.7875, lng: 106.7053, source: "popular" },
  { id: "bk", name: "\u0110\u1EA1i h\u1ECDc B\xE1ch Khoa", address: "268 L\xFD Th\u01B0\u1EDDng Ki\u1EC7t, Qu\u1EADn 10", lat: 10.7724, lng: 106.6579, source: "popular" },
  { id: "crescent", name: "Crescent Mall", address: "101 T\xF4n D\u1EADt Ti\xEAn, Qu\u1EADn 7", lat: 10.7292, lng: 106.7189, source: "popular" },
  { id: "shtp", name: "Khu C\xF4ng ngh\u1EC7 cao", address: "Xa l\u1ED9 H\xE0 N\u1ED9i, TP. Th\u1EE7 \u0110\u1EE9c", lat: 10.8411, lng: 106.81, source: "popular" }
];
var fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
var GEOCODER = (process.env.GEOCODER_URL ?? (process.env.VITEST ? "off" : "https://photon.komoot.io")).replace(/\/$/, "");
var VN_BBOX = "102.1,8.2,109.6,23.4";
var UA = "VeoReLoop/1.0 (student project; ReLoop Battery)";
var cache = /* @__PURE__ */ new Map();
var windowStart = 0;
var inWindow = 0;
async function getJson(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 10 * 6e4) return hit.value;
  const now = Date.now();
  if (now - windowStart > 1e3) {
    windowStart = now;
    inWindow = 0;
  }
  if (++inWindow > 5) return null;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3500);
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const value = await res.json();
    cache.set(url, { at: Date.now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  } catch {
    return null;
  }
}
function toPlace(f) {
  const p = f?.properties ?? {};
  const [lng, lat] = f?.geometry?.coordinates ?? [];
  if (typeof lat !== "number" || p.countrycode && p.countrycode !== "VN") return null;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const name2 = p.name || street || p.district || p.city || "\u0110\u1ECBa \u0111i\u1EC3m";
  const parts = [p.name && street ? street : "", p.locality, p.district, p.city ?? p.county, p.state].filter((x, i, a) => x && x !== name2 && a.indexOf(x) === i);
  return { id: `osm:${p.osm_type ?? ""}${p.osm_id ?? `${lat},${lng}`}`, name: name2, address: parts.slice(0, 3).join(", ") || "Vi\u1EC7t Nam", lat, lng, source: "map" };
}
async function searchPlaces(q, near) {
  const k = fold(q.trim()).replace(/[,\s]+/g, " ");
  const local = k ? PLACES.filter((p) => fold(`${p.name} ${p.address}`).replace(/[,\s]+/g, " ").includes(k)) : PLACES.slice(0, 5);
  if (k.length < 2 || GEOCODER === "off") return local;
  const bias = near ? `&lat=${near.lat}&lon=${near.lng}` : "&lat=10.7769&lon=106.7009";
  const j = await getJson(`${GEOCODER}/api/?q=${encodeURIComponent(q.trim())}&limit=8&bbox=${VN_BBOX}${bias}`);
  const remote = (j?.features ?? []).map(toPlace).filter((p) => !!p);
  const seen = new Set(local.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`));
  return [...local, ...remote.filter((p) => !seen.has(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`))].slice(0, 12);
}
async function reversePlace(lat, lng) {
  const d2 = (p) => (p.lat - lat) ** 2 + (p.lng - lng) ** 2;
  const near = PLACES.filter((p) => Math.abs(p.lat - lat) < 4e-4 && Math.abs(p.lng - lng) < 4e-4).sort((a, b) => d2(a) - d2(b))[0];
  if (near) return { ...near, lat, lng };
  if (GEOCODER !== "off") {
    const j = await getJson(`${GEOCODER}/reverse?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&limit=1`);
    const p = toPlace(j?.features?.[0]);
    if (p) return { ...p, lat, lng };
  }
  return { id: `pin:${lat.toFixed(5)},${lng.toFixed(5)}`, name: "V\u1ECB tr\xED \u0111\xE3 ghim", address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, source: "map" };
}

// apps/api/src/veo/customer.routes.ts
var pointSchema = z6.object({ name: z6.string().min(1), lat: z6.number(), lng: z6.number() });
async function veoCustomerRoutes(app, ctx) {
  const { db } = ctx;
  app.get("/places", async (req) => {
    await requireVeo(req);
    const { q, lat, lng } = z6.object({ q: z6.string().max(120).default(""), lat: z6.coerce.number().optional(), lng: z6.coerce.number().optional() }).parse(req.query);
    return { places: await searchPlaces(q, lat != null && lng != null ? { lat, lng } : void 0) };
  });
  app.get("/places/reverse", async (req) => {
    await requireVeo(req);
    const { lat, lng } = z6.object({ lat: z6.coerce.number().min(-90).max(90), lng: z6.coerce.number().min(-180).max(180) }).parse(req.query);
    return { place: await reversePlace(lat, lng) };
  });
  app.post("/fare-estimate", async (req) => {
    await requireVeo(req, "customer");
    const { pickup, dropoff } = z6.object({ pickup: pointSchema, dropoff: pointSchema }).parse(req.body);
    return fareOptions(pickup, dropoff);
  });
  async function reloopArea(p) {
    try {
      const r = await ctx.reloop("GET", `/integration/v1/areas/check?lat=${p.lat}&lng=${p.lng}`);
      if (r.status < 400 && typeof r.body?.supported === "boolean") {
        return { supported: r.body.supported, areaName: r.body.areaName ?? null };
      }
    } catch {
    }
    return { supported: false, areaName: null, unavailable: true };
  }
  async function heldSubmission(customerId) {
    try {
      const r = await ctx.reloop("GET", `/integration/v1/customers/${encodeURIComponent(customerId)}/held-submission`);
      if (r.status < 400 && r.body?.submission !== void 0) return r.body.submission;
    } catch {
    }
    return void 0;
  }
  app.get("/reloop/held", async (req) => {
    const me = await requireVeo(req, "customer");
    const s = await heldSubmission(me.sub);
    if (s === void 0) return { submission: null, unavailable: true };
    return {
      submission: s ? {
        submissionId: s.id,
        code: s.code,
        totalCount: s.totalCount,
        estimatedGrams: s.estimatedGrams,
        estimatedPoints: s.estimatedPoints,
        heldReason: s.held?.reason ?? null,
        heldAt: s.held?.at ?? null
      } : null
    };
  });
  app.get("/reloop/availability", async (req) => {
    const me = await requireVeo(req, "customer");
    const { lat, lng } = z6.object({ lat: z6.coerce.number(), lng: z6.coerce.number() }).parse(req.query);
    const grant2 = await one(db, `SELECT 1 FROM veo.miniapp_grants WHERE user_id = $1 AND app_id = 'reloop' AND revoked_at IS NULL`, [me.sub]);
    const a = await reloopArea({ lat, lng });
    return { show: a.supported, areaName: a.areaName, linked: !!grant2, ...a.unavailable ? { unavailable: true } : {} };
  });
  app.post('/trips', async (req, reply) => {
    const me = await requireVeo(req, 'customer');
    const body = z6.object({
      pickup: pointSchema, dropoff: pointSchema,
      vehicleType: z6.enum(['bike', 'car4', 'car7']),
      reloopSubmissionId: z6.uuid().optional(),
      /** Khách tắt "gửi kèm" lượt pin đang Chờ ghép cho riêng chuyến này */
      skipHeldBattery: z6.boolean().optional(),
      paymentMethod: z6.enum(['cash', 'transfer']).default('cash'),
      promoCode: z6.string().max(20).optional()
    }).parse(req.body);
    // Lượt pin "Chờ ghép" từ chuyến trước tự gắn vào chuyến này nếu điểm đón trong khu vực có ReLoop
    let submissionId = body.reloopSubmissionId ?? null;
    if (!submissionId && !body.skipHeldBattery) {
      const held = await heldSubmission(me.sub);
      if (held && (await reloopArea(body.pickup)).supported) submissionId = held.id;
    }
    const km = routeKm(body.pickup, body.dropoff);
    const trip = await withTx(db, async (tx) => {
      // Tuần tự hóa hai lần bấm đặt xe, kể cả khi không có mã giảm.
      await tx.query('SELECT id FROM veo.users WHERE id = $1 FOR UPDATE', [me.sub]);
      const active = await one(tx, `SELECT id FROM veo.trips WHERE customer_id = $1 AND status IN ('searching','assigned','arrived','in_progress')`, [me.sub]);
      if (active) throw conflict('active_trip_exists', 'Bạn đang có một chuyến chưa kết thúc', { tripId: active.id });
      const fare = fareFor(body.vehicleType, km);
      let discount = 0; let promo = null;
      if (body.promoCode) {
        const p = await one(tx, `SELECT * FROM veo.promo_codes WHERE code = $1 AND user_id = $2 AND used_at IS NULL AND used_trip_id IS NULL AND valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date FOR UPDATE`, [body.promoCode, me.sub]);
        if (!p) throw unprocessable('invalid_promo', 'Mã giảm giá không hợp lệ hoặc đã dùng');
        const scope = body.vehicleType === 'bike' ? 'bike' : 'car';
        if (p.vehicle_scope !== 'all' && p.vehicle_scope !== scope)
          throw unprocessable('promo_vehicle_mismatch', 'Mã giảm giá không áp dụng cho loại xe này. Chọn mã khác hoặc bỏ mã.');
        discount = Math.min(fare, p.discount_vnd ?? Math.min(Math.round(fare * (p.discount_pct ?? 0) / 100), p.max_vnd ?? fare));
        if (!(discount > 0)) throw unprocessable('invalid_promo', 'Mã không có giá trị giảm. Hãy chọn mã khác.');
        promo = p.code;
      }
      const trip = await one(tx, `INSERT INTO veo.trips (customer_id, vehicle_type, pickup, dropoff, distance_km, fare, status, reloop_submission_id, payment_method, promo_code, discount_vnd)
        VALUES ($1,$2,$3,$4,$5,$6,'searching',$7,$8,$9,$10) RETURNING id, code`,
        [me.sub, body.vehicleType, JSON.stringify(body.pickup), JSON.stringify(body.dropoff), km, fare, submissionId, body.paymentMethod, promo, discount]);
      if (body.paymentMethod==='transfer' && fare===discount)
        await tx.query("UPDATE veo.trips SET paid_at=now(),payment_ref='COVERED' WHERE id=$1",[trip.id]);
      if (submissionId) await tx.query(`UPDATE veo.trips SET battery_sync = '{"action":"book"}' WHERE id = $1`, [trip.id]);
      if (promo) await tx.query('UPDATE veo.promo_codes SET used_trip_id = $2 WHERE code = $1', [promo, trip.id]);
      return trip;
    });
    if (submissionId) {
      const r = await ctx.reloop('POST', '/integration/v1/trips/battery-booked',
        { externalTripId: trip.code, externalCustomerId: me.sub, submissionId }).catch(() => null);
      const ok = r?.status === 200 && r.body?.accepted === true && r.body.submission?.id === submissionId;
      const confirmed = ok && await db.query(`UPDATE veo.trips SET battery_sync = NULL WHERE id = $1
        AND status = 'searching' AND battery_sync->>'action' = 'book'`, [trip.id]);
      if (!confirmed || !confirmed.rowCount) {
        await db.query(`UPDATE veo.trips SET status = 'cancelled', battery_sync = '{"action":"cancel"}', updated_at = now()
          WHERE id = $1 AND status = 'searching' AND battery_sync->>'action' = 'book'`, [trip.id]);
        await syncBattery(ctx, trip.id);
        throw conflict('battery_booking_failed', 'Chưa xác nhận được lượt gửi pin. Chuyến chưa được đặt. Hãy kiểm tra lượt gửi rồi thử lại.');
      }
    }
    await dispatchTrip(ctx, trip.id);
    reply.code(201);
    return getTrip(trip.id, me.sub);
  });
  app.get("/trips/current", async (req) => {
    const me = await requireVeo(req, "customer");
    await expireStaleOffers(ctx);
    const t = await one(db, `SELECT id FROM veo.trips WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1`, [me.sub]);
    return { trip: t ? await getTrip(t.id, me.sub) : null };
  });
  app.get("/trips", async (req) => {
    const me = await requireVeo(req, "customer");
    const rows = await many(db, `SELECT id FROM veo.trips WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`, [me.sub]);
    return { trips: await Promise.all(rows.map((r) => getTrip(r.id, me.sub, false))) };
  });
  app.get("/trips/:id", async (req) => {
    const me = await requireVeo(req, "customer");
    const { id } = z6.object({ id: z6.uuid() }).parse(req.params);
    return getTrip(id, me.sub);
  });
  app.post('/trips/:id/cancel', async (req) => {
    const me = await requireVeo(req, 'customer');
    const { id } = z6.object({ id: z6.uuid() }).parse(req.params);
    const t = await withTx(db, async (tx) => {
      const t = await one(tx, 'SELECT * FROM veo.trips WHERE id = $1 AND customer_id = $2 FOR UPDATE', [id, me.sub]);
      if (!t) throw notFound('Không tìm thấy chuyến');
      if (!['searching', 'assigned', 'arrived'].includes(t.status)) throw conflict('cannot_cancel', 'Chuyến đã bắt đầu, không hủy được');
      const refund=t.payment_method==='transfer' && t.paid_at && t.fare>t.discount_vnd
        ? (t.payment_simulated ? 'reversed' : 'pending') : null;
      await tx.query(`UPDATE veo.trips SET status='cancelled',updated_at=now(),refund_status=$2,
        battery_sync=CASE WHEN reloop_submission_id IS NOT NULL THEN '{"action":"cancel"}'::jsonb END,
        refund_requested_at=CASE WHEN $2::text IS NOT NULL THEN now() END WHERE id=$1`, [id,refund]);
      if (refund) await ctx.notifyUser(tx,me.sub,'Đã hủy chuyến '+t.code,refund==='reversed'
        ? 'Đã hoàn tác thanh toán thử nghiệm. Không phát sinh giao dịch ngân hàng.'
        : 'Đã ghi nhận yêu cầu hoàn tiền. Liên hệ hỗ trợ để đối soát với ngân hàng.',{tripId:id});
      await tx.query(`UPDATE veo.trip_offers SET status = 'expired' WHERE trip_id = $1 AND status = 'pending'`, [id]);
      if (t.driver_id) await ctx.notifyUser(tx, t.driver_id, 'Khách đã hủy chuyến', `Chuyến ${t.code} đã bị hủy`, { tripId: id });
      return t;
    });
    if (t.reloop_submission_id) await syncBattery(ctx, id);
    return getTrip(id, me.sub);
  });
  app.get("/notifications", async (req) => {
    const me = await requireVeo(req);
    const { since } = z6.object({ since: z6.iso.datetime().optional() }).parse(req.query);
    const rows = await many(db, `SELECT id, source, title, body, data, created_at AS "createdAt", read_at AS "readAt" FROM veo.notifications
      WHERE user_id = $1 AND ($2::timestamptz IS NULL OR created_at > $2) ORDER BY created_at DESC LIMIT 30`, [me.sub, since ?? null]);
    return { notifications: rows.map((r) => ({ ...r, body: displayLabel(r.body) })) };
  });
  app.get("/miniapps", async (req) => {
    const me = await requireVeo(req);
    const grants = await many(db, `SELECT app_id, scopes FROM veo.miniapp_grants WHERE user_id = $1 AND revoked_at IS NULL`, [me.sub]);
    return { miniapps: Object.values(MINIAPPS).map(({ driverScopes, ...m }) => ({ ...m, scopes: me.role === "driver" ? driverScopes : m.scopes, granted: grants.some((g) => g.app_id === m.id) })) };
  });
  app.post("/miniapps/:appId/grants", async (req) => {
    const me = await requireVeo(req);
    const { appId } = z6.object({ appId: z6.enum(Object.keys(MINIAPPS)) }).parse(req.params);
    const scopes = (me.role === "driver" ? MINIAPPS[appId].driverScopes : MINIAPPS[appId].scopes).map((s) => s.id);
    await db.query(`INSERT INTO veo.miniapp_grants (user_id, app_id, scopes) VALUES ($1,$2,$3)
      ON CONFLICT (user_id, app_id) DO UPDATE SET scopes = EXCLUDED.scopes, granted_at = now(), revoked_at = NULL`, [me.sub, appId, scopes]);
    return { granted: true, scopes };
  });
  app.delete("/miniapps/:appId/grants", async (req) => {
    const me = await requireVeo(req);
    const { appId } = z6.object({ appId: z6.enum(Object.keys(MINIAPPS)) }).parse(req.params);
    await db.query(`UPDATE veo.miniapp_grants SET revoked_at = now() WHERE user_id = $1 AND app_id = $2`, [me.sub, appId]);
    return { granted: false };
  });
  app.post("/miniapps/:appId/link-token", async (req) => {
    const me = await requireVeo(req);
    const { appId } = z6.object({ appId: z6.enum(Object.keys(MINIAPPS)) }).parse(req.params);
    const g = await one(db, `SELECT 1 FROM veo.miniapp_grants WHERE user_id = $1 AND app_id = $2 AND revoked_at IS NULL`, [me.sub, appId]);
    if (!g) throw unprocessable("grant_required", "B\u1EA1n ch\u01B0a cho ph\xE9p miniapp n\xE0y d\xF9ng t\xE0i kho\u1EA3n TTAP");
    return { linkToken: await signLinkToken({ sub: me.sub, role: me.role, app: appId }), expiresInSec: 300 };
  });
  async function getTrip(id, customerId, withBattery = true) {
    const t = await one(db, `SELECT t.*, u.name AS driver_name, d.vehicle_name, d.plate, d.rating, d.lat AS driver_lat, d.lng AS driver_lng
      FROM veo.trips t LEFT JOIN veo.users u ON u.id = t.driver_id LEFT JOIN veo.drivers d ON d.user_id = t.driver_id
      WHERE t.id = $1 AND t.customer_id = $2`, [id, customerId]);
    if (!t) throw notFound('Không tìm thấy chuyến');
    let battery = null;
    // Tài xế chuyến này không nhận pin → app khách hiện rõ, lượt gửi đang "Chờ ghép"
    let batteryHeld = t.battery_note
      ? { submissionId: t.battery_note.submissionId, code: t.battery_note.code, reason: t.battery_note.reason, at: t.battery_note.at } : null;
    let batterySyncPending = !!t.battery_sync;
    let released = false;
    if (withBattery && t.reloop_submission_id && !batterySyncPending && t.status !== 'cancelled') {
      const r = await ctx.reloop('GET', `/integration/v1/trips/${encodeURIComponent(t.code)}/battery`).catch(() => null);
      if (r?.status === 200 && r.body?.hasBattery === true && r.body.submission?.id === t.reloop_submission_id) {
        const s = r.body.submission;
        battery = { submissionId: s.id, code: s.code, status: s.status, statusLabel: s.statusLabel, totalCount: s.totalCount, estimatedGrams: s.estimatedGrams, qrCode: s.qrCode };
      } else if (r?.status === 200 && r.body?.hasBattery === false && r.body.held?.submissionId === t.reloop_submission_id) {
        batteryHeld = r.body.held;
      } else if (r?.status === 200 && r.body?.hasBattery === false && r.body.releasedId === t.reloop_submission_id) {
        released = true;
      } else batterySyncPending = true;
    }
    return {
      id: t.id, code: t.code, status: t.status, vehicleType: t.vehicle_type, vehicleName: VEHICLE_NAME[t.vehicle_type               ],
      pickup: t.pickup, dropoff: t.dropoff, distanceKm: t.distance_km, fare: t.fare, createdAt: t.created_at,
      discount: t.discount_vnd ?? 0, total: t.fare - (t.discount_vnd ?? 0), promoCode: t.promo_code, paymentMethod: t.payment_method, paid: !!t.paid_at, refundStatus:t.refund_status,
      unreadMessages: withBattery ? (await one (db, `SELECT count(*)::int AS n FROM veo.trip_messages WHERE trip_id = $1 AND sender_id <> $2 AND read_at IS NULL`, [t.id, customerId])) .n : 0,
      hasBattery: !!t.reloop_submission_id && !batteryHeld && !released && t.status !== 'cancelled', batterySyncPending, battery, batteryHeld, dispatchPriority: t.dispatch_priority ?? null,
      driver: t.driver_id ? { name: t.driver_name, vehicleName: t.vehicle_name, plate: t.plate, rating: t.rating, lat: t.driver_lat, lng: t.driver_lng } : null
    };
  }
}

// apps/api/src/veo/driver.routes.ts
import { z as z7 } from "zod";
async function veoDriverRoutes(app, ctx) {
  const { db } = ctx;
  app.patch("/driver/areas", async (req) => {
    const me = await requireVeo(req, "driver");
    const { areas } = z7.object({ areas: driverAreas }).strict().parse(req.body);
    const result = await one(db, `UPDATE veo.drivers
      SET profile = jsonb_set(coalesce(profile, '{}'::jsonb), '{areas}', $2::jsonb, true)
      WHERE user_id = $1 RETURNING profile->'areas' AS areas`, [me.sub, JSON.stringify(areas)]);
    if (!result) throw notFound("Kh\xF4ng t\xECm th\u1EA5y h\u1ED3 s\u01A1 t\xE0i x\u1EBF.");
    return result;
  });
  app.patch("/driver/status", async (req) => {
    const me = await requireVeo(req, "driver");
    const body = z7.object({ online: z7.boolean(), lat: z7.number().optional(), lng: z7.number().optional() }).parse(req.body);
    if (body.online) {
      const d = await one(db, "SELECT status FROM veo.drivers WHERE user_id = $1", [me.sub]);
      if (d?.status === "pending") throw forbidden("H\u1ED3 s\u01A1 t\xE0i x\u1EBF \u0111ang ch\u1EDD TTAP duy\u1EC7t, ch\u01B0a b\u1EADt k\u1EBFt n\u1ED1i \u0111\u01B0\u1EE3c");
      if (d?.status === "rejected") throw forbidden("H\u1ED3 s\u01A1 t\xE0i x\u1EBF ch\u01B0a \u0111\u01B0\u1EE3c duy\u1EC7t. B\u1ED5 sung r\u1ED3i g\u1EEDi l\u1EA1i h\u1ED3 s\u01A1.");
    }
    await db.query(
      `UPDATE veo.drivers SET online = $2, lat = coalesce($3, lat), lng = coalesce($4, lng), updated_at = now() WHERE user_id = $1`,
      [me.sub, body.online, body.lat ?? null, body.lng ?? null]
    );
    if (body.online) {
      const waiting = await many(db, `SELECT id FROM veo.trips t WHERE status = 'searching'
        AND NOT EXISTS (SELECT 1 FROM veo.trip_offers o WHERE o.trip_id = t.id AND o.status = 'pending')`);
      for (const w of waiting) await dispatchTrip(ctx, w.id);
    }
    return { online: body.online };
  });
  app.patch("/driver/location", async (req) => {
    const me = await requireVeo(req, "driver");
    const { lat, lng } = z7.object({ lat: z7.number().min(-90).max(90), lng: z7.number().min(-180).max(180) }).parse(req.body);
    await db.query("UPDATE veo.drivers SET lat = $2, lng = $3, updated_at = now() WHERE user_id = $1", [me.sub, lat, lng]);
    return { ok: true };
  });
  async function tripFor(userId, tripId) {
    const t = await one(db, `SELECT t.id, t.status, t.customer_id, t.driver_id FROM veo.trips t WHERE t.id = $1 AND (t.customer_id = $2 OR t.driver_id = $2)`, [tripId, userId]);
    if (!t || !t.driver_id) throw notFound("Kh\xF4ng t\xECm th\u1EA5y chuy\u1EBFn ho\u1EB7c chuy\u1EBFn ch\u01B0a c\xF3 t\xE0i x\u1EBF");
    return t;
  }
  app.get("/trips/:id/messages", async (req) => {
    const me = await requireVeo(req);
    const { id } = z7.object({ id: z7.uuid() }).parse(req.params);
    const t = await tripFor(me.sub, id);
    await db.query("UPDATE veo.trip_messages SET read_at = now() WHERE trip_id = $1 AND sender_id <> $2 AND read_at IS NULL", [id, me.sub]);
    const peerId = t.customer_id === me.sub ? t.driver_id : t.customer_id;
    const peer = await one(db, "SELECT name, phone FROM veo.users WHERE id = $1", [peerId]);
    const rows = await many(db, `SELECT id, body, created_at AS "at", (sender_id = $2) AS mine FROM veo.trip_messages WHERE trip_id = $1 ORDER BY created_at LIMIT 300`, [id, me.sub]);
    return { messages: rows, canSend: ["assigned", "arrived", "in_progress"].includes(t.status), peer: { name: peer.name, phone: peer.phone } };
  });
  app.post("/trips/:id/messages", async (req, reply) => {
    const me = await requireVeo(req);
    const { id } = z7.object({ id: z7.uuid() }).parse(req.params);
    const { body } = z7.object({ body: z7.string().trim().min(1, "Nh\u1EADp tin nh\u1EAFn").max(500) }).parse(req.body);
    const t = await tripFor(me.sub, id);
    if (!["assigned", "arrived", "in_progress"].includes(t.status)) throw conflict("chat_closed", "Chuy\u1EBFn \u0111\xE3 k\u1EBFt th\xFAc, kh\xF4ng nh\u1EAFn tin \u0111\u01B0\u1EE3c n\u1EEFa");
    const m = await one(db, `INSERT INTO veo.trip_messages (trip_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id, body, created_at AS "at"`, [id, me.sub, body]);
    reply.code(201);
    return { ...m, mine: true };
  });
  app.get("/driver/reloop-shift", async (req) => {
    const me = await requireVeo(req, "driver");
    const r = await ctx.reloop("GET", `/integration/v1/drivers/${encodeURIComponent(me.sub)}/shift`).catch(() => null);
    if (!r || r.status >= 400) return { available: false };
    return { available: true, ...r.body };
  });
  app.patch("/driver/reloop-shift", async (req) => {
    const me = await requireVeo(req, "driver");
    const { acceptingPins } = z7.object({ acceptingPins: z7.boolean() }).parse(req.body);
    const r = await ctx.reloop("PATCH", `/integration/v1/drivers/${encodeURIComponent(me.sub)}/shift`, { acceptingPins });
    if (r.status >= 400) throw new AppError(r.status, r.body?.code ?? "reloop_error", r.body?.message ?? "ReLoop ch\u01B0a nh\u1EADn \u0111\u01B0\u1EE3c thay \u0111\u1ED5i, th\u1EED l\u1EA1i sau");
    return { available: true, ...r.body };
  });
  app.get('/driver/offers', async (req) => {
    const me = await requireVeo(req, 'driver');
    await expireStaleOffers(ctx);
    const rows = await many(db, `SELECT o.id AS offer_id, o.created_at AS offered_at, t.* FROM veo.trip_offers o JOIN veo.trips t ON t.id = o.trip_id
      WHERE o.driver_id = $1 AND o.status = 'pending' AND t.status = 'searching' ORDER BY o.created_at`, [me.sub]);
    const ttlMs = DISPATCH.offerTtlSec * 1000;
    const offers = await Promise.all(rows.map(async (t) => ({
      offerId: t.offer_id, trip: await tripView(t),
      expiresAtMs: Math.min(new Date(t.offered_at).getTime() + ttlMs, new Date(t.created_at).getTime() + DISPATCH.searchTimeoutSec * 1000)
    })));
    // Dùng cùng đồng hồ PostgreSQL với lệnh nhận chuyến, kể cả khi giờ điện thoại bị lệch.
    const serverNowMs = offers.length
      ? Number((await one(db, 'SELECT floor(extract(epoch FROM clock_timestamp()) * 1000) AS ms')).ms)
      : Date.now();
    return { serverNowMs, ttlMs, offers: offers.filter(o => o.expiresAtMs > serverNowMs) };
  });
  app.post('/driver/offers/:id/accept', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { id } = z7.object({ id: z7.uuid() }).parse(req.params);
    // Tài xế báo túi thu gom đã đầy ngay lúc nhận: nhận chuyến nhưng không nhận pin
    const { bagFull } = z7.object({ bagFull: z7.boolean().optional() }).parse(req.body ?? {});
    let holdReason = null;
    const { o, pending } = await withTx(db, async (tx) => {
      // Hai lời mời khác nhau có thể cùng đến trước lần bấm nhận đầu tiên.
      const d = await one(tx, 'SELECT online, status, vehicle_type FROM veo.drivers WHERE user_id = $1 FOR UPDATE', [me.sub]);
      const o = await one(tx, `SELECT o.*, t.status AS trip_status, t.vehicle_type, t.code, t.reloop_submission_id, t.customer_id,
        (o.created_at <= clock_timestamp() - make_interval(secs => $3)
        OR t.created_at <= clock_timestamp() - make_interval(secs => $4)) AS expired FROM veo.trip_offers o
        JOIN veo.trips t ON t.id = o.trip_id WHERE o.id = $1 AND o.driver_id = $2 FOR UPDATE OF t, o`, [id, me.sub, DISPATCH.offerTtlSec, DISPATCH.searchTimeoutSec]);
      if (!o) throw notFound('Không tìm thấy đơn');
      if (o.status !== 'pending' || o.trip_status !== 'searching') throw conflict('offer_expired', 'Đơn đã hết hạn hoặc đã có tài xế khác nhận');
      const busy = await one(tx, `SELECT 1 FROM veo.trips WHERE driver_id = $1 AND status IN ('assigned','arrived','in_progress')`, [me.sub]);
      if (!d?.online || d.status !== 'active' || d.vehicle_type !== o.vehicle_type || busy || o.expired) {
        await tx.query("UPDATE veo.trip_offers SET status = 'expired' WHERE id = $1", [id]);
        return { o: null, pending: [{ trip_id: o.trip_id }] };
      }
      if (o.reloop_submission_id && bagFull) {
        holdReason = 'Túi thu gom của tài xế đã đầy';
      } else if (o.reloop_submission_id) {
        // Tài xế vừa hết túi / tắt nhận pin sau khi có đơn: vẫn nhận chuyến, lượt gửi pin về "Chờ ghép"
        const r = await ctx.reloop('POST', '/integration/v1/trips/driver-assigned', { externalTripId: o.code, externalDriverId: me.sub }).catch(() => null);
        if (r?.status === 422 && r.body?.code === 'driver_not_eligible') holdReason = r.body.details?.reason ?? 'Tài xế chuyến này không nhận pin';
        else if (r?.status === 404 && (await readTripBattery(ctx, { code: o.code, reloop_submission_id: o.reloop_submission_id }))?.released) {
          await tx.query('UPDATE veo.trips SET reloop_submission_id = NULL WHERE id = $1', [o.trip_id]);
        } else if (r?.status !== 200 || r.body?.ok !== true) throw conflict('battery_unavailable', 'Chưa xác nhận được lượt gửi pin với ReLoop. Hãy thử nhận lại.');
      }
      await tx.query(`UPDATE veo.trip_offers SET status = 'accepted' WHERE id = $1`, [id]);
      await tx.query(`UPDATE veo.trips SET status = 'assigned', driver_id = $2, updated_at = now(), battery_sync = $3 WHERE id = $1`,
        [o.trip_id, me.sub, holdReason ? JSON.stringify({ action: 'hold', reason: holdReason }) : null]);
      const profile = await one(tx, `SELECT u.name, d.plate FROM veo.users u JOIN veo.drivers d ON d.user_id = u.id WHERE u.id = $1`, [me.sub]);
      await ctx.notifyUser(tx, o.customer_id, 'Đã có tài xế', `${profile.name} · ${profile.plate} đang đến điểm đón`, { tripId: o.trip_id });
      const pending = await many(tx, `UPDATE veo.trip_offers SET status = 'expired'
        WHERE driver_id = $1 AND status = 'pending' RETURNING trip_id`, [me.sub]);
      return { o, pending };
    });
    for (const other of pending) {
      await dispatchTrip(ctx, other.trip_id).catch((err) => app.log.warn({ err }, 'Lỗi ghép lại chuyến'));
    }
    if (!o) throw conflict('offer_expired', 'Đơn đã quá hạn, tài xế đang bận hoặc xe không phù hợp');
    if (holdReason) await syncBattery(ctx, o.trip_id);
    if (bagFull) await ctx.reloop('PATCH', `/integration/v1/drivers/${encodeURIComponent(me.sub)}/shift`, { acceptingPins: false }).catch(() => null);
    return currentTrip(me.sub, o.trip_id);
  });
  app.post("/driver/offers/:id/decline", async (req) => {
    const me = await requireVeo(req, "driver");
    const { id } = z7.object({ id: z7.uuid() }).parse(req.params);
    const o = await one(db, `UPDATE veo.trip_offers SET status = 'declined' WHERE id = $1 AND driver_id = $2 AND status = 'pending' RETURNING trip_id`, [id, me.sub]);
    if (!o) throw notFound("Kh\xF4ng t\xECm th\u1EA5y \u0111\u01A1n");
    await dispatchTrip(ctx, o.trip_id);
    return { declined: true };
  });
  app.get("/driver/trips/current", async (req) => {
    const me = await requireVeo(req, "driver");
    const t = await one(db, `SELECT id FROM veo.trips WHERE driver_id = $1 AND status IN ('assigned','arrived','in_progress') ORDER BY updated_at DESC LIMIT 1`, [me.sub]);
    return { trip: t ? await currentTrip(me.sub, t.id) : null };
  });
  const STEP = {
    arrived: { from: ["assigned"], to: "arrived", title: "T\xE0i x\u1EBF \u0111\xE3 \u0111\u1EBFn", body: "T\xE0i x\u1EBF \u0111ang ch\u1EDD \u1EDF \u0111i\u1EC3m \u0111\xF3n" },
    start: { from: ["arrived"], to: "in_progress" },
    complete: { from: ["in_progress"], to: "completed", title: "\u0110\xE3 \u0111\u1EBFn n\u01A1i", body: "C\u1EA3m \u01A1n b\u1EA1n \u0111\xE3 \u0111i c\xF9ng TTAP" }
  };
  app.post('/driver/trips/:id/:step', async (req) => {
    const me = await requireVeo(req, 'driver');
    const { id, step } = z7.object({ id: z7.uuid(), step: z7.enum(['arrived', 'start', 'complete']) }).parse(req.params);
    const s = STEP[step];
    const done = await withTx(db, async (tx) => {
      const t = await one(tx, 'SELECT * FROM veo.trips WHERE id = $1 AND driver_id = $2 FOR UPDATE', [id, me.sub]);
      if (!t) throw notFound('Không tìm thấy chuyến');
      if (!s.from.includes(t.status)) throw conflict('invalid_step', 'Thao tác không hợp lệ với trạng thái chuyến hiện tại');
      if (step === 'start' && t.payment_method === 'transfer' && !t.paid_at) {
        throw conflict('payment_required','Chờ khách thanh toán VietQR hoặc đổi sang tiền mặt trước khi bắt đầu.');
      }
      if (step === 'start' && t.reloop_submission_id) {
        const state = await readTripBattery(ctx, t);
        if (t.battery_sync || !state || (!state.released && !['waiting_driver', 'picked_up', 'rejected', 'deposited', 'completed', 'on_hold', 'not_credited'].includes(state.submission.status)))
          throw conflict('battery_unavailable', 'Chưa xác nhận được trạng thái pin với ReLoop. Hãy thử lại sau.');
        if (state.submission?.status === 'waiting_driver') {
          throw conflict('battery_pending', 'Hãy quét tem túi nhận pin, hoặc từ chối nhận pin, trước khi bắt đầu chuyến');
        }
      }
      await tx.query(`UPDATE veo.trips SET status = $2, updated_at = now() WHERE id = $1`, [id, s.to]);
      if (s.title) await ctx.notifyUser(tx, t.customer_id, s.title, s.body, { tripId: id });
      if (step === 'complete' && t.payment_method === 'cash') await settleCash(tx, t);
      if (step === 'complete' && t.payment_method === 'transfer') {
        if (t.paid_at) await settleTransfer(tx,t);
        else if (!t.legacy_payment) throw conflict('payment_required','Chưa xác nhận thanh toán.');
      }
      return step === 'complete' ? t.promo_code : null;
    });
    if (done) {
      await ctx.reloop('POST', '/integration/v1/vouchers/usage', { codes: [{ code: done, usedAt: new Date().toISOString() }] }).catch(() => null);
    }
    return currentTrip(me.sub, id);
  });
  async function currentTrip(driverId, id) {
    const t = await one(db, "SELECT * FROM veo.trips WHERE id = $1 AND driver_id = $2", [id, driverId]);
    return tripView(t);
  }
  async function tripView(t) {
    const cust = await one(db, 'SELECT name, phone FROM veo.users WHERE id = $1', [t.customer_id]);
    const state = t.reloop_submission_id && !t.battery_sync ? await readTripBattery(ctx, t) : null;
    const battery = state?.submission ?? null;
    const batteryUnavailable = !!t.reloop_submission_id && !state;
    return {
      id: t.id, code: t.code, status: t.status, vehicleType: t.vehicle_type, vehicleName: VEHICLE_NAME[t.vehicle_type               ],
      pickup: t.pickup, dropoff: t.dropoff, distanceKm: t.distance_km, fare: t.fare,
      discount: t.discount_vnd ?? 0, total: t.fare - (t.discount_vnd ?? 0), paymentMethod: t.payment_method, paid: !!t.paid_at,
      customer: { name: cust.name, phoneMasked: cust.phone.replace(/^(\d{3})\d{4}/, '$1****') },
      unreadMessages: (await one (db, `SELECT count(*)::int AS n FROM veo.trip_messages WHERE trip_id = $1 AND sender_id <> $2 AND read_at IS NULL`, [t.id, t.driver_id ?? t.customer_id])) .n,
      hasBattery: !!battery || batteryUnavailable, batteryUnavailable, battery
    };
  }
}

// apps/api/src/veo/index.ts
import { randomUUID } from "node:crypto";
async function veoService(app, { db }) {
  const ctx = makeVeoCtx(app, db);
  await app.register(async (r) => {
    await veoAuthRoutes(r, ctx);
    await veoCustomerRoutes(r, ctx);
    await veoDriverRoutes(r, ctx);
    await veoPaymentRoutes(r, ctx);
    await veoAdminRoutes(r, ctx);
  }, { prefix: "/veo" });
  await app.register(async (r) => {
    r.addHook("preHandler", async (req) => verifyPartner(req, "reloop"));
    r.post("/notifications", async (req, reply) => {
      const b = z8.object({ externalUserId: z8.string(), title: z8.string().max(120), body: z8.string().max(500), data: z8.record(z8.string(), z8.unknown()).default({}) }).parse(req.body);
      const u = await one(db, "SELECT id FROM veo.users WHERE id::text = $1", [b.externalUserId]);
      if (!u) return reply.code(404).send({ code: "user_not_found", message: "Kh\xF4ng c\xF3 ng\u01B0\u1EDDi d\xF9ng" });
      await db.query(`INSERT INTO veo.notifications (user_id, source, title, body, data) VALUES ($1,'reloop',$2,$3,$4)`, [u.id, b.title, b.body, JSON.stringify(b.data)]);
      reply.code(202);
      return { queued: true };
    });
    r.post('/promo-codes', async (req, reply) => {
      const b = z8.object({ requestId: z8.string().min(8), externalUserId: z8.string(), title: z8.string().max(120), voucherId: z8.string(), validTo: z8.iso.date(),
        valueVnd: z8.number().int().positive().max(10_000_000),
        discountPct: z8.number().int().min(1).max(100).nullable(),
        vehicleScope: z8.enum(['all', 'bike', 'car']) }).parse(req.body);
      const u = await one(db, 'SELECT id FROM veo.users WHERE id::text = $1', [b.externalUserId]);
      if (!u) return reply.code(404).send({ code: 'user_not_found', message: 'Không có người dùng' });
      const ex = await one(db, 'SELECT code FROM veo.promo_codes WHERE request_id = $1', [b.requestId]);
      if (ex) return { code: ex.code, duplicate: true };
      // Giá trị, mức trần và loại xe là dữ liệu đã kiểm tra. Tên chỉ dùng để hiển thị.
      const code = `VEO${randomUUID().replace(/-/g, '').slice(0, 7).toUpperCase()}`;
      const amount = b.discountPct === null ? b.valueVnd : null;
      const cap = b.discountPct === null ? null : b.valueVnd;
      await db.query(`INSERT INTO veo.promo_codes (code, user_id, title, discount_vnd, discount_pct, max_vnd, source, request_id, valid_to, vehicle_scope)
        VALUES ($1,$2,$3,$4,$5,$6,'reloop',$7,$8,$9)`,
        [code, u.id, b.title, amount, b.discountPct, cap, b.requestId, b.validTo, b.vehicleScope]);
      reply.code(201);
      return { code };
    });
    r.post("/payouts", async (req, reply) => {
      const b = z8.object({ requestId: z8.string().min(8), code: z8.string(), totalAmount: z8.number().int(), items: z8.array(z8.object({ externalDriverId: z8.string(), amount: z8.number().int() })).min(1) }).parse(req.body);
      const ex = await one(db, "SELECT partner_ref FROM veo.driver_payouts WHERE request_id = $1", [b.requestId]);
      if (ex) return { partnerRef: ex.partner_ref, duplicate: true };
      const ref = `VEO-PO-${randomUUID().slice(0, 8).toUpperCase()}`;
      await withTx(db, async (tx) => {
        await tx.query("INSERT INTO veo.driver_payouts (request_id, partner, total_amount, items, partner_ref) VALUES ($1,$2,$3,$4,$5)", [b.requestId, "reloop", b.totalAmount, JSON.stringify(b.items), ref]);
        for (const it of b.items) {
          const u = await one(tx, "SELECT id FROM veo.users WHERE id::text = $1", [it.externalDriverId]);
          if (!u) continue;
          await walletCredit(tx, u.id, it.amount, `Th\u01B0\u1EDFng ReLoop \xB7 \u0111\u1EE3t ${b.code}`, `payout:${b.requestId}:${u.id}`);
          await ctx.notifyUser(tx, u.id, "\u0110\xE3 nh\u1EADn th\u01B0\u1EDFng ReLoop", `+${it.amount.toLocaleString("vi-VN")}\u0111 v\xE0o v\xED TTAP (\u0111\u1EE3t ${b.code})`, {});
        }
      });
      reply.code(201);
      return { partnerRef: ref };
    });
    r.get("/payouts/:requestId", async (req, reply) => {
      const { requestId } = z8.object({ requestId: z8.string() }).parse(req.params);
      const p = await one(db, "SELECT partner_ref, created_at FROM veo.driver_payouts WHERE request_id = $1", [requestId]);
      if (!p) return reply.code(404).send({ found: false });
      return { found: true, partnerRef: p.partner_ref, at: p.created_at };
    });
  }, { prefix: "/partner/v1" });
}
function startVeoJobs(app, db) {
  const ctx = makeVeoCtx(app, db);
  const t = setInterval(() => {
    expireStaleOffers(ctx).then(() => retryBatterySync(ctx)).catch((e) => app.log.warn({ e }, "H\u1EBFt h\u1EA1n l\u1EDDi m\u1EDDi l\u1ED7i"));
  }, 5e3);
  app.addHook("onClose", async () => clearInterval(t));
}

// apps/api/src/reloop/jobs.ts
import { randomUUID as randomUUID2 } from "node:crypto";

// apps/api/src/reloop/bin.routes.ts
import { timingSafeEqual as timingSafeEqual4 } from "node:crypto";
import { z as z10 } from "zod";

// apps/api/src/reloop/bin-network.ts
var NETWORK_BINS = [
  "BIN-BT03",
  "BIN-DH01",
  "BIN-TD01",
  "BIN-Q101",
  "BIN-PN02",
  "BIN-BT07",
  ...Array.from({ length: 19 }, (_, i) => "BIN-HC" + String(i + 7).padStart(2, "0"))
];

// apps/api/src/reloop/deposit.ts
import { z as z9 } from "zod";

// apps/api/src/reloop/fraud.ts
async function evaluateFraud(tx, submissionId) {
  const cfg = await getConfig(tx);
  const rules = cfg.fraud_rules;
  const s = await one(tx, `SELECT submission_id, customer_id, assigned_driver_id AS driver_id FROM reloop.battery_submission WHERE submission_id = $1`, [submissionId]);
  if (!s) return [];
  const hits = [];
  if (s.driver_id) {
    const wm = rules.weight_mismatch;
    const mism = await many(
      tx,
      `SELECT submission_id, code, estimated_grams, measured_grams, deviation_pct FROM reloop.battery_submission
    WHERE assigned_driver_id = $1 AND deviation_pct > $2 AND closed_at >= now() - make_interval(days => $3) ORDER BY closed_at`,
      [s.driver_id, wm.deviationPct, wm.days]
    );
    if (mism.length >= wm.minCount && mism.some((m) => m.submission_id === submissionId)) {
      hits.push(await raise(
        tx,
        "weight_mismatch",
        "driver",
        s.driver_id,
        Math.min(100, 50 + mism.length * 8),
        { title: "L\u1EC7ch c\xE2n l\u1EB7p l\u1EA1i", count: mism.length, days: wm.days, samples: mism.map((m) => ({ code: m.code, estimated: m.estimated_grams, measured: m.measured_grams, deviationPct: m.deviation_pct })) },
        mism.map((m) => m.submission_id)
      ));
    }
    const rp = rules.repeated_pair;
    const pair = await many(tx, `SELECT submission_id, code FROM reloop.battery_submission
    WHERE customer_id = $1 AND assigned_driver_id = $2 AND closed_at >= now() - make_interval(days => $3)`, [s.customer_id, s.driver_id, rp.days]);
    if (pair.length >= rp.minCount) {
      hits.push(await raise(
        tx,
        "repeated_pair",
        "driver",
        s.driver_id,
        Math.min(100, 40 + pair.length * 3),
        { title: "Kh\xE1ch v\xE0 t\xE0i x\u1EBF l\u1EB7p l\u1EA1i", count: pair.length, days: rp.days, customerId: s.customer_id, codes: pair.map((p) => p.code) },
        pair.map((p) => p.submission_id)
      ));
    }
  }
  const bs = rules.burst_submissions;
  const burst = await many(tx, `SELECT submission_id, code FROM reloop.battery_submission
    WHERE customer_id = $1 AND created_at >= now() - make_interval(hours => $2) AND status NOT IN ('cancelled','draft','held')`, [s.customer_id, bs.hours]);
  if (burst.length >= bs.minCount) {
    hits.push(await raise(
      tx,
      "burst_submissions",
      "customer",
      s.customer_id,
      Math.min(100, 40 + burst.length * 5),
      { title: "Nhi\u1EC1u l\u01B0\u1EE3t g\u1EEDi trong th\u1EDDi gian ng\u1EAFn", count: burst.length, hours: bs.hours, codes: burst.map((b) => b.code) },
      burst.map((b) => b.submission_id)
    ));
  }
  if (hits.length) await tx.query("UPDATE reloop.battery_submission SET flagged = true WHERE submission_id = $1", [submissionId]);
  return hits;
}
async function raise(tx, rule, subjectType, subjectId, score, evidence, submissionIds) {
  const open = await one(
    tx,
    `SELECT alert_id, code FROM reloop.fraud_alert WHERE rule = $1 AND subject_type = $2 AND subject_id = $3 AND status = 'open' FOR UPDATE`,
    [rule, subjectType, subjectId]
  );
  if (open) {
    await tx.query(
      `UPDATE reloop.fraud_alert SET score = greatest(score, $2), evidence = $3, submission_ids = $4 WHERE alert_id = $1`,
      [open.alert_id, score, JSON.stringify(evidence), submissionIds]
    );
    return { code: open.code, rule, score };
  }
  const a = await one(
    tx,
    `INSERT INTO reloop.fraud_alert (code, rule, subject_type, subject_id, score, evidence, submission_ids)
    VALUES ('GL-' || reloop.code_suffix(nextval('reloop.fraud_code_seq')), $1,$2,$3,$4,$5,$6) RETURNING alert_id, code`,
    [rule, subjectType, subjectId, score, JSON.stringify(evidence), submissionIds]
  );
  await audit(tx, "system", "fraud.alert_raised", "fraud_alert", a.alert_id, { code: a.code, rule, score, submissionIds });
  return { code: a.code, rule, score };
}

// apps/api/src/reloop/ledger.ts
async function pointsBalance(q, customerId) {
  const r = await one(q, `
    SELECT
      (SELECT coalesce(sum(delta),0)::int FROM reloop.point_entry WHERE customer_id = $1) AS balance,
      (SELECT coalesce(sum(h.customer_points),0)::int FROM reloop.reward_hold h
         JOIN reloop.battery_submission s USING (submission_id) WHERE s.customer_id = $1 AND h.status = 'held') AS held,
      (SELECT coalesce(sum(delta),0)::int FROM reloop.point_entry
         WHERE customer_id = $1 AND kind IN ('earn','adjust') AND delta > 0 AND created_at >= ${periodStartSql("month")}) AS month_earned`, [customerId]);
  return { balance: r.balance, held: r.held, monthEarned: r.month_earned };
}
async function cappedPoints(q, customerId, rawPoints, cfg) {
  const { monthEarned } = await pointsBalance(q, customerId);
  const room = Math.max(0, cfg.max_points_per_month - monthEarned);
  return { points: Math.min(rawPoints, room), capped: rawPoints > room };
}
async function amountsFor(q, measuredGrams) {
  const rule = await activeRule(q);
  return { points: Math.round(measuredGrams * rule.points_per_gram), reward: Math.round(measuredGrams * rule.reward_per_gram) };
}
async function creditOrHold(tx, input2) {
  const cfg = await getConfig(tx);
  const amt = await amountsFor(tx, input2.measuredGrams);
  const points = amt.points;
  const reward = input2.driverId ? amt.reward : 0;
  const reason = input2.holdReason ?? (cfg.ledger_frozen ? "H\u1EC7 th\u1ED1ng \u0111ang \u0111\u1ED1i so\xE1t sau kh\xF4i ph\u1EE5c, \u0111i\u1EC3m s\u1EBD \u0111\u01B0\u1EE3c c\u1ED9ng sau" : null);
  if (reason) {
    await tx.query(`INSERT INTO reloop.reward_hold (submission_id, customer_points, driver_reward, reason)
      VALUES ($1,$2,$3,$4) ON CONFLICT (submission_id) DO NOTHING`, [input2.submissionId, points, reward, reason]);
    await tx.query(`UPDATE reloop.battery_submission SET status = 'on_hold', updated_at = now() WHERE submission_id = $1`, [input2.submissionId]);
    await audit(tx, "system", "reward.held", "battery_submission", input2.submissionId, { submissionId: input2.submissionId, points, reward, reason });
    return { credited: false, held: true, points, reward, reason };
  }
  const granted = await grant(tx, input2.submissionId, input2.customerId, input2.driverId, points, reward, cfg);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'completed', updated_at = now() WHERE submission_id = $1`, [input2.submissionId]);
  return { credited: true, held: false, points: granted.points, reward, reason: null, capped: granted.capped };
}
async function grant(tx, submissionId, customerId, driverId, points, reward, cfg) {
  const cap = await cappedPoints(tx, customerId, points, cfg);
  const p = await tx.query(
    `INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key, submission_id, note)
    VALUES ($1,$2,'earn',$3,$4,$5) ON CONFLICT (ref_key) DO NOTHING`,
    [customerId, cap.points, `earn:${submissionId}`, submissionId, cap.capped ? `\u0110\xE3 ch\u1EA1m gi\u1EDBi h\u1EA1n ${cfg.max_points_per_month} \u0111i\u1EC3m/th\xE1ng` : null]
  );
  const r = driverId ? await tx.query(`INSERT INTO reloop.reward_entry (driver_id, amount, kind, ref_key, submission_id)
        VALUES ($1,$2,'reward',$3,$4) ON CONFLICT (ref_key) DO NOTHING`, [driverId, reward, `reward:${submissionId}`, submissionId]) : { rowCount: 0 };
  if (p.rowCount) await audit(tx, "system", "points.earned", "battery_submission", submissionId, { submissionId, points: cap.points, capped: cap.capped });
  if (r.rowCount) await audit(tx, "system", "reward.recorded", "battery_submission", submissionId, { submissionId, reward });
  return { points: p.rowCount ? cap.points : 0, reward: r.rowCount ? reward : 0, capped: cap.capped };
}
async function releaseHold(tx, submissionId, adminId, note) {
  const h = await one(tx, `SELECT h.*, s.customer_id, s.assigned_driver_id FROM reloop.reward_hold h
    JOIN reloop.battery_submission s USING (submission_id) WHERE h.submission_id = $1 FOR UPDATE OF h`, [submissionId]);
  if (!h) throw notFound("L\u01B0\u1EE3t g\u1EEDi kh\xF4ng c\xF3 kho\u1EA3n t\u1EA1m gi\u1EEF");
  if (h.status !== "held") throw conflict("hold_resolved", "Kho\u1EA3n t\u1EA1m gi\u1EEF \u0111\xE3 \u0111\u01B0\u1EE3c x\u1EED l\xFD tr\u01B0\u1EDBc \u0111\xF3");
  const cfg = await getConfig(tx);
  const g = await grant(tx, submissionId, h.customer_id, h.assigned_driver_id, h.customer_points, h.driver_reward, cfg);
  await tx.query(`UPDATE reloop.reward_hold SET status = 'released', resolved_at = now(), resolved_by = $2, resolution_note = $3 WHERE hold_id = $1`, [h.hold_id, adminId, note]);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'completed', updated_at = now() WHERE submission_id = $1`, [submissionId]);
  await audit(tx, adminId ? `admin:${adminId}` : "system", "reward.released", "battery_submission", submissionId, { submissionId, points: g.points, reward: g.reward, note }, adminId ?? void 0);
  return { customerId: h.customer_id, driverId: h.assigned_driver_id, points: g.points, reward: g.reward };
}
async function cancelHold(tx, submissionId, adminId, note) {
  const h = await one(tx, `SELECT * FROM reloop.reward_hold WHERE submission_id = $1 FOR UPDATE`, [submissionId]);
  if (!h || h.status !== "held") return false;
  await tx.query(`UPDATE reloop.reward_hold SET status = 'cancelled', resolved_at = now(), resolved_by = $2, resolution_note = $3 WHERE hold_id = $1`, [h.hold_id, adminId, note]);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'not_credited', updated_at = now() WHERE submission_id = $1`, [submissionId]);
  await audit(tx, adminId ? `admin:${adminId}` : "system", "reward.cancelled", "battery_submission", submissionId, { submissionId, note }, adminId ?? void 0);
  return true;
}
async function adjustPoints(tx, customerId, delta, refKey, submissionId, note) {
  if (!delta) return 0;
  const r = await tx.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key, submission_id, note)
    VALUES ($1,$2,'adjust',$3,$4,$5) ON CONFLICT (ref_key) DO NOTHING`, [customerId, delta, refKey, submissionId, note]);
  return r.rowCount ? delta : 0;
}
async function driverEarnings(q, driverId, period) {
  const r = await one(q, `
    SELECT
      (SELECT coalesce(sum(amount),0)::int FROM reloop.reward_entry WHERE driver_id = $1 AND created_at >= ${periodStartSql(period)}) AS total,
      (SELECT coalesce(sum(s.measured_grams),0)::int FROM reloop.reward_entry e JOIN reloop.battery_submission s USING (submission_id)
         WHERE e.driver_id = $1 AND e.kind = 'reward' AND e.created_at >= ${periodStartSql(period)}) AS grams,
      (SELECT count(*)::int FROM reloop.reward_entry WHERE driver_id = $1 AND kind = 'reward' AND created_at >= ${periodStartSql(period)}) AS count,
      (SELECT coalesce(sum(h.driver_reward),0)::int FROM reloop.reward_hold h JOIN reloop.battery_submission s USING (submission_id)
         WHERE s.assigned_driver_id = $1 AND h.status = 'held') AS held,
      (SELECT coalesce(sum(e.amount),0)::int FROM reloop.reward_entry e JOIN reloop.payout_batch p USING (payout_id)
         WHERE e.driver_id = $1 AND p.status = 'confirmed') AS paid,
      (SELECT coalesce(sum(e.amount),0)::int FROM reloop.reward_entry e LEFT JOIN reloop.payout_batch p USING (payout_id)
         WHERE e.driver_id = $1 AND (p.payout_id IS NULL OR p.status <> 'confirmed')) AS unpaid`, [driverId]);
  return r;
}

// apps/api/src/reloop/deposit.ts
var OPEN_NOW = `(b.open_from IS NULL OR (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::time BETWEEN b.open_from AND b.open_to)`;
function binDto(b) {
  const fillPct = Math.min(100, Math.round(b.fill_grams / b.capacity_grams * 100));
  return {
    binId: b.bin_id,
    name: b.name,
    qrCode: b.qr_code,
    lat: b.lat,
    lng: b.lng,
    openHours: b.open_from ? `${String(b.open_from).slice(0, 5)}\u2013${String(b.open_to).slice(0, 5)}` : "24/7",
    capacityGrams: b.capacity_grams,
    fillGrams: b.fill_grams,
    fillPct,
    hidden: b.hidden,
    status: b.status,
    lastCleanedAt: b.last_cleaned_at,
    lastSeenAt: b.last_seen_at ?? null
  };
}
async function carrying(q, driverId) {
  const cfg = await getConfig(q);
  const rows = await many(q, `
    SELECT s.submission_id, s.code, s.status, s.estimated_grams, t.qr_code,
      (SELECT scanned_at FROM reloop.scan_event e WHERE e.submission_id = s.submission_id AND e.result = 'accepted' LIMIT 1) AS picked_up_at,
      (SELECT c.code FROM reloop.bin_command c WHERE c.submission_id = s.submission_id AND c.status IN ('sent','opened') LIMIT 1) AS pending_command
    FROM reloop.battery_submission s JOIN reloop.qr_tag t ON t.submission_id = s.submission_id
    WHERE s.assigned_driver_id = $1 AND s.status IN ('picked_up','deposited') ORDER BY picked_up_at`, [driverId]);
  const bags = rows.map((r) => {
    const due = r.picked_up_at ? new Date(new Date(r.picked_up_at).getTime() + cfg.tag_hold_hours * 36e5) : null;
    return {
      submissionId: r.submission_id,
      code: r.code,
      qrCode: r.qr_code,
      status: r.status,
      estimatedGrams: r.estimated_grams,
      pickedUpAt: r.picked_up_at,
      dueAt: due,
      overdue: !!due && due < /* @__PURE__ */ new Date(),
      hoursLeft: due ? Math.max(0, Math.round((due.getTime() - Date.now()) / 36e4) / 10) : null,
      pendingCommand: r.pending_command
    };
  });
  return { bags, totalGrams: bags.reduce((a, b) => a + b.estimatedGrams, 0), maxGrams: cfg.max_vehicle_grams, holdHours: cfg.tag_hold_hours };
}
async function suggestBins(q, driverId, at, dest) {
  const bins = await many(q, `
    WITH bags AS (
      SELECT s.submission_id, s.estimated_grams,
        (SELECT bt.bin_group FROM reloop.submission_detail d
         JOIN reloop.battery_type bt USING (battery_type_id)
         WHERE d.submission_id=s.submission_id GROUP BY bt.bin_group
         ORDER BY (bt.bin_group='G2') DESC, sum(d.quantity*bt.unit_weight) DESC LIMIT 1) AS needed
      FROM reloop.battery_submission s
      WHERE s.assigned_driver_id=$1 AND s.status='picked_up'
        AND NOT EXISTS (SELECT 1 FROM reloop.bin_command c WHERE c.submission_id=s.submission_id AND c.status IN ('sent','opened','weighed'))
    ), reserved AS (
      SELECT c.bin_id, sum(s.estimated_grams) AS grams FROM reloop.bin_command c
      JOIN reloop.battery_submission s USING (submission_id)
      WHERE c.status IN ('sent','opened') GROUP BY c.bin_id
    )
    SELECT b.*, b.capacity_grams-b.fill_grams-coalesce(r.grams,0) AS free_grams
    FROM reloop.bin b LEFT JOIN reserved r USING(bin_id)
    WHERE b.status='active' AND NOT b.hidden AND b.bin_id <> 'BIN-MON' AND ${OPEN_NOW}
      AND b.capacity_grams-b.fill_grams-coalesce(r.grams,0) >= greatest(1,(SELECT coalesce(sum(estimated_grams),0) FROM bags))
      AND EXISTS (SELECT 1 FROM reloop.bin_compartment bc WHERE bc.bin_id=b.bin_id)
      AND NOT EXISTS (SELECT 1 FROM bags WHERE needed IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM reloop.bin_compartment bc WHERE bc.bin_id=b.bin_id AND bc.bin_group=bags.needed))
  `, [driverId]);
  const direct = dest ? distanceKm(at, dest) : 0;
  return bins.map((b) => ({ b, km: distanceKm(at, b) })).sort((x, y) => x.km - y.km || x.b.bin_id.localeCompare(y.b.bin_id)).slice(0, 5).map(({ b, km }) => ({
    ...binDto(b),
    distanceM: Math.round(km * 1e3),
    distanceKm: Math.round(km * 10) / 10,
    availableGrams: Number(b.free_grams),
    extraKm: Math.round((dest ? Math.max(0, km + distanceKm(b, dest) - direct) : km) * 10) / 10,
    navigation: {
      veo: `veo://navigate?lat=${b.lat}&lng=${b.lng}&name=${encodeURIComponent(b.name)}`,
      web: `https://www.google.com/maps/dir/?api=1&origin=${at.lat},${at.lng}&destination=${b.lat},${b.lng}&travelmode=driving`
    }
  }));
}
var DEMO_BINS = NETWORK_BINS;
var demoEnabled = () => !config.isProduction && config.demoBinLocation;
async function demoBinLocations(db) {
  if (!demoEnabled()) return [];
  return many(db, `SELECT bin_id AS "binId", name, lat, lng FROM reloop.bin b
    WHERE bin_id = ANY($1::text[]) AND status = 'active' AND NOT hidden AND ${OPEN_NOW}
    ORDER BY array_position($1::text[], bin_id)`, [DEMO_BINS]);
}
function checkDemoBin(selected, scanned) {
  if (!selected) return;
  if (!demoEnabled() || !DEMO_BINS.includes(selected)) throw forbidden("Ch\u01B0a th\u1EC3 d\xF9ng v\u1ECB tr\xED th\xF9ng \u0111\xE3 ch\u1ECDn");
  if (selected !== scanned) throw unprocessable("wrong_demo_bin", `B\u1EA1n \u0111\xE3 qu\xE9t ${scanned}. H\xE3y qu\xE9t m\xE3 ${selected} ho\u1EB7c \u0111\u1ED5i th\xF9ng \u0111\xE3 ch\u1ECDn.`);
}
var openSessionSchema = z9.object({ demoBinId: z9.string().min(1).max(30).optional(), binQr: z9.string().trim().min(3).max(60), lat: z9.number().min(-90).max(90), lng: z9.number().min(-180).max(180) });
async function openSession(db, driverId, input2) {
  const cfg = await getConfig(db);
  const b = await one(db, `SELECT b.*, ${OPEN_NOW} AS open_now FROM reloop.bin b WHERE upper(b.qr_code) = upper($1) ORDER BY (b.qr_code = $1) DESC LIMIT 1`, [input2.binQr]);
  if (!b || b.status !== "active") throw notFound("M\xE3 th\xF9ng kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c th\xF9ng \u0111\xE3 g\u1EE1");
  checkDemoBin(input2.demoBinId, b.bin_id);
  if (!b.open_now) throw unprocessable("bin_closed", `Th\xF9ng ${b.name} \u0111ang ngo\xE0i gi\u1EDD m\u1EDF c\u1EEDa`);
  if (b.hidden) throw unprocessable("bin_full", `Th\xF9ng ${b.name} \u0111\xE3 \u0111\u1EA7y, h\xE3y ch\u1ECDn th\xF9ng kh\xE1c`);
  const distanceM = Math.round(distanceKm(input2, b) * 1e3);
  if (distanceM > cfg.bin_scan_radius_m) {
    await audit(db, `driver:${driverId}`, "deposit.too_far", "bin", b.bin_id, { distanceM });
    throw unprocessable("too_far", `Anh/ch\u1ECB \u0111ang c\xE1ch th\xF9ng ${distanceM} m. H\xE3y \u0111\u1EBFn g\u1EA7n th\xF9ng (d\u01B0\u1EDBi ${cfg.bin_scan_radius_m} m) r\u1ED3i qu\xE9t l\u1EA1i.`, { distanceM, maxM: cfg.bin_scan_radius_m });
  }
  return withTx(db, async (tx) => {
    await tx.query("SELECT driver_id FROM reloop.driver WHERE driver_id = $1 FOR UPDATE", [driverId]);
    await tx.query(`UPDATE reloop.deposit_session SET status = 'closed', closed_at = now() WHERE driver_id = $1 AND status = 'open'`, [driverId]);
    await tx.query(`UPDATE reloop.bin_command c SET status = 'abandoned' FROM reloop.deposit_session s
      WHERE s.session_id = c.session_id AND s.driver_id = $1 AND s.status <> 'open'
      AND c.status = 'sent' AND c.delivered_at IS NULL`, [driverId]);
    const s = await one(tx, `INSERT INTO reloop.deposit_session (driver_id, bin_id, distance_m, lat, lng) VALUES ($1,$2,$3,$4,$5)
      RETURNING session_id, opened_at`, [driverId, b.bin_id, distanceM, input2.lat, input2.lng]);
    await audit(tx, `driver:${driverId}`, "deposit.session_opened", "bin", b.bin_id, { sessionId: s.session_id, distanceM, demo: !!input2.demoBinId });
    const slots = await many(tx, "SELECT slot, bin_group FROM reloop.bin_compartment WHERE bin_id = $1 ORDER BY slot", [b.bin_id]);
    return { sessionId: s.session_id, openedAt: s.opened_at, distanceM, bin: binDto(b), compartments: slots.map((x) => ({ slot: x.slot, group: x.bin_group })) };
  });
}
var bagSchema = z9.object({ qrCode: z9.string().min(3).max(40), clientRequestId: z9.string().min(8).max(80) });
async function priorCommand(tx, requestId) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["reloop.bin:" + requestId]);
  return one(tx, `SELECT c.code, c.submission_id, c.session_id, c.bin_id, s.driver_id, s.customer_id,
      t.qr_code AS tag_qr
    FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id)
    LEFT JOIN reloop.qr_tag t ON t.qr_tag_id = c.qr_tag_id
    WHERE c.client_request_id = $1`, [requestId]);
}
function differentRequest() {
  return conflict("request_mismatch", "M\xE3 y\xEAu c\u1EA7u \u0111\xE3 d\xF9ng cho m\u1ED9t l\u01B0\u1EE3t kh\xE1c. H\xE3y ki\u1EC3m tra l\u01B0\u1EE3t \u0111ang ch\u1EDD tr\u01B0\u1EDBc khi qu\xE9t l\u1EA1i.");
}
async function reserveSpace(tx, binId, grams, scannedQr) {
  const bin = await one(tx, `SELECT b.*, ${OPEN_NOW} AS open_now FROM reloop.bin b WHERE bin_id = $1 FOR UPDATE`, [binId]);
  if (!bin || bin.status !== "active" || scannedQr && bin.qr_code !== scannedQr) {
    throw notFound("Th\xF9ng \u0111\xE3 g\u1EE1 ho\u1EB7c m\xE3 \u0111\xE3 thay \u0111\u1ED5i. H\xE3y qu\xE9t l\u1EA1i m\xE3 th\xF9ng.");
  }
  if (!bin.open_now) throw unprocessable("bin_closed", `Th\xF9ng ${bin.name} \u0111ang ngo\xE0i gi\u1EDD m\u1EDF c\u1EEDa`);
  const waiting = await one(tx, `SELECT coalesce(sum(s.estimated_grams), 0) AS grams
    FROM reloop.bin_command c JOIN reloop.battery_submission s USING (submission_id)
    WHERE c.bin_id = $1 AND c.status IN ('sent','opened')`, [binId]);
  if (bin.hidden || bin.fill_grams + waiting.grams + grams > bin.capacity_grams) {
    throw unprocessable("bin_full", "Th\xF9ng kh\xF4ng \u0111\u1EE7 ch\u1ED7 sau khi t\xEDnh c\xE1c l\u01B0\u1EE3t \u0111ang ch\u1EDD c\xE2n. H\xE3y ch\u1ECDn th\xF9ng kh\xE1c.");
  }
}
async function requestOpen(db, driverId, sessionId, input2) {
  const code = await withTx(db, async (tx) => {
    const existing = await priorCommand(tx, input2.clientRequestId);
    if (existing) {
      if (existing.driver_id !== driverId || existing.session_id !== sessionId || existing.tag_qr !== input2.qrCode) throw differentRequest();
      return existing.code;
    }
    const s = await one(tx, `SELECT * FROM reloop.deposit_session WHERE session_id = $1 FOR UPDATE`, [sessionId]);
    if (!s || s.driver_id !== driverId) throw notFound("Kh\xF4ng t\xECm th\u1EA5y phi\xEAn th\u1EA3");
    if (s.status !== "open") throw conflict("session_closed", "Phi\xEAn th\u1EA3 \u0111\xE3 \u0111\xF3ng, h\xE3y qu\xE9t l\u1EA1i m\xE3 th\xF9ng");
    await tx.query("SELECT bin_id FROM reloop.bin WHERE bin_id = $1 FOR UPDATE", [s.bin_id]);
    const tag = await one(tx, "SELECT * FROM reloop.qr_tag WHERE qr_code = $1 FOR UPDATE", [input2.qrCode]);
    if (!tag || tag.driver_id !== driverId) throw unprocessable("bag_not_yours", `${input2.qrCode} kh\xF4ng ph\u1EA3i t\xFAi anh/ch\u1ECB \u0111ang ch\u1EDF`);
    if (tag.status !== "assigned" || !tag.submission_id) throw unprocessable("bag_not_carrying", `${input2.qrCode} kh\xF4ng c\xF3 trong danh s\xE1ch t\xFAi \u0111ang ch\u1EDF ho\u1EB7c \u0111\xE3 th\u1EA3 r\u1ED3i`);
    const sub = await one(tx, "SELECT * FROM reloop.battery_submission WHERE submission_id = $1 FOR UPDATE", [tag.submission_id]);
    if (sub.assigned_driver_id !== driverId || !["picked_up", "deposited"].includes(sub.status)) throw unprocessable("bag_not_carrying", "L\u01B0\u1EE3t g\u1EEDi c\u1EE7a t\xFAi n\xE0y kh\xF4ng \u1EDF tr\u1EA1ng th\xE1i \u0111ang ch\u1EDF");
    const active = await one(tx, `SELECT code, bin_id FROM reloop.bin_command WHERE submission_id = $1 AND status IN ('sent','opened','weighed')`, [sub.submission_id]);
    if (active) throw conflict("command_pending", `T\xFAi \u0111\xE3 c\xF3 l\u1EC7nh ${active.code} t\u1EA1i th\xF9ng ${active.bin_id}. Kh\xF4ng g\u1EEDi l\u1EC7nh m\u1EDF l\u1EA7n hai.`, { code: active.code });
    const groups = await many(tx, `SELECT b.bin_group, sum(d.quantity * b.unit_weight)::int AS g FROM reloop.submission_detail d
      JOIN reloop.battery_type b USING (battery_type_id) WHERE d.submission_id = $1 GROUP BY b.bin_group ORDER BY g DESC`, [sub.submission_id]);
    const group = groups.some((g) => g.bin_group === "G2") ? "G2" : groups[0]?.bin_group;
    const slot = await one(tx, "SELECT slot FROM reloop.bin_compartment WHERE bin_id = $1 AND bin_group = $2 ORDER BY slot LIMIT 1", [s.bin_id, group]);
    if (!slot) throw unprocessable("no_compartment", "Th\xF9ng n\xE0y kh\xF4ng c\xF3 ng\u0103n ph\xF9 h\u1EE3p lo\u1EA1i pin c\u1EE7a t\xFAi. H\xE3y ch\u1ECDn th\xF9ng kh\xE1c.");
    await reserveSpace(tx, s.bin_id, sub.estimated_grams);
    const c = await one(
      tx,
      `INSERT INTO reloop.bin_command (code, client_request_id, session_id, bin_id, slot, submission_id, qr_tag_id)
      VALUES ('CMD-' || reloop.code_suffix(nextval('reloop.command_code_seq')), $1,$2,$3,$4,$5,$6) RETURNING code`,
      [input2.clientRequestId, sessionId, s.bin_id, slot.slot, sub.submission_id, tag.qr_tag_id]
    );
    await audit(tx, `driver:${driverId}`, "deposit.open_requested", "battery_submission", sub.submission_id, { submissionId: sub.submission_id, binId: s.bin_id, slot: slot.slot, command: c.code });
    return c.code;
  });
  return commandStatus(db, driverId, code);
}
var COMMAND_LABEL = {
  sent: "\u0110\xE3 g\u1EEDi l\u1EC7nh, ch\u1EDD th\xF9ng m\u1EDF ng\u0103n",
  opened: "Ng\u0103n \u0111\xE3 m\u1EDF, ch\u1EDD s\u1ED1 c\xE2n",
  failed: "Th\xF9ng b\xE1o kh\xF4ng m\u1EDF \u0111\u01B0\u1EE3c ng\u0103n",
  weighed: "\u0110\xE3 c\xE2n xong",
  abandoned: "\u0110\xE3 h\u1EE7y l\u1EC7nh"
};
async function commandStatus(q, driverId, code) {
  const cfg = await getConfig(q);
  const c = await one(q, `SELECT c.*, s.driver_id, t.qr_code, sub.code AS submission_code, sub.estimated_grams, sub.measured_grams,
      sub.reconcile_result, sub.deviation_pct, sub.status AS submission_status, b.name AS bin_name
    FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id) LEFT JOIN reloop.qr_tag t ON t.qr_tag_id = c.qr_tag_id
    JOIN reloop.battery_submission sub ON sub.submission_id = c.submission_id JOIN reloop.bin b ON b.bin_id = c.bin_id WHERE c.code = $1`, [code]);
  if (!c || c.driver_id !== driverId) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u1EC7nh");
  const ageSec = Math.round((Date.now() - new Date(c.sent_at).getTime()) / 1e3);
  const unconfirmed = c.status === "sent" && ageSec >= cfg.bin_ack_timeout_s;
  const h = c.status === "weighed" ? await one(q, "SELECT customer_points, driver_reward, status, reason FROM reloop.reward_hold WHERE submission_id = $1", [c.submission_id]) : null;
  const reward = c.status === "weighed" ? await one(q, `SELECT amount FROM reloop.reward_entry WHERE ref_key = $1`, [`reward:${c.submission_id}`]) : null;
  return {
    code: c.code,
    status: c.status,
    label: unconfirmed ? "Ch\u01B0a x\xE1c nh\u1EADn: th\xF9ng ch\u01B0a ph\u1EA3n h\u1ED3i l\u1EC7nh m\u1EDF ng\u0103n" : COMMAND_LABEL[c.status],
    unconfirmed,
    ageSec,
    canCancel: c.status === "sent" && !c.delivered_at,
    slot: c.slot,
    binId: c.bin_id,
    binName: c.bin_name,
    qrCode: c.qr_code,
    submissionId: c.submission_id,
    submissionCode: c.submission_code,
    result: c.status === "weighed" ? {
      estimatedGrams: c.estimated_grams,
      measuredGrams: c.measured_grams,
      reconcile: c.reconcile_result,
      reconcileLabel: RECONCILE_LABEL[c.reconcile_result],
      deviationPct: c.deviation_pct,
      rewardVnd: reward?.amount ?? 0,
      heldRewardVnd: h?.status === "held" ? h.driver_reward : 0,
      holdMessage: h?.status !== "held" ? null : c.reconcile_result !== "match" && h.reason?.startsWith("K\u1EBFt qu\u1EA3 c\xE2n") ? "ReLoop \u0111ang ki\u1EC3m tra ch\xEAnh l\u1EC7ch gi\u1EEFa kh\u1ED1i l\u01B0\u1EE3ng \u0111\xE3 khai v\xE0 s\u1ED1 c\xE2n." : "L\u01B0\u1EE3t g\u1EEDi \u0111ang ch\u1EDD ReLoop xem x\xE9t. Th\u01B0\u1EDFng s\u1EBD \u0111\u01B0\u1EE3c c\u1EADp nh\u1EADt sau khi x\xE1c minh.",
      submissionStatus: c.submission_status
    } : null
  };
}
async function closeSession(db, driverId, sessionId) {
  return withTx(db, async (tx) => {
    const s = await one(tx, "SELECT * FROM reloop.deposit_session WHERE session_id = $1 FOR UPDATE", [sessionId]);
    if (!s || s.driver_id !== driverId) throw notFound("Kh\xF4ng t\xECm th\u1EA5y phi\xEAn th\u1EA3");
    const dropped = await many(tx, `UPDATE reloop.bin_command SET status = 'abandoned' WHERE session_id = $1 AND status = 'sent' AND delivered_at IS NULL RETURNING code, submission_id`, [sessionId]);
    const commands = await many(tx, `SELECT c.code, c.status, coalesce(e.amount, 0) AS reward
      FROM reloop.bin_command c LEFT JOIN reloop.reward_entry e ON e.ref_key = 'reward:' || c.submission_id::text
      WHERE c.session_id = $1 AND c.status IN ('sent','opened','weighed')`, [sessionId]);
    const pending = commands.filter((c) => c.status !== "weighed");
    const weighed = commands.filter((c) => c.status === "weighed");
    await tx.query(`UPDATE reloop.deposit_session SET status = $2, closed_at = now() WHERE session_id = $1`, [sessionId, pending.length ? "abandoned" : "closed"]);
    await audit(tx, `driver:${driverId}`, "deposit.session_closed", "bin", s.bin_id, { sessionId, abandonedCommands: dropped.map((d) => d.code), pending: pending.map((p) => p.code) });
    return {
      closed: true,
      weighedCount: weighed.length,
      rewardVnd: weighed.reduce((sum, row) => sum + row.reward, 0),
      abandonedCommands: dropped.map((d) => d.code),
      waitingWeight: pending.map((p) => p.code)
    };
  });
}
async function pullCommands(db, binId, simulator = false) {
  if (simulator && config.isProduction) throw forbidden("Ch\u1EBF \u0111\u1ED9 m\xF4 ph\u1ECFng ch\u1EC9 d\xF9ng trong b\u1EA3n ch\u1EA1y th\u1EED.");
  await db.query("UPDATE reloop.bin SET last_seen_at = now() WHERE bin_id = $1", [binId]);
  const rows = await many(db, `UPDATE reloop.bin_command c SET delivered_at = coalesce(c.delivered_at, now()),
      sim_claimed_at = CASE WHEN $2::boolean THEN now() ELSE NULL END
    FROM reloop.battery_submission s
    WHERE s.submission_id = c.submission_id AND c.bin_id = $1 AND (
      (c.status = 'sent' AND c.delivered_at IS NULL)
      OR ($2 AND c.status IN ('sent','opened') AND c.sim_claimed_at < now() - interval '10 seconds')
    )
    RETURNING c.code, c.slot, c.status, coalesce((SELECT t.qr_code FROM reloop.qr_tag t WHERE t.qr_tag_id = c.qr_tag_id), s.code) AS qr_code, c.sent_at, s.estimated_grams`, [binId, simulator]);
  const dev = !config.isProduction;
  return rows.map((r) => ({ code: r.code, slot: r.slot, qrCode: r.qr_code, sentAt: r.sent_at, ...dev ? { devEstimatedGrams: r.estimated_grams } : {}, ...simulator ? { resumeStatus: r.status } : {} }));
}
async function ackCommand(db, binId, code, opened, error) {
  return withTx(db, async (tx) => {
    const c = await one(tx, "SELECT * FROM reloop.bin_command WHERE code = $1 FOR UPDATE", [code]);
    if (!c || c.bin_id !== binId) throw notFound("Kh\xF4ng c\xF3 l\u1EC7nh n\xE0y cho th\xF9ng");
    if (c.status !== "sent") return { code, status: c.status, duplicate: true };
    await tx.query(`UPDATE reloop.bin_command SET status = $2, acked_at = now(), delivered_at = coalesce(delivered_at, now()) WHERE command_id = $1`, [c.command_id, opened ? "opened" : "failed"]);
    if (opened) await tx.query(`UPDATE reloop.battery_submission SET status = 'deposited', updated_at = now() WHERE submission_id = $1 AND status IN ('picked_up','dropping')`, [c.submission_id]);
    else if (!c.qr_tag_id) {
      await tx.query(`UPDATE reloop.battery_submission SET status = 'draft', self_drop = false, version = version + 1, updated_at = now()
        WHERE submission_id = $1 AND status = 'dropping'`, [c.submission_id]);
      await tx.query("UPDATE reloop.deposit_session SET status = 'closed', closed_at = now() WHERE session_id = $1", [c.session_id]);
    }
    await audit(tx, `bin:${binId}`, opened ? "bin.compartment_opened" : "bin.open_failed", "battery_submission", c.submission_id, { submissionId: c.submission_id, command: code, slot: c.slot, error });
    return { code, status: opened ? "opened" : "failed", duplicate: false };
  });
}
var weightSchema = z9.object({
  messageId: z9.string().min(6).max(80),
  commandCode: z9.string().min(3).max(20),
  qrCode: z9.string().min(3).max(40),
  grams: z9.number().int().min(0).max(1e5),
  measuredAt: z9.iso.datetime()
});
async function applyWeight(db, binId, m) {
  const prev = await one(db, "SELECT result, reason, bin_id FROM reloop.weigh_message WHERE message_id = $1", [m.messageId]);
  if (prev) return { result: "duplicate", reason: prev.reason ?? void 0 };
  try {
    return await withTx(db, async (tx) => {
      const bin = await one(tx, "SELECT * FROM reloop.bin WHERE bin_id = $1 FOR UPDATE", [binId]);
      if (!bin) throw notFound("Kh\xF4ng c\xF3 th\xF9ng");
      const again = await one(tx, "SELECT result FROM reloop.weigh_message WHERE message_id = $1", [m.messageId]);
      if (again) return { result: "duplicate" };
      const reject = async (reason) => {
        await tx.query(`INSERT INTO reloop.weigh_message (message_id, bin_id, command_code, qr_code, grams, measured_at, result, reason)
          VALUES ($1,$2,$3,$4,$5,$6,'rejected',$7)`, [m.messageId, binId, m.commandCode, m.qrCode, m.grams, m.measuredAt, reason]);
        await audit(tx, `bin:${binId}`, "bin.weight_rejected", "bin", binId, { messageId: m.messageId, command: m.commandCode, reason });
        return { result: "rejected", reason };
      };
      if (new Date(m.measuredAt) <= new Date(bin.last_cleaned_at)) return reject("stale_after_clean");
      const c = await one(tx, "SELECT * FROM reloop.bin_command WHERE code = $1 FOR UPDATE", [m.commandCode]);
      if (!c) return reject("unknown_command");
      if (c.bin_id !== binId) return reject("wrong_bin");
      if (c.status === "weighed") return reject("already_weighed");
      if (c.status === "abandoned" || c.status === "failed") return reject("command_closed");
      const sub = await one(tx, `SELECT s.*, c.external_customer_id, d.external_driver_id, cv.snapshot AS rules_at_booking FROM reloop.battery_submission s
        LEFT JOIN reloop.config_version cv ON cv.version = s.config_version
        JOIN reloop.customer c USING (customer_id) LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [c.submission_id]);
      const tag = c.qr_tag_id ? await one(tx, "SELECT * FROM reloop.qr_tag WHERE qr_tag_id = $1 FOR UPDATE", [c.qr_tag_id]) : null;
      const selfDrop = !tag;
      if ((tag?.qr_code ?? sub.code) !== m.qrCode) return reject("wrong_tag");
      if (new Date(m.measuredAt).getTime() < new Date(c.sent_at).getTime() - 6e4) return reject("before_command");
      const cfg = await getConfig(tx);
      const dev = sub.estimated_grams > 0 ? Math.abs(m.grams - sub.estimated_grams) / sub.estimated_grams * 100 : 100;
      const deviation = Math.round(dev * 100) / 100;
      const matchPct = sub.rules_at_booking?.weigh_match_pct ?? cfg.weigh_match_pct;
      const reviewPct = sub.rules_at_booking?.weigh_review_pct ?? cfg.weigh_review_pct;
      const reconcile = deviation <= matchPct ? 'match' : deviation <= reviewPct ? 'review' : 'mismatch';
      await tx.query(`UPDATE reloop.bin_command SET status = 'weighed', weighed_at = now(), acked_at = coalesce(acked_at, now()) WHERE command_id = $1`, [c.command_id]);
      await tx.query(
        `UPDATE reloop.battery_submission SET measured_grams = $2, reconcile_result = $3, deviation_pct = $4, bin_id = $5,
        deposited_at = coalesce(deposited_at, now()), closed_at = now(), updated_at = now() WHERE submission_id = $1`,
        [sub.submission_id, m.grams, reconcile, deviation, binId]
      );
      if (tag) await tx.query(`UPDATE reloop.qr_tag SET status = 'used' WHERE qr_tag_id = $1`, [tag.qr_tag_id]);
      const fillBefore = bin.fill_grams;
      const fillAfter = fillBefore + m.grams;
      await tx.query(`UPDATE reloop.bin SET fill_grams = $2, hidden = ($2 >= capacity_grams), last_seen_at = now(), updated_at = now() WHERE bin_id = $1`, [binId, fillAfter]);
      const near = cfg.bin_near_full_pct / 100 * bin.capacity_grams;
      if (fillBefore < near && fillAfter >= near) await audit(tx, "system", "bin.near_full", "bin", binId, { fillPct: Math.round(fillAfter / bin.capacity_grams * 100) });
      if (fillAfter >= bin.capacity_grams && fillBefore < bin.capacity_grams) await audit(tx, "system", "bin.full_hidden", "bin", binId, {});
      await autoOrderIfNearFull(tx, binId, fillAfter, bin.capacity_grams);
      const items2 = await many(tx, `SELECT b.type_name, d.quantity FROM reloop.submission_detail d JOIN reloop.battery_type b USING (battery_type_id) WHERE d.submission_id = $1`, [sub.submission_id]);
      const pick = await one(tx, `SELECT scanned_at, offline FROM reloop.scan_event WHERE submission_id = $1 AND result = 'accepted' LIMIT 1`, [sub.submission_id]);
      const doc = await one(
        tx,
        `INSERT INTO reloop.handover_doc (code, submission_id, payload)
        VALUES ('CT-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'MMDD') || '-' || reloop.code_suffix(nextval('reloop.doc_code_seq')), $1, $2) RETURNING code`,
        [sub.submission_id, JSON.stringify({
          submissionCode: sub.code,
          items: items2.map((i) => ({ type: i.type_name, quantity: i.quantity })),
          estimatedGrams: sub.estimated_grams,
          ...selfDrop ? { selfDrop: true, customerToBin: { at: (/* @__PURE__ */ new Date()).toISOString(), binId, binName: bin.name, slot: c.slot, command: c.code } } : {
            customerToDriver: { at: pick?.scanned_at, qrCode: tag.qr_code, offlineScan: !!pick?.offline },
            driverToBin: { at: (/* @__PURE__ */ new Date()).toISOString(), binId, binName: bin.name, slot: c.slot, command: c.code }
          },
          measuredGrams: m.grams,
          reconcile,
          deviationPct: deviation
        })]
      );
      const hits = await evaluateFraud(tx, sub.submission_id);
      const holdReason = reconcile !== "match" ? `K\u1EBFt qu\u1EA3 c\xE2n ${RECONCILE_LABEL[reconcile].toLowerCase()} (l\u1EC7ch ${deviation}%)` : hits.length ? `B\u1ECB g\u1EAFn c\u1EDD: ${hits.map((h) => h.code).join(", ")}` : null;
      const credit = await creditOrHold(tx, { submissionId: sub.submission_id, customerId: sub.customer_id, driverId: sub.assigned_driver_id, measuredGrams: m.grams, holdReason });
      await tx.query(
        `INSERT INTO reloop.weigh_message (message_id, bin_id, command_code, qr_code, grams, measured_at, result) VALUES ($1,$2,$3,$4,$5,$6,'applied')`,
        [m.messageId, binId, m.commandCode, m.qrCode, m.grams, m.measuredAt]
      );
      await audit(
        tx,
        `bin:${binId}`,
        "submission.weighed",
        "battery_submission",
        sub.submission_id,
        { submissionId: sub.submission_id, grams: m.grams, reconcile, deviationPct: deviation, command: c.code, doc: doc.code }
      );
      return {
        result: "applied",
        submissionId: sub.submission_id,
        notify: { customerExt: sub.external_customer_id, driverExt: sub.external_driver_id ?? null, code: sub.code, measured: m.grams, reconcile, credited: credit.credited, points: credit.points, reward: credit.reward }
      };
    });
  } catch (err) {
    if (err?.code === "23505") return { result: "duplicate" };
    throw err;
  }
}
async function notifyWeight(notify, r) {
  const n = r.notify;
  if (!n) return;
  if (n.credited) {
    await notify(n.customerExt, `+${n.points} \u0111i\u1EC3m Eco`, `L\u01B0\u1EE3t ${n.code}: th\xF9ng c\xE2n ${n.measured} g, kh\u1EDBp khai b\xE1o. \u0110i\u1EC3m \u0111\xE3 v\xE0o v\xED ReLoop.`, { submissionId: r.submissionId });
    if (n.driverExt) await notify(n.driverExt, `+${n.reward.toLocaleString("vi-VN")}\u0111 th\u01B0\u1EDFng ReLoop`, `L\u01B0\u1EE3t ${n.code} \u0111\xE3 c\xE2n ${n.measured} g. Th\u01B0\u1EDFng \u0111\u01B0\u1EE3c chi v\xE0o v\xED TTAP theo \u0111\u1EE3t h\u1EB1ng tu\u1EA7n.`, { submissionId: r.submissionId });
  } else {
    await notify(n.customerExt, "L\u01B0\u1EE3t g\u1EEDi \u0111ang \u0111\u01B0\u1EE3c xem x\xE9t", `L\u01B0\u1EE3t ${n.code}: th\xF9ng c\xE2n ${n.measured} g. \u0110i\u1EC3m \u0111\u01B0\u1EE3c gi\u1EEF l\u1EA1i t\u1EDBi khi ReLoop x\xE1c minh xong.`, { submissionId: r.submissionId });
    if (n.driverExt) await notify(n.driverExt, "K\u1EBFt qu\u1EA3 c\xE2n ch\u1EDD xem x\xE9t", `L\u01B0\u1EE3t ${n.code} c\xE2n ${n.measured} g. Th\u01B0\u1EDFng t\u1EA1m gi\u1EEF t\u1EDBi khi x\xE1c minh.`, { submissionId: r.submissionId });
  }
}
async function remindOverdue(db, notify) {
  const cfg = await getConfig(db);
  const rows = await many(db, `UPDATE reloop.battery_submission s SET overdue_notified_at = now()
    FROM reloop.driver d WHERE d.driver_id = s.assigned_driver_id AND s.status = 'picked_up' AND s.overdue_notified_at IS NULL
      AND (SELECT scanned_at FROM reloop.scan_event e WHERE e.submission_id = s.submission_id AND e.result = 'accepted' LIMIT 1) < now() - make_interval(hours => $1)
    RETURNING s.submission_id, s.code, d.external_driver_id`, [cfg.tag_hold_hours]);
  for (const r of rows) {
    await notify(r.external_driver_id, "T\xFAi pin qu\xE1 h\u1EA1n gi\u1EEF", `L\u01B0\u1EE3t ${r.code} \u0111\xE3 gi\u1EEF qu\xE1 ${cfg.tag_hold_hours} gi\u1EDD. H\xE3y th\u1EA3 v\xE0o th\xF9ng ReLoop g\u1EA7n nh\u1EA5t.`, { submissionId: r.submission_id });
    await audit(db, "system", "submission.overdue_reminded", "battery_submission", r.submission_id, { submissionId: r.submission_id });
  }
  return rows.length;
}
var selfDropSchema = openSessionSchema.extend({ clientRequestId: z9.string().min(8).max(80) });
async function selfDropOpen(db, customerId, submissionId, input2) {
  const cfg = await getConfig(db);
  const b = await one(db, `SELECT b.*, ${OPEN_NOW} AS open_now FROM reloop.bin b WHERE upper(b.qr_code) = upper($1) ORDER BY (b.qr_code = $1) DESC LIMIT 1`, [input2.binQr.trim()]);
  if (!b || b.status !== "active") throw notFound("M\xE3 th\xF9ng kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c th\xF9ng \u0111\xE3 g\u1EE1");
  checkDemoBin(input2.demoBinId, b.bin_id);
  const distanceM = Math.round(distanceKm(input2, b) * 1e3);
  if (distanceM > cfg.bin_scan_radius_m) {
    await audit(db, `customer:${customerId}`, "self_drop.too_far", "bin", b.bin_id, { distanceM });
    throw unprocessable("too_far", `B\u1EA1n \u0111ang c\xE1ch th\xF9ng ${distanceM} m. H\xE3y \u0111\u1EBFn s\xE1t th\xF9ng (d\u01B0\u1EDBi ${cfg.bin_scan_radius_m} m) r\u1ED3i qu\xE9t l\u1EA1i.`, { distanceM, maxM: cfg.bin_scan_radius_m });
  }
  const code = await withTx(db, async (tx) => {
    const existing = await priorCommand(tx, input2.clientRequestId);
    if (existing) {
      if (existing.customer_id !== customerId || existing.submission_id !== submissionId || existing.bin_id !== b.bin_id) throw differentRequest();
      return existing.code;
    }
    const sub = await one(tx, "SELECT * FROM reloop.battery_submission WHERE submission_id = $1 AND customer_id = $2 FOR UPDATE", [submissionId, customerId]);
    if (!sub) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
    if (!["draft", "held"].includes(sub.status)) throw conflict("submission_locked", "L\u01B0\u1EE3t g\u1EEDi n\xE0y kh\xF4ng c\xF2n \u1EDF tr\u1EA1ng th\xE1i ch\u1EDD g\u1EEDi");
    await reserveSpace(tx, b.bin_id, sub.estimated_grams, b.qr_code);
    const groups = await many(tx, `SELECT b.bin_group, sum(d.quantity * b.unit_weight)::int AS g FROM reloop.submission_detail d
      JOIN reloop.battery_type b USING (battery_type_id) WHERE d.submission_id = $1 GROUP BY b.bin_group ORDER BY g DESC`, [submissionId]);
    const group = groups.some((g) => g.bin_group === "G2") ? "G2" : groups[0]?.bin_group;
    const slot = await one(tx, "SELECT slot FROM reloop.bin_compartment WHERE bin_id = $1 AND bin_group = $2 ORDER BY slot LIMIT 1", [b.bin_id, group]);
    if (!slot) throw unprocessable("no_compartment", "Th\xF9ng n\xE0y kh\xF4ng c\xF3 ng\u0103n ph\xF9 h\u1EE3p lo\u1EA1i pin c\u1EE7a b\u1EA1n. H\xE3y ch\u1ECDn th\xF9ng kh\xE1c.");
    await tx.query(`UPDATE reloop.deposit_session SET status = 'closed', closed_at = now() WHERE customer_id = $1 AND status = 'open'`, [customerId]);
    const s = await one(
      tx,
      `INSERT INTO reloop.deposit_session (customer_id, bin_id, distance_m, lat, lng) VALUES ($1,$2,$3,$4,$5) RETURNING session_id`,
      [customerId, b.bin_id, distanceM, input2.lat, input2.lng]
    );
    const c = await one(
      tx,
      `INSERT INTO reloop.bin_command (code, client_request_id, session_id, bin_id, slot, submission_id, qr_tag_id)
      VALUES ('CMD-' || reloop.code_suffix(nextval('reloop.command_code_seq')), $1,$2,$3,$4,$5,NULL) RETURNING code`,
      [input2.clientRequestId, s.session_id, b.bin_id, slot.slot, submissionId]
    );
    await tx.query(`UPDATE reloop.battery_submission SET status = 'dropping', self_drop = true, assigned_driver_id = NULL, version = version + 1, updated_at = now()
      WHERE submission_id = $1`, [submissionId]);
    await audit(tx, `customer:${customerId}`, "self_drop.open_requested", "battery_submission", submissionId, { submissionId, binId: b.bin_id, slot: slot.slot, command: c.code, distanceM, demo: !!input2.demoBinId });
    return c.code;
  });
  return selfDropStatus(db, customerId, code);
}
async function selfDropStatus(q, customerId, code) {
  const cfg = await getConfig(q);
  const c = await one(q, `SELECT c.*, s.customer_id, sub.code AS submission_code, sub.estimated_grams, sub.measured_grams, sub.reconcile_result, sub.deviation_pct,
      sub.status AS submission_status, b.name AS bin_name, h.status AS hold_status, h.customer_points AS hold_points, h.reason AS hold_reason,
      (SELECT coalesce(sum(p.delta),0)::int FROM reloop.point_entry p WHERE p.submission_id = c.submission_id AND p.kind = 'earn') AS points
    FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id) JOIN reloop.battery_submission sub ON sub.submission_id = c.submission_id
    JOIN reloop.bin b ON b.bin_id = c.bin_id LEFT JOIN reloop.reward_hold h ON h.submission_id = c.submission_id WHERE c.code = $1`, [code]);
  if (!c || c.customer_id !== customerId) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u1EC7nh");
  const ageSec = Math.round((Date.now() - new Date(c.sent_at).getTime()) / 1e3);
  const unconfirmed = c.status === "sent" && ageSec >= cfg.bin_ack_timeout_s;
  const label = {
    sent: "\u0110ang g\u1EEDi l\u1EC7nh t\u1EDBi th\xF9ng\u2026",
    opened: "Ng\u0103n \u0111\xE3 m\u1EDF: b\u1ECF pin v\xE0o r\u1ED3i \u0111\xF3ng n\u1EAFp",
    failed: "Th\xF9ng b\xE1o kh\xF4ng m\u1EDF \u0111\u01B0\u1EE3c ng\u0103n",
    weighed: "Th\xF9ng \u0111\xE3 c\xE2n xong",
    abandoned: "\u0110\xE3 h\u1EE7y l\u1EC7nh"
  };
  return {
    code: c.code,
    status: c.status,
    canCancel: c.status === "sent" && !c.delivered_at,
    label: unconfirmed ? c.delivered_at ? "Th\xF9ng \u0111\xE3 nh\u1EADn l\u1EC7nh, \u0111ang ch\u1EDD x\xE1c nh\u1EADn m\u1EDF ng\u0103n." : "Th\xF9ng ch\u01B0a ph\u1EA3n h\u1ED3i. B\u1EA1n c\xF3 th\u1EC3 h\u1EE7y v\xE0 th\u1EED l\u1EA1i." : label[c.status],
    unconfirmed,
    ageSec,
    slot: c.slot,
    binId: c.bin_id,
    binName: c.bin_name,
    submissionId: c.submission_id,
    submissionCode: c.submission_code,
    result: c.status === "weighed" ? {
      estimatedGrams: c.estimated_grams,
      measuredGrams: c.measured_grams,
      reconcile: c.reconcile_result,
      reconcileLabel: RECONCILE_LABEL[c.reconcile_result],
      deviationPct: c.deviation_pct,
      points: c.points,
      heldPoints: c.hold_status === "held" ? c.hold_points : 0,
      holdReason: c.hold_status === "held" ? c.hold_reason : null,
      submissionStatus: c.submission_status
    } : null
  };
}
async function selfDropCancel(db, customerId, code) {
  await withTx(db, async (tx) => {
    const c = await one(tx, `SELECT c.*, s.customer_id FROM reloop.bin_command c JOIN reloop.deposit_session s USING (session_id) WHERE c.code = $1 FOR UPDATE OF c`, [code]);
    if (!c || c.customer_id !== customerId) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u1EC7nh");
    if (c.status !== "sent" || c.delivered_at) throw conflict("command_delivered", "Th\xF9ng \u0111\xE3 nh\u1EADn l\u1EC7nh m\u1EDF ng\u0103n, h\xE3y ch\u1EDD s\u1ED1 c\xE2n");
    await tx.query(`UPDATE reloop.bin_command SET status = 'abandoned' WHERE command_id = $1`, [c.command_id]);
    await tx.query(`UPDATE reloop.deposit_session SET status = 'abandoned', closed_at = now() WHERE session_id = $1`, [c.session_id]);
    await tx.query(`UPDATE reloop.battery_submission SET status = 'draft', self_drop = false, version = version + 1, updated_at = now() WHERE submission_id = $1 AND status = 'dropping'`, [c.submission_id]);
    await audit(tx, `customer:${customerId}`, "self_drop.cancelled", "battery_submission", c.submission_id, { command: code });
  });
  return selfDropStatus(db, customerId, code);
}

// apps/api/src/reloop/bin.routes.ts
function signBin(secret, method, path2, body) {
  const ts = String(Date.now());
  return { ts, signature: signPartner(method, path2, ts, body, secret) };
}
async function verifyBin(req, db) {
  const binId = String(req.headers["x-bin-id"] ?? "");
  const ts = String(req.headers["x-timestamp"] ?? "");
  const sig = String(req.headers["x-signature"] ?? "");
  if (!binId || !ts || !sig) throw unauthorized("Kh\xF4ng x\xE1c th\u1EF1c \u0111\u01B0\u1EE3c thi\u1EBFt b\u1ECB th\xF9ng");
  if (Math.abs(Date.now() - Number(ts)) > 5 * 6e4) throw unauthorized("B\u1EA3n tin c\u1EE7a th\xF9ng \u0111\xE3 qu\xE1 h\u1EA1n");
  const bin = await one(db, `SELECT bin_id, device_secret FROM reloop.bin WHERE bin_id = $1 AND status = 'active'`, [binId]);
  if (!bin) throw unauthorized("Thi\u1EBFt b\u1ECB th\xF9ng kh\xF4ng h\u1EE3p l\u1EC7");
  const expected = Buffer.from(signPartner(req.method, req.url, ts, req.rawBody ?? "", bin.device_secret), "hex");
  const got = Buffer.from(sig, "hex");
  if (got.length !== expected.length || !timingSafeEqual4(got, expected)) throw unauthorized("Ch\u1EEF k\xFD b\u1EA3n tin c\u1EE7a th\xF9ng kh\xF4ng \u0111\xFAng");
  return binId;
}
async function reloopBinRoutes(app, { db, notify }) {
  app.decorateRequest("binId", "");
  app.addHook("preHandler", async (req) => {
    req.binId = await verifyBin(req, db);
  });
  app.post("/heartbeat", async (req) => {
    await db.query("UPDATE reloop.bin SET last_seen_at = now() WHERE bin_id = $1", [req.binId]);
    return { ok: true, serverTime: (/* @__PURE__ */ new Date()).toISOString() };
  });
  app.post("/commands/pull", async (req) => {
    const { simulator } = z10.object({ simulator: z10.boolean().default(false) }).parse(req.body ?? {});
    return { commands: await pullCommands(db, req.binId, simulator) };
  });
  app.post("/commands/:code/ack", async (req) => {
    const { code } = z10.object({ code: z10.string() }).parse(req.params);
    const body = z10.object({ opened: z10.boolean(), error: z10.string().max(200).optional() }).parse(req.body);
    return ackCommand(db, req.binId, code, body.opened, body.error);
  });
  app.post("/weights", async (req) => {
    const m = weightSchema.parse(req.body);
    const r = await applyWeight(db, req.binId, m);
    if (r.result === "applied") await notifyWeight(notify, r);
    const { notify: _n, ...out } = r;
    return out;
  });
}

// apps/api/src/reloop/notify.ts
function makeNotifier(app) {
  const toVeo = partnerClient(app, "reloop", config.veoBaseUrl);
  return async function notify(externalUserId, title, body, data = {}) {
    try {
      const r = await toVeo("POST", "/partner/v1/notifications", { externalUserId, title, body, data });
      if (r.status >= 400) app.log.warn({ status: r.status }, "G\u1EEDi th\xF4ng b\xE1o qua TTAP th\u1EA5t b\u1EA1i");
    } catch (err) {
      app.log.warn({ err }, "Kh\xF4ng g\u1ECDi \u0111\u01B0\u1EE3c TTAP \u0111\u1EC3 g\u1EEDi th\xF4ng b\xE1o");
    }
  };
}

// apps/api/src/reloop/jobs.ts
var MONITOR = { customerExt: "monitor-customer", driverExt: "monitor-driver", binId: "BIN-MON" };
async function runHealthChecks(app, db) {
  const c = await one(db, "SELECT customer_id FROM reloop.customer WHERE external_customer_id = $1", [MONITOR.customerExt]);
  const d = await one(db, "SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1", [MONITOR.driverExt]);
  const bin = await one(db, "SELECT device_secret FROM reloop.bin WHERE bin_id = $1", [MONITOR.binId]);
  if (!c || !d || !bin) return [];
  const ct = await signReloopToken({ sub: c.customer_id, role: "customer", ext: MONITOR.customerExt });
  const dt = await signReloopToken({ sub: d.driver_id, role: "driver", ext: MONITOR.driverExt });
  const call = (method, url, token, body, headers = {}) => app.inject({
    method,
    url,
    payload: body === void 0 ? void 0 : JSON.stringify(body),
    headers: { ...token ? { authorization: `Bearer ${token}` } : {}, ...body !== void 0 ? { "content-type": "application/json" } : {}, ...headers }
  });
  const checks = [
    ["create_submission", async () => {
      const r = await call("POST", "/reloop/v1/submissions", ct, { items: [{ batteryTypeId: "AAA", quantity: 1 }], hazards: [], safety: { tapedTerminals: true, noSwellingOrLeak: true } });
      if (r.statusCode !== 201) return false;
      const cancel = await call("POST", `/reloop/v1/submissions/${r.json().id}/cancel`, ct);
      return cancel.statusCode === 200;
    }],
    ["verify_tag", async () => {
      const r = await call("POST", "/reloop/v1/driver/scans", dt, { clientScanId: `mon-${randomUUID2()}`, qrCode: "TAG-MONITOR", submissionId: randomUUID2(), scannedAt: (/* @__PURE__ */ new Date()).toISOString() });
      return r.statusCode === 200 && r.json().reason === "tag_not_found";
    }],
    ["receive_weight", async () => {
      const body = JSON.stringify({ messageId: "MON-HEALTH-0001", commandCode: "CMD-MON", qrCode: "TAG-MONITOR", grams: 1, measuredAt: (/* @__PURE__ */ new Date()).toISOString() });
      const s = signBin(bin.device_secret, "POST", "/bins/v1/weights", body);
      const r = await app.inject({ method: "POST", url: "/bins/v1/weights", payload: body, headers: { "content-type": "application/json", "x-bin-id": MONITOR.binId, "x-timestamp": s.ts, "x-signature": s.signature } });
      return r.statusCode === 200 && ["duplicate", "rejected"].includes(r.json().result);
    }],
    ["points_balance", async () => {
      const r = await call("GET", "/reloop/v1/me", ct);
      return r.statusCode === 200 && typeof r.json().pointsBalance === "number";
    }]
  ];
  const out = [];
  for (const [service, fn] of checks) {
    const t0 = Date.now();
    let ok = false;
    try {
      ok = await fn();
    } catch {
      ok = false;
    }
    const ms = Date.now() - t0;
    const pass = ok && ms <= 5e3;
    await db.query("INSERT INTO reloop.health_check (service, ok, ms) VALUES ($1,$2,$3)", [service, pass, ms]);
    out.push({ service, ok: pass, ms });
  }
  return out;
}
function startJobs(app, db, opts) {
  const notify = makeNotifier(app);
  const timers = [
    setInterval(() => {
      remindOverdue(db, notify).catch((e) => app.log.warn({ e }, "Nh\u1EAFc t\xFAi qu\xE1 h\u1EA1n l\u1ED7i"));
    }, 5 * 6e4)
  ];
  if (opts.monitor) timers.push(setInterval(() => {
    runHealthChecks(app, db).catch((e) => app.log.warn({ e }, "Gi\xE1m s\xE1t l\u1ED7i"));
  }, 6e4));
  app.addHook("onClose", async () => {
    timers.forEach(clearInterval);
  });
}

// apps/api/src/web.ts
import { randomUUID as randomUUID7 } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// apps/api/src/app.ts
import Fastify from "fastify";
import cors from "@fastify/cors";
import { ZodError } from "zod";

// apps/api/src/reloop/customer.routes.ts
import { z as z13 } from "zod";
import { randomUUID as randomUUID3 } from "node:crypto";

// apps/api/src/lib/faults.ts
var faults = {
  /** TTAP nhận lệnh chi nhưng phản hồi bị mất (NFR-15) */
  payoutResponseLost: 0,
  /** TTAP không cấp được mã giảm giá (NFR-12) */
  promoIssueFail: 0
};
function takeFault(name2) {
  if (config.isProduction) return false;
  if (faults[name2] > 0) {
    faults[name2]--;
    return true;
  }
  return false;
}

// apps/api/src/reloop/complaints.ts
import { z as z11 } from "zod";
var complaintSchema = z11.object({
  submissionId: z11.uuid(),
  reason: z11.enum(["not_credited", "wrong_weight", "driver_issue", "other"]),
  description: z11.string().trim().min(5).max(1e3),
  photoBase64: z11.string().max(3e6).optional()
});
var COMPLAINT_REASON = {
  not_credited: "Ch\u01B0a \u0111\u01B0\u1EE3c c\u1ED9ng \u0111i\u1EC3m",
  wrong_weight: "Kh\u1ED1i l\u01B0\u1EE3ng ghi nh\u1EADn sai",
  driver_issue: "V\u1EA5n \u0111\u1EC1 v\u1EDBi t\xE0i x\u1EBF",
  other: "Kh\xE1c"
};
var COMPLAINT_STATUS = { new: "M\u1EDBi", processing: "\u0110ang x\u1EED l\xFD", accepted: "\u0110\xE3 ch\u1EA5p nh\u1EADn", rejected: "\u0110\xE3 b\xE1c b\u1ECF" };
async function fileComplaint(db, role, userId, s, body) {
  const open = await one(db, `SELECT code FROM reloop.complaint WHERE submission_id = $1 AND filed_by_id = $2 AND status IN ('new','processing')`, [s.submission_id, userId]);
  if (open) throw conflict("complaint_open", `B\u1EA1n \u0111\xE3 c\xF3 khi\u1EBFu n\u1EA1i ${open.code} \u0111ang x\u1EED l\xFD cho l\u01B0\u1EE3t n\xE0y`);
  const c = await one(
    db,
    `INSERT INTO reloop.complaint (code, submission_id, filed_by_role, filed_by_id, reason, description)
    VALUES ('KN-' || reloop.code_suffix(nextval('reloop.complaint_code_seq')), $1,$2,$3,$4,$5) RETURNING complaint_id, code, status, created_at`,
    [s.submission_id, role, userId, body.reason, body.description]
  );
  if (body.photoBase64) {
    const file = await saveEncrypted("complaints", c.complaint_id, Buffer.from(body.photoBase64, "base64"));
    await audit(db, `${role}:${userId}`, "complaint.photo_attached", "complaint", c.complaint_id, { file });
  }
  await audit(db, `${role}:${userId}`, "complaint.filed", "battery_submission", s.submission_id, { submissionId: s.submission_id, complaint: c.code, reason: body.reason });
  return {
    complaintId: c.complaint_id,
    code: c.code,
    status: c.status,
    statusLabel: COMPLAINT_STATUS[c.status],
    submissionCode: s.code,
    createdAt: c.created_at,
    message: "\u0110\xE3 g\u1EEDi khi\u1EBFu n\u1EA1i. ReLoop s\u1EBD ph\u1EA3n h\u1ED3i trong 3 ng\xE0y l\xE0m vi\u1EC7c."
  };
}
async function listComplaints(db, userId) {
  const rows = await many(db, `SELECT c.*, s.code AS submission_code FROM reloop.complaint c JOIN reloop.battery_submission s USING (submission_id)
    WHERE c.filed_by_id = $1 ORDER BY c.created_at DESC`, [userId]);
  return rows.map((c) => ({
    complaintId: c.complaint_id,
    code: c.code,
    submissionCode: c.submission_code,
    reason: c.reason,
    reasonLabel: COMPLAINT_REASON[c.reason],
    description: c.description,
    status: c.status,
    statusLabel: COMPLAINT_STATUS[c.status],
    pointsAdjust: c.points_adjust,
    resolutionNote: c.resolution_note,
    createdAt: c.created_at,
    resolvedAt: c.resolved_at
  }));
}

// apps/api/src/reloop/declaration.ts
import { z as z12 } from "zod";
var itemsSchema = z12.array(z12.object({
  batteryTypeId: z12.string().min(1),
  quantity: z12.number().int().min(0).max(999)
})).max(20);
var hazardsSchema = z12.array(z12.enum(["swollen", "leaking", "lead_acid", "ev_battery"])).default([]);
async function evaluateDeclaration(q, rawItems, hazards) {
  const cfg = await getConfig(q);
  const types = await many(
    q,
    "SELECT battery_type_id, type_name, unit_weight, accepted FROM reloop.battery_type"
  );
  const byId = new Map(types.map((t) => [t.battery_type_id, t]));
  const merged = /* @__PURE__ */ new Map();
  for (const it of rawItems) {
    if (it.quantity === 0) continue;
    const t = byId.get(it.batteryTypeId);
    if (!t || !t.accepted) throw unprocessable("unknown_battery_type", `Lo\u1EA1i pin "${it.batteryTypeId}" kh\xF4ng c\xF3 trong danh m\u1EE5c`);
    merged.set(it.batteryTypeId, (merged.get(it.batteryTypeId) ?? 0) + it.quantity);
  }
  const items2 = [...merged].map(([id, quantity]) => {
    const t = byId.get(id);
    return { batteryTypeId: id, typeName: t.type_name, quantity, unitWeight: t.unit_weight };
  });
  const totalCount = items2.reduce((a, i) => a + i.quantity, 0);
  const estimatedGrams = items2.reduce((a, i) => a + i.quantity * i.unitWeight, 0);
  const rule = await activeRule(q);
  const estimatedPoints = Math.round(estimatedGrams * rule.points_per_gram);
  let blocked = null;
  const bad = hazards.filter((h) => cfg.blocked_hazards.includes(h));
  if (bad.length) {
    blocked = {
      code: "hazardous_battery",
      message: `${bad.map((h) => HAZARD_LABEL[h] ?? h).join(", ")}: kh\xF4ng g\u1EEDi qua t\xE0i x\u1EBF \u0111\u01B0\u1EE3c. H\xE3y mang t\u1EDBi \u0111i\u1EC3m thu h\u1ED3i ch\u1EA5t th\u1EA3i nguy h\u1EA1i.`
    };
  } else if (totalCount > cfg.max_batteries_per_submission) {
    blocked = { code: "over_safety_limit", message: `M\u1ED7i l\u01B0\u1EE3t t\u1ED1i \u0111a ${cfg.max_batteries_per_submission} vi\xEAn. H\xE3y gi\u1EA3m s\u1ED1 vi\xEAn.` };
  } else if (totalCount === 0) {
    blocked = { code: "empty_declaration", message: "Ch\u1ECDn \xEDt nh\u1EA5t 1 vi\xEAn pin" };
  }
  return { items: items2, totalCount, estimatedGrams, estimatedPoints, maxPerSubmission: cfg.max_batteries_per_submission, blocked };
}

// apps/api/src/reloop/customer.routes.ts
var safetySchema = z13.object({ tapedTerminals: z13.boolean(), noSwellingOrLeak: z13.boolean() });
var ACTION_LABEL = {
  "submission.created": "T\u1EA1o khai b\xE1o",
  "submission.updated": "S\u1EEDa khai b\xE1o",
  "submission.cancelled": "H\u1EE7y l\u01B0\u1EE3t g\u1EEDi",
  "submission.trip_linked": "G\u1EAFn v\u1EDBi chuy\u1EBFn, ch\u1EDD t\xE0i x\u1EBF nh\u1EADn",
  "submission.driver_assigned": "\u0110\xE3 c\xF3 t\xE0i x\u1EBF \u0111\u1EE7 \u0111i\u1EC1u ki\u1EC7n",
  "submission.no_driver": "Ch\u01B0a c\xF3 t\xE0i x\u1EBF nh\u1EADn pin, \u0111\xE3 l\u01B0u cho chuy\u1EBFn sau",
  "submission.held": "T\xE0i x\u1EBF chuy\u1EBFn n\xE0y kh\xF4ng nh\u1EADn pin, chuy\u1EC3n v\u1EC1 Ch\u1EDD gh\xE9p",
  "submission.keep_for_next_trip": "B\u1EA1n ch\u1ECDn gh\xE9p \u1EDF chuy\u1EBFn xe k\u1EBF ti\u1EBFp",
  "submission.self_drop": "B\u1EA1n ch\u1ECDn t\u1EF1 mang \u0111\u1EBFn th\xF9ng",
  "submission.trip_cancelled": "Chuy\u1EBFn b\u1ECB h\u1EE7y, khai b\xE1o \u0111\u01B0\u1EE3c l\u01B0u l\u1EA1i",
  "submission.picked_up": "T\xE0i x\u1EBF \u0111\xE3 nh\u1EADn pin",
  "submission.rejected": "T\xE0i x\u1EBF t\u1EEB ch\u1ED1i nh\u1EADn pin",
  "submission.declaration_confirmed": "T\xE0i x\u1EBF \u0111\xE3 \u0111\u1ED1i chi\u1EBFu, khai b\xE1o \u0111\xFAng",
  "deposit.open_requested": "T\xE0i x\u1EBF \u0111ang th\u1EA3 t\xFAi v\xE0o th\xF9ng",
  "bin.compartment_opened": "Th\xF9ng \u0111\xE3 m\u1EDF ng\u0103n",
  "submission.weighed": "Th\xF9ng \u0111\xE3 c\xE2n t\xFAi pin",
  "points.earned": "\u0110\xE3 c\u1ED9ng \u0111i\u1EC3m Eco",
  "reward.held": "\u0110i\u1EC3m \u0111ang t\u1EA1m gi\u1EEF ch\u1EDD xem x\xE9t",
  "reward.released": "\u0110\xE3 duy\u1EC7t, \u0111i\u1EC3m \u0111\u01B0\u1EE3c c\u1ED9ng",
  "reward.cancelled": "Kh\xF4ng \u0111\u01B0\u1EE3c c\u1ED9ng \u0111i\u1EC3m sau x\xE1c minh",
  "complaint.filed": "B\u1EA1n \u0111\xE3 g\u1EEDi khi\u1EBFu n\u1EA1i",
  "complaint.accepted": "Khi\u1EBFu n\u1EA1i \u0111\u01B0\u1EE3c ch\u1EA5p nh\u1EADn",
  "complaint.rejected": "Khi\u1EBFu n\u1EA1i b\u1ECB b\xE1c b\u1ECF"
};
var FAQ = [
  { q: "Nh\u1EEFng lo\u1EA1i pin n\xE0o \u0111\u01B0\u1EE3c nh\u1EADn?", a: "Pin AA, AAA, pin c\xFAc \xE1o v\xE0 pin s\u1EA1c lithium nh\u1ECF (\u0111i\u1EC7n tho\u1EA1i c\u0169, tai nghe). Kh\xF4ng nh\u1EADn \u1EAFc quy, pin xe \u0111i\u1EC7n, pin ph\u1ED3ng ho\u1EB7c r\xF2 r\u1EC9." },
  { q: "\u0110i\u1EC3m Eco \u0111\u01B0\u1EE3c c\u1ED9ng khi n\xE0o?", a: "Sau khi t\xE0i x\u1EBF th\u1EA3 t\xFAi v\xE0o th\xF9ng thu gom v\xE0 th\xF9ng c\xE2n xong. N\u1EBFu s\u1ED1 c\xE2n kh\u1EDBp khai b\xE1o, \u0111i\u1EC3m v\xE0o v\xED ngay; l\u1EC7ch nhi\u1EC1u th\xEC \u0111i\u1EC3m \u0111\u01B0\u1EE3c gi\u1EEF l\u1EA1i \u0111\u1EC3 ReLoop xem x\xE9t." },
  { q: "V\xEC sao \u0111i\u1EC3m c\u1EE7a t\xF4i \u0111ang b\u1ECB t\u1EA1m gi\u1EEF?", a: "S\u1ED1 c\xE2n l\u1EC7ch nhi\u1EC1u so v\u1EDBi khai b\xE1o ho\u1EB7c l\u01B0\u1EE3t g\u1EEDi c\u1EA7n x\xE1c minh th\xEAm. B\u1EA1n c\xF3 th\u1EC3 g\u1EEDi khi\u1EBFu n\u1EA1i k\xE8m \u1EA3nh trong chi ti\u1EBFt l\u01B0\u1EE3t g\u1EEDi." },
  { q: "T\xF4i c\xF3 ph\u1EA3i tr\u1EA3 th\xEAm ti\u1EC1n cho t\xE0i x\u1EBF kh\xF4ng?", a: "Kh\xF4ng. G\u1EEDi pin mi\u1EC5n ph\xED, t\xE0i x\u1EBF \u0111\u01B0\u1EE3c ReLoop th\u01B0\u1EDFng theo kh\u1ED1i l\u01B0\u1EE3ng pin \u0111\xE3 c\xE2n." },
  { q: "T\xF4i mu\u1ED1n x\xF3a d\u1EEF li\u1EC7u th\xEC l\xE0m th\u1EBF n\xE0o?", a: "V\xE0o Quy\u1EC1n ri\xEAng t\u01B0, t\u1EAFt t\xEDnh n\u0103ng ReLoop r\u1ED3i g\u1EEDi y\xEAu c\u1EA7u x\xF3a d\u1EEF li\u1EC7u. Y\xEAu c\u1EA7u ch\u1EC9 \xE1p d\u1EE5ng cho d\u1EEF li\u1EC7u do ReLoop qu\u1EA3n l\xFD." }
];
async function reloopCustomerRoutes(app, { db, notify, veo }) {
  app.post("/auth/link", async (req) => {
    const { linkToken } = z13.object({ linkToken: z13.string().min(10) }).parse(req.body);
    const link = await verifyLinkToken(linkToken, "reloop");
    if (link.role === "customer") {
      const row2 = await one(db, `
        INSERT INTO reloop.customer (external_customer_id) VALUES ($1)
        ON CONFLICT (external_customer_id) DO UPDATE SET external_customer_id = EXCLUDED.external_customer_id
        RETURNING customer_id, terms_accepted_at, status`, [link.sub]);
      const token2 = await signReloopToken({ sub: row2.customer_id, role: "customer", ext: link.sub });
      return { token: token2, role: "customer", termsAccepted: !!row2.terms_accepted_at, status: row2.status };
    }
    const row = await one(db, `
      INSERT INTO reloop.driver (external_driver_id) VALUES ($1)
      ON CONFLICT (external_driver_id) DO UPDATE SET external_driver_id = EXCLUDED.external_driver_id
      RETURNING driver_id, status`, [link.sub]);
    const token = await signReloopToken({ sub: row.driver_id, role: "driver", ext: link.sub });
    return { token, role: "driver", status: row.status };
  });
  app.get("/terms", async () => {
    const cfg = await getConfig(db);
    return {
      version: cfg.terms_version,
      dataCollected: ["M\xE3 t\xE0i kho\u1EA3n TTAP", "M\xE3 chuy\u1EBFn c\xF3 g\u1EEDi pin", "V\u1ECB tr\xED \u0111\u1EC3 t\xECm th\xF9ng, qu\xE9t t\xFAi v\xE0 x\xE1c nh\u1EADn \u0111i\u1EC3m th\u1EA3 pin"],
      dataNotCollected: ["H\u1ECD t\xEAn", "S\u1ED1 \u0111i\u1EC7n tho\u1EA1i", "L\u1ECBch s\u1EED chuy\u1EBFn kh\xF4ng c\xF3 g\u1EEDi pin"],
      summary: "ReLoop d\xF9ng d\u1EEF li\u1EC7u tr\xEAn \u0111\u1EC3 truy v\u1EBFt t\xFAi pin t\u1EEB kh\xE1ch t\u1EDBi th\xF9ng thu gom v\xE0 t\xEDnh \u0111i\u1EC3m. B\u1EA1n c\xF3 th\u1EC3 t\u1EAFt t\xEDnh n\u0103ng v\xE0 y\xEAu c\u1EA7u x\xF3a d\u1EEF li\u1EC7u b\u1EA5t c\u1EE9 l\xFAc n\xE0o."
    };
  });
  app.post("/me/consent", async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const { accepted } = z13.object({ accepted: z13.boolean() }).parse(req.body);
    if (!accepted) return { termsAccepted: !!me.terms_accepted_at };
    const cfg = await getConfig(db);
    await db.query(`UPDATE reloop.customer SET terms_accepted_at = now(), terms_version = $2, status = 'active', disabled_at = NULL WHERE customer_id = $1`, [me.customer_id, cfg.terms_version]);
    await audit(db, `customer:${me.customer_id}`, "customer.consent", "customer", me.customer_id, { version: cfg.terms_version });
    return { termsAccepted: true, version: cfg.terms_version };
  });
  const editableStatuses = ["draft", "held", "waiting_driver"];
  app.get("/me", async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const cfg = await getConfig(db);
    const open = await one(db, `SELECT submission_id FROM reloop.battery_submission
      WHERE customer_id = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1`, [me.customer_id, editableStatuses]);
    const stats = await one(db, `SELECT count(*)::int AS count, coalesce(sum(measured_grams),0)::int AS grams,
      count(*) FILTER (WHERE created_at >= ${periodStartSql("month")})::int AS month
      FROM reloop.battery_submission WHERE customer_id = $1 AND status NOT IN ('cancelled','draft','held')`, [me.customer_id]);
    const bal = await pointsBalance(db, me.customer_id);
    return {
      customerId: me.customer_id,
      status: me.status,
      termsAccepted: !!me.terms_accepted_at,
      termsVersion: me.terms_version,
      pointsBalance: bal.balance,
      // FR-43: điểm khả dụng
      pointsHeld: bal.held,
      // FR-41: điểm đang tạm giữ
      submissionsCount: stats.count,
      recycledGrams: stats.grams,
      monthUsage: { submissions: stats.month, maxSubmissions: cfg.max_submissions_per_month, points: bal.monthEarned, maxPoints: cfg.max_points_per_month },
      openSubmissionId: open?.submission_id ?? null
    };
  });
  app.get("/points/history", async (req) => {
    const me = await requireCustomer(req, db);
    const rows = await many(db, `SELECT p.delta, p.kind, p.note, p.created_at AS at, s.code AS "submissionCode"
      FROM reloop.point_entry p LEFT JOIN reloop.battery_submission s USING (submission_id) WHERE p.customer_id = $1 ORDER BY p.created_at DESC LIMIT 100`, [me.customer_id]);
    const held = await many(db, `SELECT s.code AS "submissionCode", h.customer_points AS points, h.reason, h.created_at AS at FROM reloop.reward_hold h
      JOIN reloop.battery_submission s USING (submission_id) WHERE s.customer_id = $1 AND h.status = 'held' ORDER BY h.created_at DESC`, [me.customer_id]);
    return { entries: rows.map((r) => r.kind === "redeem" ? { ...r, note: displayLabel(r.note) } : r), heldItems: held, ...await pointsBalance(db, me.customer_id) };
  });
  app.get('/vouchers', async (req) => {
    const me = await requireCustomer(req, db);
    const bal = await pointsBalance(db, me.customer_id);
    const rows = await many(db, `SELECT * FROM reloop.voucher WHERE status = 'open' AND valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date ORDER BY kind DESC, points_cost`);
    return {
      balance: bal.balance,
      vouchers: rows.map((v) => ({
        id: v.voucher_id, name: displayLabel(v.name), sponsor: displaySponsor(v.voucher_id, v.sponsor), kind: v.kind, pointsCost: v.points_cost, validTo: v.valid_to,
        quantityLeft: v.quantity_left,
        conditions: v.kind === 'ride_discount' ? [
          v.vehicle_scope === 'bike' ? 'TTAP Bike' : v.vehicle_scope === 'car' ? 'TTAP Car' : 'Mọi loại xe',
          v.discount_pct ? `Giảm ${v.discount_pct}%, tối đa ${v.value_vnd.toLocaleString('vi-VN')}đ` : `Giảm ${v.value_vnd.toLocaleString('vi-VN')}đ`,
          displayLabel(v.conditions)
        ].filter(Boolean).join(' · ') : displayLabel(v.conditions),
        canRedeem: bal.balance >= v.points_cost && (v.quantity_left === null || v.quantity_left > 0),
        reason: v.quantity_left === 0 ? 'Đã hết' : bal.balance < v.points_cost ? 'Thiếu điểm' : null
      }))
    };
  });
  app.post('/vouchers/:id/redeem', async (req, reply) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.string() }).parse(req.params);
    const out = await withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM reloop.customer WHERE customer_id = $1 FOR UPDATE', [me.customer_id]);
      const v = await one(tx, `SELECT *, valid_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS in_date, to_char(valid_to, 'YYYY-MM-DD') AS valid_to_s FROM reloop.voucher WHERE voucher_id = $1 FOR UPDATE`, [id]);
      if (!v || v.status !== 'open' || !v.in_date) throw notFound('Voucher không còn mở');
      if (v.quantity_left !== null && v.quantity_left <= 0) throw conflict('sold_out', 'Voucher vừa hết. Bạn không bị trừ điểm, số dư giữ nguyên.');
      const bal = await pointsBalance(tx, me.customer_id);
      if (bal.balance < v.points_cost) throw unprocessable('insufficient_points', `Bạn cần ${v.points_cost} điểm, hiện có ${bal.balance} điểm`);
      const rid = randomUUID3();
      let code;
      if (v.kind === 'ride_discount') {
        // TTAP cấp mã giảm chuyến và tự áp cho khách. Lỗi ở đây làm hoàn tác toàn bộ giao dịch.
        if (!Number.isInteger(v.value_vnd) || v.value_vnd <= 0)
          throw unprocessable('invalid_discount', 'Voucher chưa có mức giảm hợp lệ. Điểm của bạn được giữ nguyên.');
        if (takeFault('promoIssueFail')) throw new AppError(502, 'promo_issue_failed', 'TTAP chưa cấp được mã. Điểm và kho voucher giữ nguyên, hãy thử lại sau.');
        const r = await veo('POST', '/partner/v1/promo-codes', { requestId: rid, externalUserId: me.external_customer_id, title: displayLabel(v.name), voucherId: v.voucher_id, validTo: v.valid_to_s,
          valueVnd: v.value_vnd, discountPct: v.discount_pct, vehicleScope: v.vehicle_scope });
        if (r.status < 200 || r.status >= 300 || !r.body?.code) throw new AppError(502, 'promo_issue_failed', 'TTAP chưa cấp được mã. Điểm và kho voucher giữ nguyên, hãy thử lại sau.');
        code = r.body.code;
      } else {
        code = `RL-${rid.slice(0, 4).toUpperCase()}-${rid.slice(9, 13).toUpperCase()}`;
      }
      await tx.query(`INSERT INTO reloop.voucher_redemption (redemption_id, voucher_id, customer_id, code, points) VALUES ($1,$2,$3,$4,$5)`, [rid, v.voucher_id, me.customer_id, code, v.points_cost]);
      await tx.query(`INSERT INTO reloop.point_entry (customer_id, delta, kind, ref_key, note) VALUES ($1,$2,'redeem',$3,$4)`, [me.customer_id, -v.points_cost, `redeem:${rid}`, v.name]);
      if (v.quantity_left !== null) await tx.query('UPDATE reloop.voucher SET quantity_left = quantity_left - 1 WHERE voucher_id = $1', [v.voucher_id]);
      await audit(tx, `customer:${me.customer_id}`, 'voucher.redeemed', 'voucher', v.voucher_id, { redemptionId: rid, points: v.points_cost });
      return { redemptionId: rid, code, voucher: displayLabel(v.name), kind: v.kind, points: v.points_cost, balance: bal.balance - v.points_cost,
        message: v.kind === 'ride_discount' ? 'Mã đã có trong TTAP. Khi đặt xe, ứng dụng tự chọn mã phù hợp giảm nhiều nhất. Bạn có thể đổi hoặc bỏ mã.' : 'Đưa mã này cho đơn vị tài trợ khi sử dụng.' };
    });
    reply.code(201);
    return out;
  });
  app.get("/my-vouchers", async (req) => {
    const me = await requireCustomer(req, db);
    const vouchers = await many(db, `SELECT r.code, r.points, r.created_at AS "redeemedAt", r.used_at AS "usedAt", v.name, v.kind, v.valid_to AS "validTo"
      FROM reloop.voucher_redemption r JOIN reloop.voucher v USING (voucher_id) WHERE r.customer_id = $1 ORDER BY r.created_at DESC`, [me.customer_id]);
    return { vouchers: vouchers.map((v) => ({ ...v, name: displayLabel(v.name) })) };
  });
  app.post("/complaints", async (req, reply) => {
    const me = await requireCustomer(req, db);
    const body = complaintSchema.parse(req.body);
    const s = await one(db, "SELECT submission_id, code, status FROM reloop.battery_submission WHERE submission_id = $1 AND customer_id = $2", [body.submissionId, me.customer_id]);
    if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi c\u1EE7a b\u1EA1n");
    const c = await fileComplaint(db, "customer", me.customer_id, s, body);
    reply.code(201);
    return c;
  });
  app.get("/complaints", async (req) => {
    const me = await requireCustomer(req, db);
    return { complaints: await listComplaints(db, me.customer_id) };
  });
  app.get("/submissions/:id/document", async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.uuid() }).parse(req.params);
    const d = await one(db, `SELECT d.code, d.payload, d.created_at FROM reloop.handover_doc d JOIN reloop.battery_submission s USING (submission_id)
      WHERE d.submission_id = $1 AND s.customer_id = $2`, [id, me.customer_id]);
    if (!d) throw notFound("L\u01B0\u1EE3t g\u1EEDi ch\u01B0a c\xF3 ch\u1EE9ng t\u1EEB");
    return { code: d.code, createdAt: d.created_at, ...d.payload };
  });
  app.get("/faq", async () => ({ faq: FAQ }));
  app.get("/me/privacy", async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const open = await one(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE customer_id = $1 AND status IN ('waiting_driver','picked_up','deposited','on_hold')`, [me.customer_id]);
    const reqd = await one(db, `SELECT status, created_at FROM reloop.data_deletion_request WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1`, [me.customer_id]);
    return { status: me.status, openSubmissions: open.n, deletionRequest: reqd ? { status: reqd.status, createdAt: reqd.created_at } : null };
  });
  app.post("/me/disable", async (req) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    const open = await one(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE customer_id = $1 AND status IN ('waiting_driver','picked_up','deposited','on_hold')`, [me.customer_id]);
    if (open.n) throw conflict("open_submissions", `B\u1EA1n c\xF2n ${open.n} l\u01B0\u1EE3t g\u1EEDi \u0111ang x\u1EED l\xFD. H\xE3y ch\u1EDD ho\xE0n t\u1EA5t tr\u01B0\u1EDBc khi t\u1EAFt t\xEDnh n\u0103ng.`);
    await db.query(`UPDATE reloop.battery_submission SET status = 'cancelled', updated_at = now() WHERE customer_id = $1 AND status IN ('draft','held')`, [me.customer_id]);
    await db.query(`UPDATE reloop.customer SET status = 'disabled', disabled_at = now(), terms_accepted_at = NULL WHERE customer_id = $1`, [me.customer_id]);
    await audit(db, `customer:${me.customer_id}`, "customer.disabled", "customer", me.customer_id);
    return { status: "disabled", message: "\u0110\xE3 t\u1EAFt ReLoop. \u1EE8ng d\u1EE5ng s\u1EBD kh\xF4ng xin v\u1ECB tr\xED cho ReLoop n\u1EEFa." };
  });
  app.post("/me/data-deletion", async (req, reply) => {
    const me = await requireCustomer(req, db, { allowDisabled: true });
    if (me.status !== "disabled") throw conflict("disable_first", "H\xE3y t\u1EAFt t\xEDnh n\u0103ng ReLoop tr\u01B0\u1EDBc khi y\xEAu c\u1EA7u x\xF3a d\u1EEF li\u1EC7u");
    const r = await one(db, `INSERT INTO reloop.data_deletion_request (customer_id) VALUES ($1) RETURNING request_id, created_at`, [me.customer_id]);
    await audit(db, `customer:${me.customer_id}`, "customer.deletion_requested", "customer", me.customer_id, { requestId: r.request_id });
    reply.code(201);
    return { requestId: r.request_id, status: "pending", message: "\u0110\xE3 g\u1EEDi y\xEAu c\u1EA7u. ReLoop x\u1EED l\xFD trong 30 ng\xE0y, ch\u1EC9 v\u1EDBi d\u1EEF li\u1EC7u do ReLoop qu\u1EA3n l\xFD." };
  });
  app.get("/battery-types", async () => {
    const cfg = await getConfig(db);
    const types = await many(db, 'SELECT battery_type_id AS id, type_name AS name, unit_weight AS "unitWeight" FROM reloop.battery_type WHERE accepted ORDER BY unit_weight DESC');
    return {
      types,
      maxPerSubmission: cfg.max_batteries_per_submission,
      hazards: [
        { id: "swollen", label: "Pin ph\u1ED3ng" },
        { id: "leaking", label: "Pin r\xF2 r\u1EC9" },
        { id: "lead_acid", label: "\u1EAEc quy" },
        { id: "ev_battery", label: "Pin xe \u0111i\u1EC7n" }
      ],
      preparation: ["D\xE1n b\u0103ng keo c\u1EA3 hai c\u1EF1c c\u1EE7a pin", "Kh\xF4ng g\u1EEDi pin ph\u1ED3ng ho\u1EB7c r\xF2 r\u1EC9", "Gom pin v\xE0o m\u1ED9t t\xFAi nh\u1ECF \u0111\u1EC3 \u0111\u01B0a t\xE0i x\u1EBF"]
    };
  });
  app.post("/estimate", async (req) => {
    await requireCustomer(req, db);
    const body = z13.object({ items: itemsSchema, hazards: hazardsSchema }).parse(req.body);
    const ev = await evaluateDeclaration(db, body.items, body.hazards);
    return { totalCount: ev.totalCount, estimatedGrams: ev.estimatedGrams, estimatedPoints: ev.estimatedPoints, maxPerSubmission: ev.maxPerSubmission, blocked: ev.blocked };
  });
  app.post("/submissions", async (req, reply) => {
    const me = await requireCustomer(req, db);
    await requireConsent(me);
    const body = z13.object({ items: itemsSchema, hazards: hazardsSchema, safety: safetySchema }).parse(req.body);
    if (!body.safety.tapedTerminals || !body.safety.noSwellingOrLeak) {
      throw unprocessable("safety_not_confirmed", "B\u1EA1n c\u1EA7n x\xE1c nh\u1EADn \u0111\xE3 d\xE1n b\u0103ng keo hai c\u1EF1c v\xE0 pin kh\xF4ng ph\u1ED3ng, kh\xF4ng r\xF2 r\u1EC9");
    }
    const id = await withTx(db, async (tx) => {
      const ev = await evaluateDeclaration(tx, body.items, body.hazards);
      if (ev.blocked) throw unprocessable(ev.blocked.code, ev.blocked.message);
      await tx.query("SELECT customer_id FROM reloop.customer WHERE customer_id = $1 FOR UPDATE", [me.customer_id]);
      const open = await one(tx, `SELECT submission_id, code FROM reloop.battery_submission
        WHERE customer_id = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [me.customer_id, editableStatuses]);
      if (open) throw conflict("open_submission_exists", `B\u1EA1n \u0111\xE3 c\xF3 khai b\xE1o ${open.code} ch\u01B0a b\xE0n giao. H\xE3y ti\u1EBFp t\u1EE5c khai b\xE1o n\xE0y.`, { submissionId: open.submission_id });
      const cfg = await getConfig(tx);
      const month = await one(tx, `SELECT count(*)::int AS n FROM reloop.battery_submission
        WHERE customer_id = $1 AND status NOT IN ('cancelled') AND created_at >= ${periodStartSql("month")}`, [me.customer_id]);
      if (month.n >= cfg.max_submissions_per_month) throw unprocessable("monthly_limit", `M\u1ED7i th\xE1ng g\u1EEDi t\u1ED1i \u0111a ${cfg.max_submissions_per_month} l\u01B0\u1EE3t. H\u1EB9n b\u1EA1n th\xE1ng sau nh\xE9.`);
      const ver = await configVersion(tx);
      const s = await one(tx, `
        INSERT INTO reloop.battery_submission (code, customer_id, status, safety_confirmed, safety_confirmed_at, estimated_grams, estimated_points, config_version)
        VALUES ('S-' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'MMDD') || '-' || reloop.code_suffix(nextval('reloop.submission_code_seq')),
                $1, 'draft', true, now(), $2, $3, $4)
        RETURNING submission_id, code`, [me.customer_id, ev.estimatedGrams, ev.estimatedPoints, ver]);
      for (const it of ev.items) {
        await tx.query("INSERT INTO reloop.submission_detail VALUES ($1,$2,$3)", [s.submission_id, it.batteryTypeId, it.quantity]);
      }
      await audit(tx, `customer:${me.customer_id}`, "submission.created", "battery_submission", s.submission_id, { totalCount: ev.totalCount, grams: ev.estimatedGrams });
      return s.submission_id;
    });
    reply.code(201);
    return loadSubmission(db, "s.submission_id = $1", [id]);
  });
  app.get("/submissions", async (req) => {
    const me = await requireCustomer(req, db);
    const ids = await many(db, "SELECT submission_id FROM reloop.battery_submission WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [me.customer_id]);
    return { submissions: await Promise.all(ids.map((r) => loadSubmission(db, "s.submission_id = $1", [r.submission_id]))) };
  });
  app.get("/submissions/:id", async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.uuid() }).parse(req.params);
    const s = await loadSubmission(db, "s.submission_id = $1 AND s.customer_id = $2", [id, me.customer_id]);
    if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
    const events = await many(db, `SELECT action, created_at FROM reloop.audit_log
      WHERE target_table = 'battery_submission' AND target_id = $1 ORDER BY created_at`, [id]);
    return { ...s, events: events.map((e) => ({ action: e.action, label: ACTION_LABEL[e.action] ?? e.action, at: e.created_at })) };
  });
  app.patch("/submissions/:id", async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.uuid() }).parse(req.params);
    const body = z13.object({ items: itemsSchema, hazards: hazardsSchema, safety: safetySchema, version: z13.number().int() }).parse(req.body);
    if (!body.safety.tapedTerminals || !body.safety.noSwellingOrLeak) {
      throw unprocessable("safety_not_confirmed", "B\u1EA1n c\u1EA7n x\xE1c nh\u1EADn l\u1EA1i hai m\u1EE5c an to\xE0n");
    }
    const driverExt = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, d.external_driver_id FROM reloop.battery_submission s
        LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE s.submission_id = $1 AND s.customer_id = $2 FOR UPDATE OF s`, [id, me.customer_id]);
      if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
      if (!["draft", "held", "waiting_driver"].includes(s.status)) throw conflict("submission_locked", "T\xE0i x\u1EBF \u0111\xE3 qu\xE9t t\xFAi, kh\xF4ng s\u1EEDa \u0111\u01B0\u1EE3c khai b\xE1o n\u1EEFa");
      if (s.version !== body.version) throw conflict("version_conflict", "Khai b\xE1o v\u1EEBa thay \u0111\u1ED5i \u1EDF n\u01A1i kh\xE1c, h\xE3y t\u1EA3i l\u1EA1i", { version: s.version });
      const ev = await evaluateDeclaration(tx, body.items, body.hazards);
      if (ev.blocked) throw unprocessable(ev.blocked.code, ev.blocked.message);
      await tx.query("DELETE FROM reloop.submission_detail WHERE submission_id = $1", [id]);
      for (const it of ev.items) await tx.query("INSERT INTO reloop.submission_detail VALUES ($1,$2,$3)", [id, it.batteryTypeId, it.quantity]);
      await tx.query(`UPDATE reloop.battery_submission SET estimated_grams = $2, estimated_points = $3, version = version + 1, updated_at = now(), safety_confirmed_at = now()
        WHERE submission_id = $1`, [id, ev.estimatedGrams, ev.estimatedPoints]);
      await audit(tx, `customer:${me.customer_id}`, "submission.updated", "battery_submission", id, { totalCount: ev.totalCount, grams: ev.estimatedGrams });
      return s.status === "waiting_driver" ? s.external_driver_id : null;
    });
    if (driverExt) await notify(driverExt, "Kh\xE1ch v\u1EEBa s\u1EEDa khai b\xE1o pin", "M\u1EDF \u0111\u01A1n \u0111\u1EC3 xem s\u1ED1 vi\xEAn m\u1EDBi tr\u01B0\u1EDBc khi nh\u1EADn t\xFAi.", { submissionId: id });
    return loadSubmission(db, "s.submission_id = $1", [id]);
  });
  app.post("/submissions/:id/hold-choice", async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.uuid() }).parse(req.params);
    const { choice } = z13.object({ choice: z13.enum(["next_trip", "self_drop"]) }).parse(req.body);
    await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT status FROM reloop.battery_submission WHERE submission_id = $1 AND customer_id = $2 FOR UPDATE`, [id, me.customer_id]);
      if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
      if (!["draft", "held"].includes(s.status)) throw conflict("submission_locked", `L\u01B0\u1EE3t g\u1EEDi \u0111ang \u1EDF tr\u1EA1ng th\xE1i "${STATUS_LABEL[s.status]}"`);
      const next = choice === "next_trip" ? "held" : "draft";
      await tx.query(`UPDATE reloop.battery_submission SET status = $2, held_at = CASE WHEN $2 = 'held' THEN coalesce(held_at, now()) ELSE held_at END,
        version = version + 1, updated_at = now() WHERE submission_id = $1`, [id, next]);
      await audit(tx, `customer:${me.customer_id}`, choice === "next_trip" ? "submission.keep_for_next_trip" : "submission.self_drop", "battery_submission", id);
    });
    return loadSubmission(db, "s.submission_id = $1", [id]);
  });
  app.get("/bins/nearby", async (req) => {
    await requireCustomer(req, db);
    const at = z13.object({ lat: z13.coerce.number().min(-90).max(90), lng: z13.coerce.number().min(-180).max(180) }).parse(req.query);
    const rows = await many(db, `SELECT b.*, (b.open_from IS NULL OR (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::time BETWEEN b.open_from AND b.open_to) AS open_now
      FROM reloop.bin b WHERE b.status = 'active' AND NOT b.hidden`);
    return {
      bins: rows.map((b) => ({ ...binDto(b), openNow: b.open_now, distanceM: Math.round(distanceKm(at, b) * 1e3) })).sort((a, b) => a.distanceM - b.distanceM).slice(0, 3)
    };
  });
  app.post("/submissions/:id/self-drop", async (req, reply) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.uuid() }).parse(req.params);
    const r = await selfDropOpen(db, me.customer_id, id, selfDropSchema.parse(req.body));
    reply.code(201);
    return r;
  });
  app.get("/self-drop/:code", async (req) => {
    const me = await requireCustomer(req, db);
    const { code } = z13.object({ code: z13.string().min(3).max(20) }).parse(req.params);
    return selfDropStatus(db, me.customer_id, code);
  });
  app.post("/self-drop/:code/cancel", async (req) => {
    const me = await requireCustomer(req, db);
    const { code } = z13.object({ code: z13.string().min(3).max(20) }).parse(req.params);
    return selfDropCancel(db, me.customer_id, code);
  });
  app.post("/submissions/:id/cancel", async (req) => {
    const me = await requireCustomer(req, db);
    const { id } = z13.object({ id: z13.uuid() }).parse(req.params);
    const driverExt = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, d.external_driver_id FROM reloop.battery_submission s
        LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE s.submission_id = $1 AND s.customer_id = $2 FOR UPDATE OF s`, [id, me.customer_id]);
      if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
      if (!["draft", "held", "waiting_driver"].includes(s.status)) throw conflict("submission_locked", `Kh\xF4ng h\u1EE7y \u0111\u01B0\u1EE3c: l\u01B0\u1EE3t g\u1EEDi \u0111ang \u1EDF tr\u1EA1ng th\xE1i "${STATUS_LABEL[s.status]}"`);
      await tx.query(`UPDATE reloop.battery_submission SET status = 'cancelled', version = version + 1, updated_at = now() WHERE submission_id = $1`, [id]);
      await audit(tx, `customer:${me.customer_id}`, "submission.cancelled", "battery_submission", id);
      return s.status === "waiting_driver" ? s.external_driver_id : null;
    });
    if (driverExt) await notify(driverExt, "Kh\xE1ch \u0111\xE3 h\u1EE7y g\u1EEDi pin", "Chuy\u1EBFn v\u1EABn ti\u1EBFp t\u1EE5c, anh kh\xF4ng c\u1EA7n nh\u1EADn t\xFAi pin.", { submissionId: id });
    return loadSubmission(db, "s.submission_id = $1", [id]);
  });
}

// apps/api/src/reloop/driver.routes.ts
import { z as z15 } from "zod";

// apps/api/src/reloop/quiz.ts
var QUIZ = [
  { q: "Kh\xE1ch \u0111\u01B0a pin b\u1ECB ph\u1ED3ng, anh/ch\u1ECB l\xE0m g\xEC?", options: ["V\u1EABn nh\u1EADn, b\u1ECF ri\xEAng m\u1ED9t t\xFAi", "T\u1EEB ch\u1ED1i nh\u1EADn v\xE0 ch\u1ECDn l\xFD do trong app", "Nh\u1EADn r\u1ED3i b\xE1o sau"], answer: 1 },
  { q: "T\xFAi pin \u0111ang ch\u1EDF n\xF3ng l\xEAn b\u1EA5t th\u01B0\u1EDDng?", options: ["Ch\u1EA1y nhanh t\u1EDBi th\xF9ng", "D\u1EEBng n\u01A1i tho\xE1ng, \u0111\u1EB7t t\xFAi xa ng\u01B0\u1EDDi, b\u1EA5m B\xE1o s\u1EF1 c\u1ED1", "\u0110\u1ED5 n\u01B0\u1EDBc v\xE0o t\xFAi"], answer: 1 },
  { q: "Gi\u1EEF t\xFAi pin tr\xEAn xe t\u1ED1i \u0111a bao l\xE2u?", options: ["Theo th\u1EDDi h\u1EA1n h\u1EC7 th\u1ED1ng b\xE1o trong app", "\u0110\u1EBFn khi \u0111\u1EA7y t\xFAi", "Kh\xF4ng gi\u1EDBi h\u1EA1n"], answer: 0 },
  { q: "Tr\u01B0\u1EDBc khi qu\xE9t t\xFAi nh\u1EADn pin c\u1EE7a kh\xE1ch, c\u1EA7n ki\u1EC3m tra g\xEC?", options: ["Ch\u1EC9 c\u1EA7n \u0111\u1EBFm \u0111\u1EE7 s\u1ED1 t\xFAi", "\u0110\u1EA7u c\u1EF1c \u0111\xE3 d\xE1n b\u0103ng keo, \u0111\xFAng lo\u1EA1i v\xE0 s\u1ED1 vi\xEAn nh\u01B0 khai b\xE1o", "Kh\xF4ng c\u1EA7n ki\u1EC3m tra, kh\xE1ch \u0111\xE3 khai b\xE1o"], answer: 1 },
  { q: "S\u1ED1 vi\xEAn ho\u1EB7c lo\u1EA1i pin kh\xF4ng kh\u1EDBp v\u1EDBi khai b\xE1o?", options: ['B\u1EA5m "B\xE1o c\xE1o sai khai b\xE1o", kh\xF4ng qu\xE9t t\xFAi', "V\u1EABn qu\xE9t t\xFAi cho nhanh", "T\u1EF1 s\u1EEDa l\u1EA1i khai b\xE1o gi\xFAp kh\xE1ch"], answer: 0 },
  { q: "T\xFAi thu gom \u0111\xE3 \u0111\u1EA7y m\xE0 v\u1EABn c\xF3 \u0111\u01A1n k\xE8m pin?", options: ["Nh\xE9t th\xEAm v\xE0o t\xFAi", "T\u1EEB ch\u1ED1i c\u1EA3 chuy\u1EBFn", 'Ch\u1ECDn "T\xFAi \u0111\u1EA7y \xB7 kh\xF4ng nh\u1EADn pin" v\xE0 t\u1EAFt "Nh\u1EADn pin trong ca n\xE0y"'], answer: 2 },
  { q: "Lo\u1EA1i n\xE0o ReLoop KH\xD4NG nh\u1EADn?", options: ["Pin AA, AAA", "\u1EAEc quy ch\xEC xe m\xE1y, pin xe \u0111i\u1EC7n", "Pin c\xFAc \xE1o"], answer: 1 },
  { q: "Mu\u1ED1n th\xF9ng m\u1EDF ng\u0103n \u0111\u1EC3 th\u1EA3 t\xFAi, c\u1EA7n l\xE0m g\xEC?", options: ["\u0110\u1EE9ng s\xE1t th\xF9ng, qu\xE9t m\xE3 th\xF9ng r\u1ED3i qu\xE9t tem t\xFAi", "Qu\xE9t tem t\xFAi t\u1EEB xa \u1EDF b\u1EA5t k\u1EF3 \u0111\xE2u", "\u0110\u1EC3 t\xFAi c\u1EA1nh th\xF9ng r\u1ED3i ch\u1EE5p \u1EA3nh"], answer: 0 },
  { q: "\u0110\xE3 g\u1EEDi l\u1EC7nh m\xE0 th\xF9ng ch\u01B0a m\u1EDF ng\u0103n?", options: ["Qu\xE9t li\xEAn t\u1EE5c t\u1EDBi khi m\u1EDF", "\u0110\u1EC3 t\xFAi c\u1EA1nh th\xF9ng r\u1ED3i \u0111i", "Kh\xF4ng g\u1EEDi l\u1EC7nh l\u1EB7p; n\u1EBFu ng\u0103n ch\u01B0a m\u1EDF th\xEC b\xE1o s\u1EF1 c\u1ED1 ho\u1EB7c ch\u1ECDn th\xF9ng kh\xE1c"], answer: 2 },
  { q: "T\xFAi pin b\u1ED1c kh\xF3i ho\u1EB7c ch\xE1y?", options: ["D\xF9ng n\u01B0\u1EDBc d\u1EADp ngay", "M\u1EDF t\xFAi l\u1EA5y pin ra", "Tr\xE1nh xa, \u0111\u01B0a m\u1ECDi ng\u01B0\u1EDDi ra xa, g\u1ECDi 114"], answer: 2 }
];
function gradeQuiz(answers) {
  const items2 = QUIZ.map((x, i) => ({ index: i, question: x.q, options: x.options, chosen: answers[i] ?? -1, correct: x.answer, isCorrect: answers[i] === x.answer }));
  return { score: items2.filter((x) => x.isCorrect).length, total: QUIZ.length, items: items2 };
}

// apps/api/src/reloop/eligibility.ts
function ineligibleReason(c) {
  if (!c.enrolled) return "T\xE0i x\u1EBF kh\xF4ng tham gia ch\u01B0\u01A1ng tr\xECnh ReLoop";
  if (!c.acceptingPins) return "T\xE0i x\u1EBF \u0111\xE3 t\u1EAFt nh\u1EADn pin trong ca";
  if (!c.hasEmptyTag) return "T\xE0i x\u1EBF \u0111\xE3 h\u1EBFt t\xFAi thu gom";
  if (!c.withinLoad) return "Xe t\xE0i x\u1EBF \u0111\xE3 ch\u1EDF \u0111\u1EE7 t\u1EA3i pin";
  if (!c.certValid) return "Ch\u1EE9ng nh\u1EADn an to\xE0n c\u1EE7a t\xE0i x\u1EBF \u0111\xE3 h\u1EBFt h\u1EA1n";
  return null;
}
async function driverEligibility(q, driverId, extraGrams = 0) {
  const cfg = await getConfig(q);
  const p = await one(q, `
    SELECT d.status AS driver_status, p.status, p.accepting_pins, p.cert_expires_at, p.quiz_score, p.quiz_total, p.quiz_answers, p.quiz_submitted_at, p.review_note,
      (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.driver_id = d.driver_id AND t.status = 'empty') AS empty_tags,
      (SELECT coalesce(sum(s.estimated_grams),0)::int FROM reloop.battery_submission s
        WHERE s.assigned_driver_id = d.driver_id AND s.status = 'picked_up') AS load_grams
    FROM reloop.driver d LEFT JOIN reloop.driver_program p ON p.driver_id = d.driver_id
    WHERE d.driver_id = $1`, [driverId]);
  const checks = {
    enrolled: !!p && p.driver_status === "active" && p.status === "active",
    acceptingPins: !!p?.accepting_pins,
    hasEmptyTag: (p?.empty_tags ?? 0) > 0,
    certValid: !!p?.cert_expires_at && new Date(p.cert_expires_at) > /* @__PURE__ */ new Date(),
    withinLoad: (p?.load_grams ?? 0) + extraGrams <= cfg.max_vehicle_grams
  };
  return {
    eligible: Object.values(checks).every(Boolean),
    checks,
    emptyTags: p?.empty_tags ?? 0,
    loadGrams: p?.load_grams ?? 0,
    maxGrams: cfg.max_vehicle_grams,
    programStatus: p?.status ?? null,
    certExpiresAt: p?.cert_expires_at ?? null,
    quiz: {
      score: p?.quiz_score ?? null,
      total: p?.quiz_total ?? null,
      passScore: cfg.quiz_pass_score,
      submittedAt: p?.quiz_submitted_at ?? null,
      wrong: ["rejected", "active"].includes(p?.status) && p?.quiz_answers ? gradeQuiz(p.quiz_answers).items.filter((x) => !x.isCorrect).map((x) => x.index + 1) : [],
      reviewNote: p?.review_note ?? null
    },
    reason: ineligibleReason(checks)
  };
}

// apps/api/src/reloop/hold.ts
async function holdSubmission(db, externalTripId, reason, actor) {
  return withTx(db, async (tx) => {
    const row = await one(tx, `SELECT s.submission_id FROM reloop.battery_submission s JOIN reloop.trip t ON t.trip_id = s.trip_id
      WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver' FOR UPDATE OF s`, [externalTripId]);
    if (!row) return null;
    return holdById(tx, row.submission_id, externalTripId, reason, actor);
  });
}
async function holdById(tx, submissionId, externalTripId, reason, actor) {
  const s = await one(tx, `SELECT s.submission_id, s.code, s.trip_id, c.external_customer_id,
      (SELECT coalesce(sum(quantity),0)::int FROM reloop.submission_detail d WHERE d.submission_id = s.submission_id) AS total
    FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.submission_id = $1`, [submissionId]);
  await tx.query(`UPDATE reloop.battery_submission SET status = 'held', trip_id = NULL, assigned_driver_id = NULL,
      held_at = now(), held_reason = $2, held_trip_id = $3, held_count = held_count + 1, version = version + 1, updated_at = now()
    WHERE submission_id = $1`, [submissionId, reason, externalTripId]);
  if (s.trip_id) await tx.query(`UPDATE reloop.trip SET trip_status = 'no_eligible_driver' WHERE trip_id = $1`, [s.trip_id]);
  await audit(tx, actor, "submission.held", "battery_submission", submissionId, { externalTripId, reason });
  return { submissionId, code: s.code, totalCount: s.total, customerExt: s.external_customer_id };
}

// apps/api/src/reloop/bags.ts
import { randomUUID as randomUUID4 } from "node:crypto";
async function issueBatch(tx, driverId, count, issuePoint, adminId) {
  const n = await one(tx, "SELECT count(*)::int + 1 AS n FROM reloop.tag_batch");
  const code = `L-${(/* @__PURE__ */ new Date()).toISOString().slice(5, 10).replace("-", "")}-${String(n.n).padStart(2, "0")}`;
  const batch = await one(
    tx,
    "INSERT INTO reloop.tag_batch (code, driver_id, issue_point, issued_by) VALUES ($1,$2,$3,$4) RETURNING batch_id, issued_at",
    [code, driverId, issuePoint, adminId]
  );
  const codes = [];
  for (let i = 0; i < count; i++) {
    const qr = `TAG-${randomUUID4().slice(0, 8).toUpperCase()}`;
    await tx.query(`INSERT INTO reloop.qr_tag (driver_id, qr_code, status, batch_id) VALUES ($1,$2,'issued',$3)`, [driverId, qr, batch.batch_id]);
    codes.push(qr);
  }
  await audit(tx, `admin:${adminId}`, "tag_batch.issued", "tag_batch", batch.batch_id, { count, issuePoint }, adminId);
  return { batchId: batch.batch_id, batchCode: code, issuedAt: batch.issued_at, qrCodes: codes };
}
var BAG_STATUS = {
  pending: "Ch\u1EDD duy\u1EC7t",
  ready: "S\u1EB5n s\xE0ng, \u0111\u1EBFn l\u1EA5y t\xFAi",
  collected: "\u0110\xE3 nh\u1EADn t\xFAi",
  rejected: "B\u1ECB t\u1EEB ch\u1ED1i",
  cancelled: "\u0110\xE3 h\u1EE7y"
};
var SELECT2 = `SELECT r.*, p.name AS point_name, p.address AS point_address, p.lat AS point_lat, p.lng AS point_lng, p.open_hours, p.phone AS point_phone,
    b.code AS batch_code, d.external_driver_id,
    (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.batch_id = r.batch_id AND t.status <> 'issued') AS activated,
    (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.driver_id = r.driver_id AND t.status = 'empty') AS empty_tags
  FROM reloop.bag_request r JOIN reloop.issue_point p USING (point_id) JOIN reloop.driver d ON d.driver_id = r.driver_id
  LEFT JOIN reloop.tag_batch b ON b.batch_id = r.batch_id`;
function bagRequestDto(r) {
  return {
    id: r.request_id,
    code: r.code,
    quantity: r.quantity,
    approvedQty: r.approved_qty,
    note: r.note,
    status: r.status,
    statusLabel: BAG_STATUS[r.status],
    rejectReason: r.reject_reason,
    readyUntil: r.ready_until,
    batchCode: r.batch_code ?? null,
    activated: r.activated ?? 0,
    emptyTags: r.empty_tags ?? 0,
    externalDriverId: r.external_driver_id,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
    collectedAt: r.collected_at,
    point: { id: r.point_id, name: r.point_name, address: r.point_address, lat: r.point_lat, lng: r.point_lng, openHours: r.open_hours, phone: r.point_phone }
  };
}
async function listBagRequests(q, where, params, limit = 50) {
  return (await many(q, `${SELECT2} WHERE ${where} ORDER BY r.created_at DESC LIMIT ${limit}`, params)).map(bagRequestDto);
}
async function getBagRequest(q, id) {
  const r = await one(q, `${SELECT2} WHERE r.request_id = $1`, [id]);
  return r ? bagRequestDto(r) : null;
}
async function issuePoints(q, at) {
  const rows = await many(q, "SELECT * FROM reloop.issue_point WHERE active ORDER BY name");
  return rows.map((p) => ({
    id: p.point_id,
    name: p.name,
    address: p.address,
    lat: p.lat,
    lng: p.lng,
    openHours: p.open_hours,
    phone: p.phone,
    distanceM: at ? Math.round(distanceKm(at, p) * 1e3) : null
  })).sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
}

// apps/api/src/reloop/scan.ts
import { z as z14 } from "zod";
var scanSchema = z14.object({
  clientScanId: z14.string().min(8).max(80),
  // do app tạo, giữ nguyên khi gửi lại
  qrCode: z14.string().min(3).max(40),
  submissionId: z14.uuid(),
  scannedAt: z14.iso.datetime(),
  lat: z14.number().min(-90).max(90).optional(),
  lng: z14.number().min(-180).max(180).optional(),
  offline: z14.boolean().default(false),
  basedOnVersion: z14.number().int().optional(),
  // phiên bản khai báo mà app thấy lúc quét (NFR-07)
  manual: z14.boolean().default(false)
  // mã nhập tay khi camera không đọc được tem
});
var REASON = {
  tag_not_found: "M\xE3 t\xFAi kh\xF4ng t\u1ED3n t\u1EA1i",
  tag_not_yours: "T\xFAi n\xE0y kh\xF4ng \u0111\u01B0\u1EE3c c\u1EA5p cho anh/ch\u1ECB",
  tag_disabled: "T\xFAi \u0111\xE3 b\u1ECB v\xF4 hi\u1EC7u (b\xE1o m\u1EA5t, h\u1ECFng)",
  tag_reported: "Tem \u0111ang t\u1EA1m kh\xF3a do \u0111\xE3 b\xE1o l\u1ED7i, h\xE3y d\xF9ng t\xFAi kh\xE1c",
  tag_not_empty: "T\xFAi n\xE0y \u0111ang ch\u1EE9a pin c\u1EE7a l\u01B0\u1EE3t kh\xE1c ho\u1EB7c \u0111\xE3 d\xF9ng",
  submission_not_found: "Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi",
  submission_not_waiting: "L\u01B0\u1EE3t g\u1EEDi kh\xF4ng c\xF2n ch\u1EDD nh\u1EADn (kh\xE1ch \u0111\xE3 h\u1EE7y ho\u1EB7c \u0111\xE3 c\xF3 t\xFAi)",
  not_assigned_driver: "Anh/ch\u1ECB kh\xF4ng ph\u1EA3i t\xE0i x\u1EBF \u0111\u01B0\u1EE3c ph\xE2n c\xF4ng cho l\u01B0\u1EE3t g\u1EEDi n\xE0y",
  stale_declaration: "Kh\xE1ch \u0111\xE3 s\u1EEDa ho\u1EB7c h\u1EE7y khai b\xE1o sau khi anh/ch\u1ECB qu\xE9t. L\u01B0\u1EE3t qu\xE9t b\u1ECB h\u1EE7y",
  over_vehicle_limit: "T\u1ED5ng kh\u1ED1i l\u01B0\u1EE3ng pin tr\xEAn xe s\u1EBD v\u01B0\u1EE3t ng\u01B0\u1EE1ng an to\xE0n"
};
async function processScan(db, driverId, input2) {
  const previous = await findPrevious(db, input2.clientScanId, driverId);
  if (previous) return previous;
  try {
    return await withTx(db, async (tx) => {
      const cfg = await getConfig(tx);
      const tag = await one(tx, "SELECT * FROM reloop.qr_tag WHERE qr_code = $1 FOR UPDATE", [input2.qrCode]);
      const sub = await one(tx, `SELECT s.*, c.external_customer_id FROM reloop.battery_submission s
        JOIN reloop.customer c ON c.customer_id = s.customer_id WHERE s.submission_id = $1 FOR UPDATE OF s`, [input2.submissionId]);
      let reason = null;
      if (!tag) reason = "tag_not_found";
      else if (tag.driver_id !== driverId) reason = "tag_not_yours";
      else if (tag.status === "disabled") reason = "tag_disabled";
      else if (tag.status === "reported") reason = "tag_reported";
      else if (tag.status !== "empty") reason = "tag_not_empty";
      else if (!sub) reason = "submission_not_found";
      else if (input2.basedOnVersion !== void 0 && input2.basedOnVersion !== sub.version) reason = "stale_declaration";
      else if (sub.status !== "waiting_driver") reason = "submission_not_waiting";
      else if (sub.assigned_driver_id !== driverId) reason = "not_assigned_driver";
      else {
        const load = await one(tx, `SELECT coalesce(sum(estimated_grams),0)::int AS g FROM reloop.battery_submission
          WHERE assigned_driver_id = $1 AND status = 'picked_up'`, [driverId]);
        if (load.g + sub.estimated_grams > cfg.max_vehicle_grams) reason = "over_vehicle_limit";
      }
      await tx.query(
        `INSERT INTO reloop.scan_event (client_scan_id, driver_id, qr_code, submission_id, scanned_at, lat, lng, offline, result, reason, manual)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          input2.clientScanId,
          driverId,
          input2.qrCode,
          sub ? input2.submissionId : null,
          input2.scannedAt,
          input2.lat ?? null,
          input2.lng ?? null,
          input2.offline,
          reason ? "rejected" : "accepted",
          reason,
          input2.manual ?? false
        ]
      );
      if (!reason) {
        await tx.query(`UPDATE reloop.qr_tag SET status = 'assigned', submission_id = $2 WHERE qr_tag_id = $1`, [tag.qr_tag_id, sub.submission_id]);
        await tx.query(`UPDATE reloop.battery_submission SET status = 'picked_up', updated_at = now() WHERE submission_id = $1`, [sub.submission_id]);
        await audit(tx, `driver:${driverId}`, "submission.picked_up", "battery_submission", sub.submission_id, { qrCode: input2.qrCode, offline: input2.offline, manual: input2.manual ?? false });
      } else {
        await audit(tx, `driver:${driverId}`, "scan.rejected", "qr_tag", input2.qrCode, { reason, submissionId: input2.submissionId });
      }
      return {
        clientScanId: input2.clientScanId,
        result: reason ? "rejected" : "accepted",
        reason,
        message: reason ? REASON[reason] : "\u0110\xE3 nh\u1EADn pin, t\xFAi \u0111\xE3 g\u1EAFn v\u1EDBi l\u01B0\u1EE3t g\u1EEDi",
        submissionId: input2.submissionId,
        qrCode: input2.qrCode,
        customerExternalId: sub?.external_customer_id,
        firstTime: true
      };
    });
  } catch (err) {
    if (err?.code === "23505") {
      const again = await findPrevious(db, input2.clientScanId, driverId);
      if (again) return again;
    }
    throw err;
  }
}
async function findPrevious(db, clientScanId, driverId) {
  const e = await one(db, "SELECT * FROM reloop.scan_event WHERE client_scan_id = $1 AND driver_id = $2", [clientScanId, driverId]);
  if (!e) return null;
  return {
    clientScanId,
    result: e.result,
    reason: e.reason,
    message: e.reason ? REASON[e.reason] : "\u0110\xE3 nh\u1EADn pin, t\xFAi \u0111\xE3 g\u1EAFn v\u1EDBi l\u01B0\u1EE3t g\u1EEDi",
    submissionId: e.submission_id,
    qrCode: e.qr_code,
    firstTime: false
  };
}

// apps/api/src/reloop/driver.routes.ts
var INCIDENT_GUIDES = {
  hot: { title: "T\xFAi pin n\xF3ng b\u1EA5t th\u01B0\u1EDDng", steps: ["D\u1EEBng xe n\u01A1i tho\xE1ng, t\u1EAFt m\xE1y.", "\u0110\u1EB7t t\xFAi xu\u1ED1ng \u0111\u1EA5t, c\xE1ch ng\u01B0\u1EDDi v\xE0 xe \xEDt nh\u1EA5t 3 m.", "Kh\xF4ng m\u1EDF t\xFAi, kh\xF4ng \u0111\u1ED5 n\u01B0\u1EDBc v\xE0o t\xFAi.", "Ch\u1EDD t\xFAi ngu\u1ED9i v\xE0 b\xE1o qu\u1EA3n l\xFD tr\u01B0\u1EDBc khi ch\u1EA1y ti\u1EBFp."] },
  leak: { title: "Pin r\xF2 r\u1EC9 ch\u1EA5t l\u1ECFng", steps: ["Kh\xF4ng ch\u1EA1m tay tr\u1EA7n v\xE0o ch\u1EA5t l\u1ECFng.", "\u0110\u1EC3 t\xFAi n\u01A1i tho\xE1ng, xa \u0111\u1ED3 \u0103n v\xE0 h\xE0nh l\xFD kh\xE1ch.", "R\u1EEDa tay b\u1EB1ng n\u01B0\u1EDBc s\u1EA1ch n\u1EBFu \u0111\xE3 ch\u1EA1m ph\u1EA3i.", "Kh\xF4ng th\u1EA3 t\xFAi v\xE0o th\xF9ng, ch\u1EDD qu\u1EA3n l\xFD h\u01B0\u1EDBng d\u1EABn."] },
  fire: { title: "T\xFAi pin b\u1ED1c kh\xF3i ho\u1EB7c ch\xE1y", steps: ["Tr\xE1nh xa ngay, \u0111\u01B0a m\u1ECDi ng\u01B0\u1EDDi ra xa.", "G\u1ECDi 114.", "Kh\xF4ng d\xF9ng n\u01B0\u1EDBc \u0111\u1EC3 d\u1EADp pin lithium.", "Ch\u1EC9 b\xE1o c\xE1o trong app khi \u0111\xE3 an to\xE0n."] }
};
var REJECT_REASONS = {
  wrong_count: "Sai s\u1ED1 vi\xEAn so v\u1EDBi khai b\xE1o",
  wrong_type: "Sai lo\u1EA1i pin",
  unsafe: "Pin ph\u1ED3ng, r\xF2 r\u1EC9 ho\u1EB7c ch\u01B0a d\xE1n b\u0103ng keo",
  hazardous: "C\xF3 \u1EAFc quy ho\u1EB7c pin xe \u0111i\u1EC7n",
  no_battery: "Kh\xE1ch kh\xF4ng mang pin",
  // giữ mã cũ để tương thích
  swollen_or_leaking: "Pin ph\u1ED3ng ho\u1EB7c r\xF2 r\u1EC9",
  mismatch: "Sai lo\u1EA1i ho\u1EB7c s\u1ED1 vi\xEAn so v\u1EDBi khai b\xE1o",
  not_taped: "Pin ch\u01B0a d\xE1n b\u0103ng keo"
};
var SUSPICIOUS = /* @__PURE__ */ new Set(["wrong_count", "wrong_type", "hazardous", "mismatch"]);
var RELEASE_REASONS = { no_bag: "T\xE0i x\u1EBF \u0111\xE3 h\u1EBFt t\xFAi thu gom", bag_full: "T\xFAi thu gom c\u1EE7a t\xE0i x\u1EBF \u0111\xE3 \u0111\u1EA7y" };
var TAG_REPORT_REASON = {
  blurred: "Tem m\u1EDD, r\xE1ch ho\u1EB7c b\u1EA9n",
  camera: "Camera kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c d\xF9 tem c\xF2n r\xF5",
  detached: "Tem bong kh\u1ECFi t\xFAi",
  manual_invalid: "M\xE3 nh\u1EADp tay b\xE1o kh\xF4ng h\u1EE3p l\u1EC7"
};
async function reloopDriverRoutes(app, { db, notify }) {
  app.post("/driver/enrollment", async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = z15.object({ vehicleType: z15.enum(["bike", "car"]), areas: driverAreas }).parse(req.body);
    const existing = await one(db, "SELECT status FROM reloop.driver_program WHERE driver_id = $1", [me.driver_id]);
    if (existing && ["active", "pending_review", "paused"].includes(existing.status)) {
      throw conflict("already_enrolled", "Anh/ch\u1ECB \u0111\xE3 \u0111\u0103ng k\xFD ch\u01B0\u01A1ng tr\xECnh");
    }
    await db.query(`INSERT INTO reloop.driver_program (driver_id, vehicle_type, areas, status) VALUES ($1,$2,$3,'enrolled')
      ON CONFLICT (driver_id) DO UPDATE SET vehicle_type = EXCLUDED.vehicle_type, areas = EXCLUDED.areas, status = 'enrolled',
        quiz_score = NULL, quiz_passed_at = NULL, updated_at = now()`, [me.driver_id, body.vehicleType, body.areas]);
    await audit(db, `driver:${me.driver_id}`, "driver.enrolled", "driver_program", me.driver_id, body);
    reply.code(201);
    return { status: "enrolled", next: "safety_quiz" };
  });
  app.get("/driver/areas", async (req) => {
    const me = await requireDriver(req, db);
    const [options, program] = await Promise.all([
      many(db, "SELECT area_id AS id, name, active FROM reloop.service_area ORDER BY name"),
      one(db, "SELECT areas FROM reloop.driver_program WHERE driver_id = $1", [me.driver_id])
    ]);
    const names = new Map(options.map((a) => [a.id, a.name]));
    const selected = (program?.areas ?? []).map((a) => names.get(a) ?? a);
    return { areas: options.filter((a) => a.active).map(({ id, name: name2 }) => ({ id, name: name2 })), selected };
  });
  app.patch("/driver/areas", async (req) => {
    const me = await requireDriver(req, db);
    const { areas } = z15.object({ areas: driverAreas }).strict().parse(req.body);
    return withTx(db, async (tx) => {
      const saved = await one(tx, `UPDATE reloop.driver_program SET areas = $2::text[], updated_at = now()
        WHERE driver_id = $1 AND status <> 'left' RETURNING areas`, [me.driver_id, areas]);
      if (!saved) throw conflict("not_enrolled", "H\xE3y \u0111\u0103ng k\xFD tham gia ReLoop tr\u01B0\u1EDBc.");
      await audit(tx, `driver:${me.driver_id}`, "driver.areas_updated", "driver_program", me.driver_id, { areas });
      return saved;
    });
  });
  app.get("/driver/safety-quiz", async (req) => {
    await requireDriver(req, db);
    return { questions: QUIZ.map((x, i) => ({ index: i, question: x.q, options: x.options })) };
  });
  app.post("/driver/safety-quiz", async (req) => {
    const me = await requireDriver(req, db);
    const { answers } = z15.object({ answers: z15.array(z15.number().int().min(0).max(5)).length(QUIZ.length) }).parse(req.body);
    const p = await one(db, "SELECT status FROM reloop.driver_program WHERE driver_id = $1", [me.driver_id]);
    if (!p) throw unprocessable("not_enrolled", "H\xE3y \u0111\u0103ng k\xFD tham gia tr\u01B0\u1EDBc");
    if (p.status !== "enrolled") throw conflict("quiz_not_needed", "H\u1ED3 s\u01A1 kh\xF4ng \u1EDF b\u01B0\u1EDBc l\xE0m b\xE0i ki\u1EC3m tra");
    const cfg = await getConfig(db);
    const { score, total } = gradeQuiz(answers);
    const passed = score >= cfg.quiz_pass_score;
    await db.query(`UPDATE reloop.driver_program SET quiz_score = $2, quiz_total = $3, quiz_answers = $4, quiz_submitted_at = now(),
        quiz_passed_at = CASE WHEN $5 THEN now() END, status = 'pending_review', review_note = NULL, reviewed_at = NULL, reviewed_by = NULL, updated_at = now()
      WHERE driver_id = $1`, [me.driver_id, score, total, answers, passed]);
    await audit(db, `driver:${me.driver_id}`, "driver.quiz_submitted", "driver_program", me.driver_id, { score, total, passed });
    return {
      score,
      total,
      passScore: cfg.quiz_pass_score,
      passed,
      status: "pending_review",
      message: passed ? `\u0110\xFAng ${score}/${total} c\xE2u, \u0111\u1EA1t y\xEAu c\u1EA7u. H\u1ED3 s\u01A1 \u0111\xE3 g\u1EEDi ReLoop duy\u1EC7t.` : `\u0110\xFAng ${score}/${total} c\xE2u, ch\u01B0a \u0111\u1EA1t (c\u1EA7n ${cfg.quiz_pass_score}/${total}). H\u1ED3 s\u01A1 v\u1EABn g\u1EEDi ReLoop; n\u1EBFu b\u1ECB t\u1EEB ch\u1ED1i, anh/ch\u1ECB \u0111\u1ECDc l\u1EA1i h\u01B0\u1EDBng d\u1EABn an to\xE0n r\u1ED3i l\xE0m l\u1EA1i b\xE0i.`
    };
  });
  app.post("/driver/safety-quiz/retake", async (req) => {
    const me = await requireDriver(req, db);
    const r = await db.query(`UPDATE reloop.driver_program SET status = 'enrolled', updated_at = now() WHERE driver_id = $1 AND status = 'rejected'`, [me.driver_id]);
    if (!r.rowCount) throw conflict("not_rejected", "Ch\u1EC9 l\xE0m l\u1EA1i khi h\u1ED3 s\u01A1 b\u1ECB t\u1EEB ch\u1ED1i");
    await audit(db, `driver:${me.driver_id}`, "driver.quiz_retake", "driver_program", me.driver_id, {});
    return { status: "enrolled" };
  });
  app.get("/driver/eligibility", async (req) => {
    const me = await requireDriver(req, db);
    return driverEligibility(db, me.driver_id);
  });
  app.patch("/driver/availability", async (req) => {
    const me = await requireDriver(req, db);
    const body = z15.object({ acceptingPins: z15.boolean().optional(), program: z15.enum(["pause", "resume", "leave"]).optional() }).parse(req.body);
    const p = await one(db, "SELECT status FROM reloop.driver_program WHERE driver_id = $1", [me.driver_id]);
    if (!p || !["active", "paused"].includes(p.status)) throw forbidden("Anh/ch\u1ECB ch\u01B0a \u0111\u01B0\u1EE3c k\xEDch ho\u1EA1t quy\u1EC1n nh\u1EADn pin");
    if (body.program === "leave" || body.program === "pause") {
      const carrying2 = await one(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE assigned_driver_id = $1 AND status IN ('waiting_driver','picked_up')`, [me.driver_id]);
      if (carrying2.n > 0) throw conflict("carrying_batteries", "Anh/ch\u1ECB c\xF2n l\u01B0\u1EE3t g\u1EEDi \u0111ang nh\u1EADn ho\u1EB7c \u0111ang ch\u1EDF. H\xE3y th\u1EA3 pin v\xE0o th\xF9ng tr\u01B0\u1EDBc.");
    }
    const status = body.program === "leave" ? "left" : body.program === "pause" ? "paused" : body.program === "resume" ? "active" : p.status;
    const accepting = status !== "active" ? false : body.acceptingPins ?? void 0;
    await db.query(
      `UPDATE reloop.driver_program SET status = $2, accepting_pins = coalesce($3, accepting_pins), updated_at = now() WHERE driver_id = $1`,
      [me.driver_id, status, accepting ?? null]
    );
    await audit(db, `driver:${me.driver_id}`, "driver.availability", "driver_program", me.driver_id, { status, acceptingPins: accepting });
    return driverEligibility(db, me.driver_id);
  });
  app.get("/driver/tags", async (req) => {
    const me = await requireDriver(req, db);
    const tags = await many(db, `SELECT t.qr_code AS "qrCode", t.status, t.received_at AS "receivedAt", t.activated_at AS "activatedAt",
        t.disabled_reason AS "disabledReason", b.code AS "batchCode", s.code AS "submissionCode"
      FROM reloop.qr_tag t LEFT JOIN reloop.tag_batch b ON b.batch_id = t.batch_id
      LEFT JOIN reloop.battery_submission s ON s.submission_id = t.submission_id
      WHERE t.driver_id = $1 ORDER BY t.qr_code`, [me.driver_id]);
    return { tags, emptyCount: tags.filter((t) => t.status === "empty").length };
  });
  app.post("/driver/tags/activate", async (req) => {
    const me = await requireDriver(req, db);
    const { qrCode } = z15.object({ qrCode: z15.string().min(3) }).parse(req.body);
    const tag = await one(db, "SELECT * FROM reloop.qr_tag WHERE qr_code = $1", [qrCode]);
    if (!tag) throw notFound("M\xE3 t\xFAi kh\xF4ng t\u1ED3n t\u1EA1i");
    if (tag.driver_id !== me.driver_id) throw forbidden("T\xFAi n\xE0y thu\u1ED9c l\xF4 c\u1EA5p cho t\xE0i x\u1EBF kh\xE1c");
    if (tag.status === "disabled") throw conflict("tag_disabled", "T\xFAi \u0111\xE3 b\u1ECB v\xF4 hi\u1EC7u");
    if (tag.status === "issued") {
      await db.query(`UPDATE reloop.qr_tag SET status = 'empty', activated_at = now() WHERE qr_tag_id = $1`, [tag.qr_tag_id]);
      await audit(db, `driver:${me.driver_id}`, "tag.activated", "qr_tag", qrCode);
      if (tag.batch_id) await db.query(`UPDATE reloop.bag_request SET status = 'collected', collected_at = now() WHERE batch_id = $1 AND status = 'ready'`, [tag.batch_id]);
    }
    return { qrCode, status: tag.status === "issued" ? "empty" : tag.status };
  });
  app.get("/driver/issue-points", async (req) => {
    await requireDriver(req, db);
    const q = z15.object({ lat: z15.coerce.number().optional(), lng: z15.coerce.number().optional() }).parse(req.query);
    return { points: await issuePoints(db, q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : void 0) };
  });
  app.get("/driver/bag-requests", async (req) => {
    const me = await requireDriver(req, db);
    const all = await listBagRequests(db, "r.driver_id = $1", [me.driver_id], 20);
    return { open: all.find((r) => ["pending", "ready"].includes(r.status)) ?? null, history: all };
  });
  app.post("/driver/bag-requests", async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = z15.object({ quantity: z15.number().int().min(1).max(20), pointId: z15.string(), note: z15.string().max(200).optional() }).parse(req.body);
    const p = await one(db, "SELECT status FROM reloop.driver_program WHERE driver_id = $1", [me.driver_id]);
    if (!p || !["active", "paused"].includes(p.status)) throw forbidden("Ch\u1EC9 t\xE0i x\u1EBF \u0111\xE3 \u0111\u01B0\u1EE3c duy\u1EC7t tham gia ReLoop m\u1EDBi y\xEAu c\u1EA7u c\u1EA5p t\xFAi");
    if (!await one(db, "SELECT 1 FROM reloop.issue_point WHERE point_id = $1 AND active", [body.pointId])) throw notFound("\u0110i\u1EC3m c\u1EA5p t\xFAi kh\xF4ng t\u1ED3n t\u1EA1i");
    const open = await one(db, `SELECT code FROM reloop.bag_request WHERE driver_id = $1 AND status IN ('pending','ready')`, [me.driver_id]);
    if (open) throw conflict("open_request_exists", `Anh/ch\u1ECB \u0111ang c\xF3 y\xEAu c\u1EA7u ${open.code} ch\u01B0a xong`);
    const r = await one(
      db,
      `INSERT INTO reloop.bag_request (code, driver_id, quantity, point_id, note)
      VALUES ('YC-' || reloop.code_suffix(nextval('reloop.bag_request_seq')), $1, $2, $3, $4) RETURNING request_id`,
      [me.driver_id, body.quantity, body.pointId, body.note?.trim() || null]
    );
    await audit(db, `driver:${me.driver_id}`, "bag_request.created", "bag_request", r.request_id, { quantity: body.quantity, pointId: body.pointId });
    reply.code(201);
    return getBagRequest(db, r.request_id);
  });
  app.post("/driver/bag-requests/:id/cancel", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.bag_request SET status = 'cancelled' WHERE request_id = $1 AND driver_id = $2 AND status = 'pending'`, [id, me.driver_id]);
    if (!r.rowCount) throw conflict("cannot_cancel", "Ch\u1EC9 h\u1EE7y \u0111\u01B0\u1EE3c khi y\xEAu c\u1EA7u c\xF2n ch\u1EDD duy\u1EC7t");
    await audit(db, `driver:${me.driver_id}`, "bag_request.cancelled", "bag_request", id);
    return getBagRequest(db, id);
  });
  app.post("/driver/tags/:qrCode/report", async (req) => {
    const me = await requireDriver(req, db);
    const { qrCode } = z15.object({ qrCode: z15.string() }).parse(req.params);
    const body = z15.object({
      kind: z15.enum(["lost", "damaged", "unreadable"]),
      reason: z15.enum(["blurred", "camera", "detached", "manual_invalid"]).optional(),
      photoBase64: z15.string().max(3e6).optional()
    }).parse(req.body);
    const tag = await one(db, "SELECT * FROM reloop.qr_tag WHERE qr_code = $1", [qrCode]);
    if (!tag || tag.driver_id !== me.driver_id) throw notFound("Kh\xF4ng t\xECm th\u1EA5y t\xFAi c\u1EE7a anh/ch\u1ECB");
    if (!["issued", "empty"].includes(tag.status)) throw conflict("tag_in_use", "T\xFAi \u0111ang ch\u1EE9a pin ho\u1EB7c \u0111\xE3 kh\xF3a. N\u1EBFu t\xFAi g\u1EB7p v\u1EA5n \u0111\u1EC1, h\xE3y d\xF9ng B\xE1o s\u1EF1 c\u1ED1.");
    if (body.kind === "unreadable") {
      if (!body.photoBase64) throw unprocessable("photo_required", "H\xE3y ch\u1EE5p \u1EA3nh tem tr\u01B0\u1EDBc khi g\u1EEDi b\xE1o l\u1ED7i");
      const file = await saveEncrypted("tags", `${qrCode}-${Date.now()}`, Buffer.from(body.photoBase64, "base64"));
      await db.query(
        `UPDATE reloop.qr_tag SET status = 'reported', status_before_report = status, reported_reason = $2, reported_photo = $3, reported_at = now() WHERE qr_tag_id = $1`,
        [tag.qr_tag_id, TAG_REPORT_REASON[body.reason ?? "blurred"], file]
      );
      await audit(db, `driver:${me.driver_id}`, "tag.unreadable_reported", "qr_tag", qrCode, { reason: body.reason ?? "blurred" });
      return { qrCode, status: "reported", message: `\u0110\xE3 b\xE1o l\u1ED7i ${qrCode}. Tem t\u1EA1m kh\xF3a, h\xE3y d\xF9ng t\xFAi tr\u1ED1ng kh\xE1c.` };
    }
    await db.query(`UPDATE reloop.qr_tag SET status = 'disabled', disabled_reason = $2 WHERE qr_tag_id = $1`, [tag.qr_tag_id, body.kind]);
    await audit(db, `driver:${me.driver_id}`, "tag.reported", "qr_tag", qrCode, { kind: body.kind });
    return { qrCode, status: "disabled", message: "\u0110\xE3 v\xF4 hi\u1EC7u m\xE3 t\xFAi. Qu\u1EA3n l\xFD s\u1EBD c\u1EA5p t\xFAi kh\xE1c." };
  });
  app.get("/driver/submissions", async (req) => {
    const me = await requireDriver(req, db);
    const ids = await many(db, `SELECT submission_id FROM reloop.battery_submission
      WHERE assigned_driver_id = $1 AND status IN ('waiting_driver','picked_up') ORDER BY updated_at DESC`, [me.driver_id]);
    const cfg = await getConfig(db);
    const subs = await Promise.all(ids.map((r) => loadSubmission(db, "s.submission_id = $1", [r.submission_id])));
    return { submissions: subs, tagHoldHours: cfg.tag_hold_hours };
  });
  app.get("/driver/submissions/:id", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    const s = await one(db, "SELECT assigned_driver_id FROM reloop.battery_submission WHERE submission_id = $1", [id]);
    if (!s || s.assigned_driver_id !== me.driver_id) throw notFound("L\u01B0\u1EE3t g\u1EEDi kh\xF4ng \u0111\u01B0\u1EE3c ph\xE2n c\xF4ng cho anh/ch\u1ECB");
    return loadSubmission(db, "s.submission_id = $1", [id]);
  });
  app.post("/driver/scans", async (req) => {
    const me = await requireDriver(req, db);
    const input2 = scanSchema.parse(req.body);
    const r = await processScan(db, me.driver_id, input2);
    if (r.result === "accepted" && r.firstTime && r.customerExternalId) {
      await notify(r.customerExternalId, "T\xE0i x\u1EBF \u0111\xE3 nh\u1EADn pin", `T\xFAi ${r.qrCode} \u0111\xE3 g\u1EAFn v\u1EDBi l\u01B0\u1EE3t g\u1EEDi c\u1EE7a b\u1EA1n. \u0110i\u1EC3m Eco \u0111\u01B0\u1EE3c c\u1ED9ng sau khi th\xF9ng c\xE2n.`, { submissionId: r.submissionId });
    }
    const { customerExternalId, firstTime, ...out } = r;
    return out;
  });
  app.post("/driver/scans/sync", async (req) => {
    const me = await requireDriver(req, db);
    const { scans } = z15.object({ scans: z15.array(scanSchema).min(1).max(50) }).parse(req.body);
    const results = [];
    for (const s of scans) {
      const r = await processScan(db, me.driver_id, { ...s, offline: true });
      if (r.result === "accepted" && r.firstTime && r.customerExternalId) {
        await notify(r.customerExternalId, "T\xE0i x\u1EBF \u0111\xE3 nh\u1EADn pin", `T\xFAi ${r.qrCode} \u0111\xE3 g\u1EAFn v\u1EDBi l\u01B0\u1EE3t g\u1EEDi c\u1EE7a b\u1EA1n.`, { submissionId: r.submissionId });
      }
      const { customerExternalId, firstTime, ...out } = r;
      results.push(out);
    }
    return { results };
  });
  app.post("/driver/submissions/:id/verify", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    const { checks } = z15.object({ checks: z15.object({ type: z15.literal(true), count: z15.literal(true), taped: z15.literal(true), safe: z15.literal(true) }) }).parse(req.body);
    const s = await one(db, "SELECT assigned_driver_id, status FROM reloop.battery_submission WHERE submission_id = $1", [id]);
    if (!s || s.assigned_driver_id !== me.driver_id) throw forbidden("Anh/ch\u1ECB kh\xF4ng \u0111\u01B0\u1EE3c ph\xE2n c\xF4ng l\u01B0\u1EE3t g\u1EEDi n\xE0y");
    if (s.status !== "waiting_driver") throw conflict("submission_not_waiting", "L\u01B0\u1EE3t g\u1EEDi kh\xF4ng c\xF2n \u1EDF b\u01B0\u1EDBc ch\u1EDD nh\u1EADn");
    await db.query("UPDATE reloop.battery_submission SET declaration_checked_at = now() WHERE submission_id = $1", [id]);
    await audit(db, `driver:${me.driver_id}`, "submission.declaration_confirmed", "battery_submission", id, { submissionId: id, checks });
    return { ok: true, next: "scan_bag" };
  });
  app.post("/driver/submissions/:id/reject", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    const body = z15.object({
      reason: z15.enum(Object.keys(REJECT_REASONS)),
      actual: z15.array(z15.object({ batteryTypeId: z15.string(), quantity: z15.number().int().min(0).max(999) })).max(10).optional(),
      note: z15.string().max(500).optional(),
      photoBase64: z15.string().max(3e6).optional()
    }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, c.external_customer_id FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id)
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [id]);
      if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
      if (s.assigned_driver_id !== me.driver_id) throw forbidden("Anh/ch\u1ECB kh\xF4ng \u0111\u01B0\u1EE3c ph\xE2n c\xF4ng l\u01B0\u1EE3t g\u1EEDi n\xE0y");
      if (s.status !== "waiting_driver") throw conflict("submission_not_waiting", "L\u01B0\u1EE3t g\u1EEDi kh\xF4ng c\xF2n \u1EDF b\u01B0\u1EDBc ch\u1EDD nh\u1EADn");
      await tx.query(`UPDATE reloop.battery_submission SET status = 'rejected', reject_reason = $2, version = version + 1, updated_at = now() WHERE submission_id = $1`, [id, REJECT_REASONS[body.reason]]);
      const photo = body.photoBase64 ? await saveEncrypted("reports", id, Buffer.from(body.photoBase64, "base64")) : null;
      await audit(tx, `driver:${me.driver_id}`, "submission.rejected", "battery_submission", id, { submissionId: id, reason: body.reason, actual: body.actual, note: body.note, photo: !!photo });
      if (SUSPICIOUS.has(body.reason)) {
        const n = await one(tx, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE customer_id = $1 AND status = 'rejected'
          AND reject_reason = ANY($2) AND updated_at >= now() - interval '30 days'`, [s.customer_id, [...SUSPICIOUS].map((k) => REJECT_REASONS[k])]);
        if (n.n >= 2) {
          const ex = await one(tx, `SELECT alert_id FROM reloop.fraud_alert WHERE rule = 'false_declaration' AND subject_type = 'customer' AND subject_id = $1 AND status = 'open'`, [s.customer_id]);
          if (!ex) await tx.query(
            `INSERT INTO reloop.fraud_alert (code, rule, subject_type, subject_id, score, evidence, submission_ids)
            VALUES ('GL-' || reloop.code_suffix(nextval('reloop.fraud_code_seq')), 'false_declaration', 'customer', $1, $2, $3, $4)`,
            [s.customer_id, Math.min(100, 50 + n.n * 10), JSON.stringify({ title: "Khai b\xE1o sai nhi\u1EC1u l\u1EA7n", count: n.n, days: 30 }), [id]]
          );
        }
      }
      return s.external_customer_id;
    });
    await notify(out, "T\xE0i x\u1EBF kh\xF4ng nh\u1EADn pin", `L\xFD do: ${REJECT_REASONS[body.reason]}. Chuy\u1EBFn xe v\u1EABn ti\u1EBFp t\u1EE5c b\xECnh th\u01B0\u1EDDng, b\u1EA1n c\xF3 th\u1EC3 khai b\xE1o l\u1EA1i cho chuy\u1EBFn sau.`, { submissionId: id });
    return loadSubmission(db, "s.submission_id = $1", [id]);
  });
  app.post("/driver/submissions/:id/release", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    const { reason } = z15.object({ reason: z15.enum(["no_bag", "bag_full"]) }).parse(req.body);
    const label = RELEASE_REASONS[reason];
    const held = await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, t.external_trip_id FROM reloop.battery_submission s LEFT JOIN reloop.trip t ON t.trip_id = s.trip_id
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [id]);
      if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
      if (s.assigned_driver_id !== me.driver_id) throw forbidden("Anh/ch\u1ECB kh\xF4ng \u0111\u01B0\u1EE3c ph\xE2n c\xF4ng l\u01B0\u1EE3t g\u1EEDi n\xE0y");
      if (s.status !== "waiting_driver") throw conflict("submission_not_waiting", "L\u01B0\u1EE3t g\u1EEDi kh\xF4ng c\xF2n \u1EDF b\u01B0\u1EDBc ch\u1EDD nh\u1EADn");
      const h = await holdById(tx, id, s.external_trip_id, label, `driver:${me.driver_id}`);
      await tx.query(`UPDATE reloop.driver_program SET accepting_pins = false, updated_at = now() WHERE driver_id = $1`, [me.driver_id]);
      await audit(tx, `driver:${me.driver_id}`, "driver.shift_toggle", "driver_program", me.driver_id, { acceptingPins: false, via: "release_" + reason });
      return h;
    });
    await notify(
      held.customerExt,
      "T\xE0i x\u1EBF kh\xF4ng nh\u1EADn pin chuy\u1EBFn n\xE0y",
      `${label}. L\u01B0\u1EE3t g\u1EEDi ${held.code} \u0111\xE3 quay v\u1EC1 "Ch\u1EDD gh\xE9p" v\xE0 s\u1EBD t\u1EF1 g\u1EAFn v\xE0o l\u1EA7n \u0111\u1EB7t xe sau c\xF3 t\xE0i x\u1EBF ReLoop.`,
      { submissionId: id, kind: "battery_held" }
    );
    return { submission: await loadSubmission(db, "s.submission_id = $1", [id]), acceptingPins: false };
  });
  app.get("/driver/incident-guides", async () => ({ guides: INCIDENT_GUIDES }));
  app.post("/driver/incidents", async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = z15.object({
      type: z15.enum(["hot", "leak", "fire"]),
      submissionId: z15.uuid().optional(),
      lat: z15.number().optional(),
      lng: z15.number().optional(),
      photoBase64: z15.string().max(3e6).optional(),
      // ảnh lưu mã hóa (NFR-17)
      clientIncidentId: z15.string().min(8).max(80).optional()
      // gửi lại khi có mạng không tạo trùng (NFR-22)
    }).parse(req.body);
    if (body.clientIncidentId) {
      const ex = await one(db, "SELECT incident_id, reported_at FROM reloop.battery_incident WHERE client_incident_id = $1 AND driver_id = $2", [body.clientIncidentId, me.driver_id]);
      if (ex) return { incidentId: ex.incident_id, reportedAt: ex.reported_at, guide: INCIDENT_GUIDES[body.type], duplicate: true };
    }
    if (body.submissionId) {
      const s = await one(db, "SELECT assigned_driver_id FROM reloop.battery_submission WHERE submission_id = $1", [body.submissionId]);
      if (!s || s.assigned_driver_id !== me.driver_id) throw forbidden("L\u01B0\u1EE3t g\u1EEDi kh\xF4ng thu\u1ED9c anh/ch\u1ECB");
    }
    const row = await one(db, `INSERT INTO reloop.battery_incident (submission_id, driver_id, incident_type, lat, lng, client_incident_id)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING incident_id, reported_at`, [body.submissionId ?? null, me.driver_id, body.type, body.lat ?? null, body.lng ?? null, body.clientIncidentId ?? null]);
    if (body.photoBase64) {
      const file = await saveEncrypted("incidents", row.incident_id, Buffer.from(body.photoBase64, "base64"));
      await db.query("UPDATE reloop.battery_incident SET photo_file = $2 WHERE incident_id = $1", [row.incident_id, file]);
    }
    await audit(db, `driver:${me.driver_id}`, "incident.reported", "battery_incident", row.incident_id, { type: body.type, submissionId: body.submissionId, hasPhoto: !!body.photoBase64 });
    reply.code(201);
    return { incidentId: row.incident_id, reportedAt: row.reported_at, guide: INCIDENT_GUIDES[body.type] };
  });
  app.get("/driver/home", async (req) => {
    const me = await requireDriver(req, db);
    const [elig, carry, earn] = await Promise.all([driverEligibility(db, me.driver_id), carrying(db, me.driver_id), driverEarnings(db, me.driver_id, "week")]);
    const waiting = await many(db, `SELECT submission_id AS id, code FROM reloop.battery_submission WHERE assigned_driver_id = $1 AND status = 'waiting_driver'`, [me.driver_id]);
    return { eligibility: elig, carrying: carry, weekReward: earn.total, heldReward: earn.held, waitingPickup: waiting };
  });
  app.get("/driver/carrying", async (req) => carrying(db, (await requireDriver(req, db)).driver_id));
  app.get("/driver/bins/suggest", async (req) => {
    const me = await requireDriver(req, db);
    const q = z15.object({ lat: z15.coerce.number().min(-90).max(90), lng: z15.coerce.number().min(-180).max(180), destLat: z15.coerce.number().min(-90).max(90).optional(), destLng: z15.coerce.number().min(-180).max(180).optional() }).parse(req.query);
    return { bins: await suggestBins(db, me.driver_id, q, q.destLat != null && q.destLng != null ? { lat: q.destLat, lng: q.destLng } : void 0) };
  });
  app.post("/driver/deposit-sessions", async (req, reply) => {
    const me = await requireDriver(req, db);
    const r = await openSession(db, me.driver_id, openSessionSchema.parse(req.body));
    reply.code(201);
    return r;
  });
  app.post("/driver/deposit-sessions/:id/bags", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    return requestOpen(db, me.driver_id, id, bagSchema.parse(req.body));
  });
  app.post("/driver/deposit-sessions/:id/close", async (req) => {
    const me = await requireDriver(req, db);
    const { id } = z15.object({ id: z15.uuid() }).parse(req.params);
    return closeSession(db, me.driver_id, id);
  });
  app.get("/driver/commands/:code", async (req) => {
    const me = await requireDriver(req, db);
    const { code } = z15.object({ code: z15.string() }).parse(req.params);
    return commandStatus(db, me.driver_id, code);
  });
  app.get("/driver/documents", async (req) => {
    const me = await requireDriver(req, db);
    return { documents: await many(db, `SELECT d.code, d.created_at AS "createdAt", s.submission_id AS "submissionId", s.code AS "submissionCode", s.measured_grams AS "measuredGrams",
        s.reconcile_result AS reconcile FROM reloop.handover_doc d JOIN reloop.battery_submission s USING (submission_id)
      WHERE s.assigned_driver_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [me.driver_id]) };
  });
  app.get("/driver/documents/:code", async (req) => {
    const me = await requireDriver(req, db);
    const { code } = z15.object({ code: z15.string() }).parse(req.params);
    const d = await one(db, `SELECT d.code, d.payload, d.created_at, d.submission_id FROM reloop.handover_doc d JOIN reloop.battery_submission s USING (submission_id)
      WHERE d.code = $1 AND s.assigned_driver_id = $2`, [code, me.driver_id]);
    if (!d) throw notFound("Kh\xF4ng t\xECm th\u1EA5y ch\u1EE9ng t\u1EEB");
    return { code: d.code, createdAt: d.created_at, submissionId: d.submission_id, ...d.payload };
  });
  app.get("/driver/earnings", async (req) => {
    const me = await requireDriver(req, db);
    const { period } = z15.object({ period: z15.enum(["day", "week", "month"]).default("day") }).parse(req.query);
    const sum = await driverEarnings(db, me.driver_id, period);
    const recent = await many(db, `SELECT e.amount, e.kind, e.created_at AS at, s.code AS "submissionCode", s.measured_grams AS grams, s.reconcile_result AS reconcile,
        p.code AS "payoutCode", p.status AS "payoutStatus" FROM reloop.reward_entry e LEFT JOIN reloop.battery_submission s USING (submission_id)
        LEFT JOIN reloop.payout_batch p USING (payout_id) WHERE e.driver_id = $1 AND e.created_at >= ${periodStartSql(period)} ORDER BY e.created_at DESC LIMIT 50`, [me.driver_id]);
    const held = await many(db, `SELECT s.code AS "submissionCode", h.driver_reward AS amount, h.reason FROM reloop.reward_hold h JOIN reloop.battery_submission s USING (submission_id)
      WHERE s.assigned_driver_id = $1 AND h.status = 'held'`, [me.driver_id]);
    return { period, ...sum, recent, heldItems: held };
  });
  app.post("/driver/complaints", async (req, reply) => {
    const me = await requireDriver(req, db);
    const body = complaintSchema.parse(req.body);
    const s = await one(db, "SELECT submission_id, code, status FROM reloop.battery_submission WHERE submission_id = $1 AND assigned_driver_id = $2", [body.submissionId, me.driver_id]);
    if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi c\u1EE7a anh/ch\u1ECB");
    reply.code(201);
    return fileComplaint(db, "driver", me.driver_id, s, body);
  });
  app.get("/driver/complaints", async (req) => ({ complaints: await listComplaints(db, (await requireDriver(req, db)).driver_id) }));
}

// apps/api/src/reloop/admin.routes.ts
import { randomBytes as randomBytes4, randomInt as randomInt2, randomUUID as randomUUID6 } from "node:crypto";
import { z as z16 } from "zod";

// apps/api/src/reloop/payout.ts
import { randomUUID as randomUUID5 } from "node:crypto";
async function createPayoutBatch(db, adminId, until) {
  const cfg = await getConfig(db);
  if (cfg.ledger_frozen) throw conflict("ledger_frozen", "H\u1EC7 th\u1ED1ng \u0111ang \u0111\u1ED1i so\xE1t sau kh\xF4i ph\u1EE5c, ch\u01B0a t\u1EA1o \u0111\u1EE3t chi \u0111\u01B0\u1EE3c");
  return withTx(db, async (tx) => {
    const cutoff = until ?? /* @__PURE__ */ new Date();
    const rows = await many(tx, `SELECT e.entry_id, e.driver_id, e.amount, d.external_driver_id FROM reloop.reward_entry e JOIN reloop.driver d USING (driver_id)
      WHERE e.payout_id IS NULL AND e.amount <> 0 AND e.created_at <= $1 FOR UPDATE OF e`, [cutoff]);
    if (!rows.length) throw unprocessable("nothing_to_pay", "Kh\xF4ng c\xF3 kho\u1EA3n th\u01B0\u1EDFng n\xE0o \u0111\u1EE7 \u0111i\u1EC1u ki\u1EC7n \u0111\u1EC3 chi");
    const from = await one(tx, `SELECT to_char(min(created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS d FROM reloop.reward_entry WHERE entry_id = ANY($1)`, [rows.map((r) => r.entry_id)]);
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const drivers = new Set(rows.map((r) => r.driver_id)).size;
    const n = await one(tx, `SELECT count(*)::int + 1 AS n FROM reloop.payout_batch WHERE created_at::date = current_date`);
    const code = `PAY-${(/* @__PURE__ */ new Date()).toISOString().slice(5, 10).replace("-", "")}-${String(n.n).padStart(2, "0")}`;
    const b = await one(tx, `INSERT INTO reloop.payout_batch (code, request_id, period_from, period_to, total_amount, driver_count, status)
      VALUES ($1,$2,$3,$4,$5,$6,'ready') RETURNING *`, [code, `reloop-payout-${randomUUID5()}`, from.d, cutoff.toISOString().slice(0, 10), total, drivers]);
    await tx.query("UPDATE reloop.reward_entry SET payout_id = $1 WHERE entry_id = ANY($2)", [b.payout_id, rows.map((r) => r.entry_id)]);
    await audit(tx, `admin:${adminId}`, "payout.created", "payout_batch", b.payout_id, { code, total, drivers }, adminId);
    return payoutDto(b);
  });
}
function payoutDto(b) {
  const label = { ready: "Ch\u1EDD g\u1EEDi", sent: "\u0110ang g\u1EEDi", unknown: "Ch\u1EDD \u0111\u1ED1i so\xE1t", confirmed: "\u0110\xE3 chi \xB7 TTAP x\xE1c nh\u1EADn", failed: "TTAP t\u1EEB ch\u1ED1i" };
  return {
    payoutId: b.payout_id,
    code: b.code,
    requestId: b.request_id,
    periodFrom: b.period_from,
    periodTo: b.period_to,
    totalAmount: b.total_amount,
    driverCount: b.driver_count,
    status: b.status,
    statusLabel: label[b.status],
    attempts: b.attempts,
    sentAt: b.sent_at,
    confirmedAt: b.confirmed_at,
    partnerRef: b.partner_ref
  };
}
async function items(db, payoutId) {
  return many(db, `SELECT d.external_driver_id AS "externalDriverId", sum(e.amount)::int AS amount FROM reloop.reward_entry e
    JOIN reloop.driver d USING (driver_id) WHERE e.payout_id = $1 GROUP BY d.external_driver_id`, [payoutId]);
}
async function sendPayout(db, veo, adminId, payoutId) {
  const cfg = await getConfig(db);
  if (cfg.ledger_frozen) throw conflict("ledger_frozen", "H\u1EC7 th\u1ED1ng \u0111ang \u0111\u1ED1i so\xE1t sau kh\xF4i ph\u1EE5c, ch\u01B0a chi th\u01B0\u1EDFng \u0111\u01B0\u1EE3c");
  const b = await withTx(db, async (tx) => {
    const b2 = await one(tx, "SELECT * FROM reloop.payout_batch WHERE payout_id = $1 FOR UPDATE", [payoutId]);
    if (!b2) throw notFound("Kh\xF4ng t\xECm th\u1EA5y \u0111\u1EE3t chi");
    if (b2.status === "confirmed") throw conflict("already_paid", "\u0110\u1EE3t chi \u0111\xE3 \u0111\u01B0\u1EE3c TTAP x\xE1c nh\u1EADn");
    if (b2.status === "unknown" || b2.status === "sent") throw conflict("needs_reconcile", "\u0110\u1EE3t chi \u0111\xE3 g\u1EEDi nh\u01B0ng ch\u01B0a r\xF5 k\u1EBFt qu\u1EA3. H\xE3y \u0111\u1ED1i so\xE1t v\u1EDBi TTAP tr\u01B0\u1EDBc, kh\xF4ng g\u1EEDi l\u1EC7nh m\u1EDBi.");
    await tx.query(`UPDATE reloop.payout_batch SET status = 'sent', attempts = attempts + 1, sent_at = now() WHERE payout_id = $1`, [payoutId]);
    return b2;
  });
  const payload = { requestId: b.request_id, code: b.code, totalAmount: b.total_amount, items: await items(db, payoutId) };
  let res = null;
  try {
    res = await veo("POST", "/partner/v1/payouts", payload);
    if (takeFault("payoutResponseLost")) res = null;
  } catch {
    res = null;
  }
  let status;
  if (!res || res.status >= 500) status = "unknown";
  else if (res.status >= 400) status = "failed";
  else status = "confirmed";
  const updated = await one(db, `UPDATE reloop.payout_batch SET status = $2, confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() END,
    partner_ref = coalesce($3, partner_ref) WHERE payout_id = $1 RETURNING *`, [payoutId, status, res?.body?.partnerRef ?? null]);
  await audit(db, `admin:${adminId}`, `payout.${status}`, "payout_batch", payoutId, { code: b.code, requestId: b.request_id }, adminId);
  return payoutDto(updated);
}
async function reconcilePayout(db, veo, adminId, payoutId) {
  const b = await one(db, "SELECT * FROM reloop.payout_batch WHERE payout_id = $1", [payoutId]);
  if (!b) throw notFound("Kh\xF4ng t\xECm th\u1EA5y \u0111\u1EE3t chi");
  if (b.status === "confirmed") return payoutDto(b);
  const r = await veo("GET", `/partner/v1/payouts/${encodeURIComponent(b.request_id)}`);
  let status = b.status;
  if (r.status === 200 && r.body?.found) status = "confirmed";
  else if (r.status === 404) status = "ready";
  const updated = await one(db, `UPDATE reloop.payout_batch SET status = $2, confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END,
    partner_ref = coalesce($3, partner_ref) WHERE payout_id = $1 RETURNING *`, [payoutId, status, r.body?.partnerRef ?? null]);
  await audit(db, `admin:${adminId}`, "payout.reconciled", "payout_batch", payoutId, { code: b.code, result: status }, adminId);
  return payoutDto(updated);
}

// apps/api/src/reloop/admin.routes.ts
var SESSION_HOURS = 8;
var EXCLUDE_MONITOR = `c.external_customer_id NOT LIKE 'monitor-%'`;
async function reloopAdminRoutes(app, { db, notify, veo }) {
  app.post("/admin/login", async (req) => {
    const { email, password } = z16.object({ email: z16.email(), password: z16.string().min(1) }).parse(req.body);
    const a = await one(db, `SELECT * FROM reloop.admin WHERE email = $1`, [email.toLowerCase()]);
    if (a?.locked_until && new Date(a.locked_until) > /* @__PURE__ */ new Date()) throw unauthorized("T\xE0i kho\u1EA3n t\u1EA1m kh\xF3a 15 ph\xFAt do nh\u1EADp sai nhi\u1EC1u l\u1EA7n");
    if (!a || a.status !== "active" || !await verifyPassword(password, a.password_hash)) {
      if (a) {
        await db.query(`UPDATE reloop.admin SET failed_logins = failed_logins + 1,
          locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' END WHERE admin_id = $1`, [a.admin_id]);
        await audit(db, `admin:${a.admin_id}`, "admin.login_failed", "admin", a.admin_id, {}, a.admin_id);
      }
      throw unauthorized("Email ho\u1EB7c m\u1EADt kh\u1EA9u kh\xF4ng \u0111\xFAng");
    }
    await db.query("UPDATE reloop.admin SET failed_logins = 0, locked_until = NULL WHERE admin_id = $1", [a.admin_id]);
    const code = String(randomInt2(0, 1e6)).padStart(6, "0");
    const ch = await one(
      db,
      `INSERT INTO reloop.admin_challenge (admin_id, purpose, code_hash, expires_at) VALUES ($1,'login_otp',$2, now() + interval '5 minutes') RETURNING challenge_id`,
      [a.admin_id, sha256(code)]
    );
    app.log.info({ to: a.email }, "G\u1EEDi m\xE3 OTP qu\u1EA3n tr\u1ECB");
    if (!config.isProduction) console.info(`[OTP qu\u1EA3n tr\u1ECB] ${a.email}: ${code}`);
    const masked = a.email.replace(/^(.)(.*)(.@.*)$/, (_, x, mid, y) => x + "\u2022".repeat(Math.max(2, mid.length)) + y);
    return { challengeId: ch.challenge_id, sentTo: masked, expiresInSec: 300, ...config.isProduction ? {} : { devCode: code } };
  });
  app.post("/admin/login/verify", async (req) => {
    const { challengeId, code } = z16.object({ challengeId: z16.uuid(), code: z16.string().regex(/^\d{6}$/) }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const ch = await one(tx, `SELECT c.*, a.admin_name, a.role, a.email FROM reloop.admin_challenge c JOIN reloop.admin a USING (admin_id)
        WHERE c.challenge_id = $1 AND c.purpose = 'login_otp' FOR UPDATE OF c`, [challengeId]);
      if (!ch || ch.used_at || new Date(ch.expires_at) < /* @__PURE__ */ new Date()) throw unauthorized("M\xE3 \u0111\xE3 h\u1EBFt h\u1EA1n. H\xE3y \u0111\u0103ng nh\u1EADp l\u1EA1i.");
      if (ch.attempts >= 5) throw unauthorized("Nh\u1EADp sai qu\xE1 5 l\u1EA7n. H\xE3y \u0111\u0103ng nh\u1EADp l\u1EA1i.");
      if (sha256(code) !== ch.code_hash) {
        await tx.query("UPDATE reloop.admin_challenge SET attempts = attempts + 1 WHERE challenge_id = $1", [challengeId]);
        return { ok: false };
      }
      await tx.query("UPDATE reloop.admin_challenge SET used_at = now() WHERE challenge_id = $1", [challengeId]);
      const s = await one(
        tx,
        `INSERT INTO reloop.admin_session (admin_id, expires_at, user_agent) VALUES ($1, now() + make_interval(hours => $2), $3) RETURNING session_id`,
        [ch.admin_id, SESSION_HOURS, String(req.headers["user-agent"] ?? "").slice(0, 200)]
      );
      await audit(tx, `admin:${ch.admin_id}`, "admin.login", "admin", ch.admin_id, { twoFactor: true }, ch.admin_id);
      return { ok: true, token: await signReloopToken({ sub: ch.admin_id, role: "admin", sid: s.session_id }), name: ch.admin_name, role: ch.role, email: ch.email };
    });
    if (!out.ok) throw unauthorized("M\xE3 x\xE1c th\u1EF1c kh\xF4ng \u0111\xFAng");
    const { ok: _ok, ...rest } = out;
    return { ...rest, expiresInHours: SESSION_HOURS };
  });
  app.post("/admin/logout", async (req) => {
    const a = await requireAdmin(req, db, { collector: true });
    await db.query("UPDATE reloop.admin_session SET revoked_at = now() WHERE session_id = $1", [a.session_id]);
    await audit(db, `admin:${a.admin_id}`, "admin.logout", "admin", a.admin_id, {}, a.admin_id);
    return { loggedOut: true };
  });
  app.get("/admin/me", async (req) => {
    const a = await requireAdmin(req, db, { collector: true });
    return { adminId: a.admin_id, name: a.admin_name, email: a.email, role: a.role, collectorId: a.collector_id };
  });
  app.post("/admin/password/forgot", async (req) => {
    const { email } = z16.object({ email: z16.email() }).parse(req.body);
    const a = await one(db, `SELECT admin_id, email FROM reloop.admin WHERE email = $1 AND status = 'active'`, [email.toLowerCase()]);
    let devToken;
    if (a) {
      const token = randomBytes4(24).toString("hex");
      await db.query(`INSERT INTO reloop.admin_challenge (admin_id, purpose, code_hash, expires_at) VALUES ($1,'password_reset',$2, now() + interval '30 minutes')`, [a.admin_id, sha256(token)]);
      await audit(db, `admin:${a.admin_id}`, "admin.password_reset_requested", "admin", a.admin_id, {}, a.admin_id);
      if (!config.isProduction) {
        console.info(`[\u0110\u1EB7t l\u1EA1i m\u1EADt kh\u1EA9u] ${a.email}: ${token}`);
        devToken = token;
      }
    }
    return { sent: true, message: "N\u1EBFu email \u0111\xFAng, ReLoop \u0111\xE3 g\u1EEDi li\xEAn k\u1EBFt \u0111\u1EB7t l\u1EA1i m\u1EADt kh\u1EA9u (hi\u1EC7u l\u1EF1c 30 ph\xFAt).", ...devToken ? { devToken } : {} };
  });
  app.post("/admin/password/reset", async (req) => {
    const { token, newPassword } = z16.object({ token: z16.string().min(20), newPassword: z16.string().min(10).max(200) }).parse(req.body);
    await withTx(db, async (tx) => {
      const ch = await one(tx, `SELECT * FROM reloop.admin_challenge WHERE code_hash = $1 AND purpose = 'password_reset' FOR UPDATE`, [sha256(token)]);
      if (!ch || ch.used_at || new Date(ch.expires_at) < /* @__PURE__ */ new Date()) throw unauthorized("Li\xEAn k\u1EBFt \u0111\xE3 h\u1EBFt h\u1EA1n ho\u1EB7c \u0111\xE3 d\xF9ng");
      await tx.query("UPDATE reloop.admin SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE admin_id = $1", [ch.admin_id, await hashPassword(newPassword)]);
      await tx.query("UPDATE reloop.admin_challenge SET used_at = now() WHERE challenge_id = $1", [ch.challenge_id]);
      await tx.query("UPDATE reloop.admin_session SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL", [ch.admin_id]);
      await audit(tx, `admin:${ch.admin_id}`, "admin.password_reset", "admin", ch.admin_id, {}, ch.admin_id);
    });
    return { reset: true, message: "\u0110\xE3 \u0111\u1ED5i m\u1EADt kh\u1EA9u. M\u1ECDi phi\xEAn c\u0169 \u0111\xE3 b\u1ECB \u0111\u0103ng xu\u1EA5t." };
  });
  app.get("/admin/dashboard", async (req) => {
    await requireAdmin(req, db);
    const { days } = z16.object({ days: z16.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const since = `now() - make_interval(days => ${days})`;
    const k = await one(db, `
      SELECT
        (SELECT coalesce(sum(s.measured_grams),0)::int FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.closed_at >= ${since} AND ${EXCLUDE_MONITOR}) AS grams,
        (SELECT count(*)::int FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.created_at >= ${since} AND s.status <> 'cancelled' AND ${EXCLUDE_MONITOR}) AS submissions,
        (SELECT count(*)::int FROM reloop.customer c WHERE c.terms_accepted_at IS NOT NULL AND ${EXCLUDE_MONITOR}) AS enabled_customers,
        (SELECT count(DISTINCT s.customer_id)::int FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id) WHERE s.closed_at >= ${since} AND ${EXCLUDE_MONITOR}) AS active_customers,
        (SELECT count(*)::int FROM reloop.battery_submission WHERE closed_at >= ${since}) AS reconciled,
        (SELECT count(*)::int FROM reloop.battery_submission WHERE closed_at >= ${since} AND reconcile_result = 'match') AS matched,
        (SELECT coalesce(sum(amount),0)::int FROM reloop.reward_entry WHERE created_at >= ${since}) AS rewards,
        (SELECT coalesce(sum(v.value_vnd),0)::int FROM reloop.voucher_redemption r JOIN reloop.voucher v USING (voucher_id) WHERE r.created_at >= ${since}) AS voucher_value,
        (SELECT count(*)::int FROM reloop.voucher_redemption WHERE created_at >= ${since}) AS redeemed,
        (SELECT count(*)::int FROM reloop.voucher_redemption WHERE created_at >= ${since} AND used_at IS NOT NULL) AS used,
        (SELECT count(*)::int FROM reloop.driver_program WHERE status = 'pending_review') AS pending_drivers,
        (SELECT count(*)::int FROM reloop.bag_request WHERE status = 'pending') AS pending_bag_requests,
        (SELECT count(*)::int FROM reloop.battery_incident WHERE status = 'new') AS open_incidents,
        (SELECT count(*)::int FROM reloop.fraud_alert WHERE status = 'open') AS open_alerts,
        (SELECT count(*)::int FROM reloop.complaint WHERE status IN ('new','processing')) AS open_complaints,
        (SELECT count(*)::int FROM reloop.driver_program WHERE status = 'active' AND accepting_pins) AS drivers_on`);
    const series = await many(db, `SELECT to_char(d, 'DD/MM') AS day, coalesce((SELECT sum(measured_grams) FROM reloop.battery_submission
        WHERE (closed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = d), 0)::int AS grams
      FROM generate_series((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 6, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, interval '1 day') d`);
    const bins = await many(db, `SELECT * FROM reloop.bin WHERE status = 'active' AND bin_id <> 'BIN-MON' ORDER BY fill_grams::float / capacity_grams DESC LIMIT 5`);
    const incidents = await many(db, `SELECT i.incident_id AS id, i.incident_type AS type, i.reported_at AS at, s.code AS "submissionCode", d.external_driver_id AS "driver"
      FROM reloop.battery_incident i LEFT JOIN reloop.battery_submission s USING (submission_id) JOIN reloop.driver d ON d.driver_id = i.driver_id
      WHERE i.status = 'new' ORDER BY i.reported_at DESC LIMIT 5`);
    const kg = k.grams / 1e3;
    return {
      days,
      kpi: {
        collectedKg: Math.round(kg * 100) / 100,
        submissions: k.submissions,
        participationRate: k.enabled_customers ? Math.round(k.active_customers / k.enabled_customers * 100) : 0,
        costPerKg: kg > 0 ? Math.round((k.rewards + k.voucher_value) / kg) : 0,
        matchRate: k.reconciled ? Math.round(k.matched / k.reconciled * 100) : 0,
        vouchersUsed: k.used,
        vouchersRedeemed: k.redeemed,
        pendingDrivers: k.pending_drivers,
        pendingBagRequests: k.pending_bag_requests,
        driversTodo: k.pending_drivers + k.pending_bag_requests,
        openIncidents: k.open_incidents,
        openAlerts: k.open_alerts,
        openComplaints: k.open_complaints,
        driversOn: k.drivers_on
      },
      series,
      bins: bins.map(binDto),
      incidents
    };
  });
  app.get("/admin/drivers", async (req) => {
    await requireAdmin(req, db);
    const { status } = z16.object({ status: z16.string().optional() }).parse(req.query);
    return {
      drivers: await many(db, `SELECT d.driver_id AS "driverId", d.external_driver_id AS "externalDriverId", d.status AS "accountStatus", d.locked_until AS "lockedUntil",
          p.vehicle_type AS "vehicleType", p.areas, p.status, p.quiz_score AS "quizScore", p.quiz_total AS "quizTotal", p.quiz_submitted_at AS "quizSubmittedAt",
          p.review_note AS "reviewNote", p.reviewed_at AS "reviewedAt", p.cert_expires_at AS "certExpiresAt", p.accepting_pins AS "acceptingPins", p.updated_at AS "updatedAt",
          (SELECT count(*)::int FROM reloop.qr_tag t WHERE t.driver_id = d.driver_id AND t.status = 'empty') AS "emptyTags"
        FROM reloop.driver d JOIN reloop.driver_program p USING (driver_id)
        WHERE ($1::text IS NULL OR p.status = $1) ORDER BY p.updated_at DESC`, [status ?? null]),
      quizPassScore: (await getConfig(db)).quiz_pass_score
    };
  });
  app.get("/admin/drivers/:driverId/quiz", async (req) => {
    await requireAdmin(req, db);
    const { driverId } = z16.object({ driverId: z16.uuid() }).parse(req.params);
    const p = await one(db, "SELECT quiz_answers, quiz_submitted_at FROM reloop.driver_program WHERE driver_id = $1", [driverId]);
    if (!p) throw notFound("Kh\xF4ng c\xF3 h\u1ED3 s\u01A1");
    if (!p.quiz_answers) return { submittedAt: null, score: null, total: QUIZ.length, passScore: (await getConfig(db)).quiz_pass_score, items: [] };
    const g = gradeQuiz(p.quiz_answers);
    return { submittedAt: p.quiz_submitted_at, score: g.score, total: g.total, passScore: (await getConfig(db)).quiz_pass_score, items: g.items };
  });
  app.post("/admin/drivers/:driverId/review", async (req) => {
    const admin = await requireAdmin(req, db);
    const { driverId } = z16.object({ driverId: z16.uuid() }).parse(req.params);
    const { decision, note } = z16.object({ decision: z16.enum(["approve", "reject"]), note: z16.string().max(300).optional() }).parse(req.body);
    const p = await one(db, `SELECT p.status, p.quiz_score, p.quiz_total, d.external_driver_id FROM reloop.driver_program p JOIN reloop.driver d USING (driver_id)
      WHERE driver_id = $1`, [driverId]);
    if (!p) throw notFound("Kh\xF4ng c\xF3 h\u1ED3 s\u01A1");
    if (p.status !== "pending_review") throw conflict("not_pending", "H\u1ED3 s\u01A1 kh\xF4ng \u1EDF tr\u1EA1ng th\xE1i ch\u1EDD duy\u1EC7t");
    const cfg = await getConfig(db);
    const score = `${p.quiz_score ?? 0}/${p.quiz_total ?? QUIZ.length}`;
    if (decision === "approve" && (p.quiz_score ?? 0) < cfg.quiz_pass_score) {
      throw conflict("quiz_below_pass", `T\xE0i x\u1EBF m\u1EDBi \u0111\xFAng ${score} c\xE2u, c\u1EA7n \xEDt nh\u1EA5t ${cfg.quiz_pass_score}/${p.quiz_total ?? QUIZ.length} m\u1EDBi duy\u1EC7t \u0111\u01B0\u1EE3c. H\xE3y t\u1EEB ch\u1ED1i \u0111\u1EC3 t\xE0i x\u1EBF l\xE0m l\u1EA1i.`);
    }
    if (decision === "reject" && (note?.trim().length ?? 0) < 3) throw unprocessable("note_required", "H\xE3y ghi l\xFD do t\u1EEB ch\u1ED1i \u0111\u1EC3 t\xE0i x\u1EBF bi\u1EBFt c\u1EA7n l\xE0m g\xEC");
    const reviewed = await db.query(
      `UPDATE reloop.driver_program SET status = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now(), review_note = $5,
        cert_expires_at = CASE WHEN $2 = 'active' THEN now() + make_interval(days => $4) END WHERE driver_id = $1 AND status = 'pending_review'`,
      [driverId, decision === "approve" ? "active" : "rejected", admin.admin_id, cfg.cert_valid_days, decision === "reject" ? note.trim() : null]
    );
    if (!reviewed.rowCount) throw conflict("not_pending", "Hồ sơ không còn ở trạng thái chờ duyệt");
    await audit(db, `admin:${admin.admin_id}`, `driver.${decision === "approve" ? "approved" : "rejected"}`, "driver_program", driverId, { note, score }, admin.admin_id);
    await notify(
      p.external_driver_id,
      decision === "approve" ? "\u0110\xE3 duy\u1EC7t tham gia ReLoop" : "H\u1ED3 s\u01A1 ReLoop ch\u01B0a \u0111\u01B0\u1EE3c duy\u1EC7t",
      decision === "approve" ? `B\xE0i ki\u1EC3m tra an to\xE0n \u0111\xFAng ${score} c\xE2u. Anh/ch\u1ECB g\u1EEDi y\xEAu c\u1EA7u c\u1EA5p t\xFAi tem trong ReLoop r\u1ED3i b\u1EADt nh\u1EADn pin trong ca.` : `B\xE0i ki\u1EC3m tra \u0111\xFAng ${score} c\xE2u. ${note.trim()} M\u1EDF ReLoop \u2192 L\xE0m l\u1EA1i b\xE0i ki\u1EC3m tra.`
    );
    return { driverId, status: decision === "approve" ? "active" : "rejected" };
  });
  app.post("/admin/tag-batches", async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const body = z16.object({ driverId: z16.uuid(), count: z16.number().int().min(1).max(50), issuePoint: z16.string().min(2) }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const d = await one(tx, "SELECT driver_id FROM reloop.driver WHERE driver_id = $1", [body.driverId]);
      if (!d) throw notFound("Kh\xF4ng t\xECm th\u1EA5y t\xE0i x\u1EBF");
      const b = await issueBatch(tx, body.driverId, body.count, body.issuePoint, admin.admin_id);
      return { batchCode: b.batchCode, issuedAt: b.issuedAt, qrCodes: b.qrCodes };
    });
    reply.code(201);
    return out;
  });
  app.get("/admin/bag-requests", async (req) => {
    await requireAdmin(req, db);
    const { status } = z16.object({ status: z16.enum(["pending", "ready", "collected", "rejected", "all"]).default("pending") }).parse(req.query);
    const counts = await many(db, `SELECT status, count(*)::int AS n FROM reloop.bag_request GROUP BY status`);
    return {
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      requests: await listBagRequests(db, status === "all" ? "true" : "r.status = $1", status === "all" ? [] : [status], 100),
      points: await issuePoints(db)
    };
  });
  app.post("/admin/bag-requests/:id/approve", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const body = z16.object({ quantity: z16.number().int().min(1).max(50).optional(), readyDays: z16.number().int().min(1).max(14).default(3) }).parse(req.body ?? {});
    const out = await withTx(db, async (tx) => {
      const r = await one(tx, `SELECT r.*, p.name AS point_name, p.address, d.external_driver_id FROM reloop.bag_request r JOIN reloop.issue_point p USING (point_id)
        JOIN reloop.driver d ON d.driver_id = r.driver_id WHERE r.request_id = $1 FOR UPDATE OF r`, [id]);
      if (!r) throw notFound("Kh\xF4ng t\xECm th\u1EA5y y\xEAu c\u1EA7u");
      if (r.status !== "pending") throw conflict("not_pending", "Y\xEAu c\u1EA7u kh\xF4ng c\xF2n ch\u1EDD duy\u1EC7t");
      const qty = body.quantity ?? r.quantity;
      const b = await issueBatch(tx, r.driver_id, qty, r.point_name, admin.admin_id);
      await tx.query(`UPDATE reloop.bag_request SET status = 'ready', approved_qty = $2, batch_id = $3, reviewed_at = now(), reviewed_by = $4,
        ready_until = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + $5::int WHERE request_id = $1`, [id, qty, b.batchId, admin.admin_id, body.readyDays]);
      await audit(tx, `admin:${admin.admin_id}`, "bag_request.approved", "bag_request", id, { quantity: qty, batchCode: b.batchCode }, admin.admin_id);
      return { r, qty, b };
    });
    await notify(
      out.r.external_driver_id,
      "T\xFAi tem \u0111\xE3 s\u1EB5n s\xE0ng",
      `${out.qty} t\xFAi (l\xF4 ${out.b.batchCode}) ch\u1EDD anh/ch\u1ECB t\u1EA1i ${out.r.point_name}, ${out.r.address}. M\u1EDF ReLoop \u0111\u1EC3 xem \u0111\u01B0\u1EDDng \u0111i v\xE0 k\xEDch ho\u1EA1t t\xFAi.`,
      { kind: "bag_ready", requestId: id }
    );
    return { request: await getBagRequest(db, id), batchCode: out.b.batchCode };
  });
  app.post("/admin/bag-requests/:id/reject", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const { reason } = z16.object({ reason: z16.string().trim().min(3, "Ghi l\xFD do t\u1EEB ch\u1ED1i").max(200) }).parse(req.body);
    const r = await one(db, `UPDATE reloop.bag_request r SET status = 'rejected', reject_reason = $2, reviewed_at = now(), reviewed_by = $3
      FROM reloop.driver d WHERE r.request_id = $1 AND r.status = 'pending' AND d.driver_id = r.driver_id RETURNING d.external_driver_id, r.code`, [id, reason, admin.admin_id]);
    if (!r) throw conflict("not_pending", "Y\xEAu c\u1EA7u kh\xF4ng c\xF2n ch\u1EDD duy\u1EC7t");
    await audit(db, `admin:${admin.admin_id}`, "bag_request.rejected", "bag_request", id, { reason }, admin.admin_id);
    await notify(r.external_driver_id, "Y\xEAu c\u1EA7u c\u1EA5p t\xFAi ch\u01B0a \u0111\u01B0\u1EE3c duy\u1EC7t", `${r.code}: ${reason}`, { kind: "bag_rejected", requestId: id });
    return getBagRequest(db, id);
  });
  app.post("/admin/bag-requests/:id/handed", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.bag_request SET status = 'collected', collected_at = now() WHERE request_id = $1 AND status = 'ready'`, [id]);
    if (!r.rowCount) throw conflict("not_ready", "Y\xEAu c\u1EA7u ch\u01B0a \u1EDF b\u01B0\u1EDBc ch\u1EDD \u0111\u1EBFn l\u1EA5y");
    await audit(db, `admin:${admin.admin_id}`, "bag_request.handed", "bag_request", id, {}, admin.admin_id);
    return getBagRequest(db, id);
  });
  app.get("/admin/tag-batches", async (req) => {
    await requireAdmin(req, db);
    return { batches: await many(db, `SELECT b.code, b.issue_point AS "issuePoint", b.issued_at AS "issuedAt", d.external_driver_id AS "externalDriverId", d.driver_id AS "driverId",
        count(t.*)::int AS total, count(t.*) FILTER (WHERE t.status = 'empty')::int AS empty, count(t.*) FILTER (WHERE t.status = 'issued')::int AS issued
      FROM reloop.tag_batch b JOIN reloop.driver d USING (driver_id) LEFT JOIN reloop.qr_tag t ON t.batch_id = b.batch_id GROUP BY b.batch_id, d.driver_id ORDER BY b.issued_at DESC LIMIT 100`) };
  });
  app.get("/admin/tag-batches/:code/print", async (req) => {
    await requireAdmin(req, db);
    const { code } = z16.object({ code: z16.string() }).parse(req.params);
    const rows = await many(db, `SELECT t.qr_code FROM reloop.qr_tag t JOIN reloop.tag_batch b USING (batch_id) WHERE b.code = $1 ORDER BY t.qr_code`, [code]);
    if (!rows.length) throw notFound("Kh\xF4ng c\xF3 l\xF4 n\xE0y");
    return { batchCode: code, qrCodes: rows.map((r) => r.qr_code) };
  });
  const TAG_STATUS = { issued: "Ch\u01B0a k\xEDch ho\u1EA1t", empty: "T\xFAi tr\u1ED1ng", assigned: "\u0110ang ch\u1EE9a pin", used: "\u0110\xE3 d\xF9ng \xB7 v\xF4 hi\u1EC7u", disabled: "\u0110\xE3 v\xF4 hi\u1EC7u", reported: "T\xE0i x\u1EBF b\xE1o l\u1ED7i \xB7 ch\u1EDD xem" };
  app.get("/admin/tags", async (req) => {
    await requireAdmin(req, db);
    const { q, status } = z16.object({ q: z16.string().default(""), status: z16.string().optional() }).parse(req.query);
    const rows = await many(db, `SELECT t.*, b.code AS batch_code, d.external_driver_id, s.code AS submission_code FROM reloop.qr_tag t
      LEFT JOIN reloop.tag_batch b ON b.batch_id = t.batch_id JOIN reloop.driver d ON d.driver_id = t.driver_id LEFT JOIN reloop.battery_submission s ON s.submission_id = t.submission_id
      WHERE (t.qr_code ILIKE $1 OR b.code ILIKE $1) AND ($2::text IS NULL OR t.status = $2) ORDER BY t.reported_at DESC NULLS LAST, t.qr_code LIMIT 200`, [`%${q}%`, status ?? null]);
    return { tags: rows.map((t) => ({
      qrCode: t.qr_code,
      batchCode: t.batch_code,
      externalDriverId: t.external_driver_id,
      status: t.status,
      statusLabel: TAG_STATUS[t.status],
      submissionCode: t.submission_code,
      disabledReason: t.disabled_reason,
      reportedReason: t.reported_reason,
      reportedAt: t.reported_at,
      hasPhoto: !!t.reported_photo,
      activatedAt: t.activated_at,
      receivedAt: t.received_at
    })) };
  });
  app.get("/admin/tags/:qr/photo", async (req, reply) => {
    await requireAdmin(req, db);
    const { qr } = z16.object({ qr: z16.string() }).parse(req.params);
    const t = await one(db, "SELECT reported_photo FROM reloop.qr_tag WHERE qr_code = $1", [qr]);
    if (!t?.reported_photo) throw notFound("Kh\xF4ng c\xF3 \u1EA3nh");
    reply.type("image/jpeg");
    return readEncrypted(t.reported_photo);
  });
  app.post("/admin/tags/:qr/disable", async (req) => {
    const admin = await requireAdmin(req, db);
    const { qr } = z16.object({ qr: z16.string() }).parse(req.params);
    const { reason } = z16.object({ reason: z16.string().min(2).max(200) }).parse(req.body);
    const t = await one(db, "SELECT status FROM reloop.qr_tag WHERE qr_code = $1", [qr]);
    if (!t) throw notFound("Kh\xF4ng c\xF3 m\xE3 tem n\xE0y");
    if (t.status === "assigned") throw conflict("tag_in_use", "Tem \u0111ang ch\u1EE9a pin c\u1EE7a m\u1ED9t l\u01B0\u1EE3t g\u1EEDi, kh\xF4ng v\xF4 hi\u1EC7u \u0111\u01B0\u1EE3c");
    await db.query(`UPDATE reloop.qr_tag SET status = 'disabled', disabled_reason = $2 WHERE qr_code = $1`, [qr, reason]);
    await audit(db, `admin:${admin.admin_id}`, "tag.disabled", "qr_tag", qr, { reason }, admin.admin_id);
    return { qrCode: qr, status: "disabled" };
  });
  app.post("/admin/tags/:qr/review", async (req) => {
    const admin = await requireAdmin(req, db);
    const { qr } = z16.object({ qr: z16.string() }).parse(req.params);
    const { decision } = z16.object({ decision: z16.enum(["unlock", "disable"]) }).parse(req.body);
    const t = await one(db, "SELECT * FROM reloop.qr_tag WHERE qr_code = $1", [qr]);
    if (!t || t.status !== "reported") throw conflict("not_reported", "Tem kh\xF4ng \u1EDF tr\u1EA1ng th\xE1i b\xE1o l\u1ED7i");
    if (decision === "unlock") await db.query(`UPDATE reloop.qr_tag SET status = coalesce(status_before_report, 'empty') WHERE qr_tag_id = $1`, [t.qr_tag_id]);
    else await db.query(`UPDATE reloop.qr_tag SET status = 'disabled', disabled_reason = 'unreadable' WHERE qr_tag_id = $1`, [t.qr_tag_id]);
    await audit(db, `admin:${admin.admin_id}`, `tag.report_${decision}`, "qr_tag", qr, {}, admin.admin_id);
    return { qrCode: qr, status: decision === "unlock" ? t.status_before_report ?? "empty" : "disabled" };
  });
  app.get("/admin/submissions", async (req) => {
    await requireAdmin(req, db);
    const { status, q } = z16.object({ status: z16.string().optional(), q: z16.string().default("") }).parse(req.query);
    const rows = await many(db, `SELECT s.*, t.qr_code, d.external_driver_id, b.name AS bin_name FROM reloop.battery_submission s
      LEFT JOIN reloop.qr_tag t ON t.submission_id = s.submission_id LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id LEFT JOIN reloop.bin b ON b.bin_id = s.bin_id
      WHERE ($1::text IS NULL OR s.status = $1) AND (s.code ILIKE $2 OR coalesce(t.qr_code,'') ILIKE $2) ORDER BY s.updated_at DESC LIMIT 200`, [status ?? null, `%${q}%`]);
    const counts = await many(db, `SELECT status, count(*)::int AS n FROM reloop.battery_submission GROUP BY status`);
    return { counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), submissions: rows.map((s) => ({
      id: s.submission_id,
      code: s.code,
      status: s.status,
      statusLabel: STATUS_LABEL[s.status],
      qrCode: s.qr_code,
      externalDriverId: s.external_driver_id,
      estimatedGrams: s.estimated_grams,
      measuredGrams: s.measured_grams,
      reconcile: s.reconcile_result,
      reconcileLabel: s.reconcile_result ? RECONCILE_LABEL[s.reconcile_result] : null,
      deviationPct: s.deviation_pct,
      binName: s.bin_name,
      flagged: s.flagged,
      createdAt: s.created_at,
      updatedAt: s.updated_at
    })) };
  });
  app.get("/admin/submissions/:code/trace", async (req) => {
    await requireAdmin(req, db);
    const { code } = z16.object({ code: z16.string() }).parse(req.params);
    const s = await loadSubmission(db, "s.code = $1", [code]);
    if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
    const events = await many(db, `SELECT created_at AS at, actor, action, detail FROM reloop.audit_log
      WHERE (target_table = 'battery_submission' AND target_id = $1) OR (detail->>'submissionId' = $1) ORDER BY created_at, log_id`, [s.id]);
    const scans = await many(db, `SELECT scanned_at AS at, received_at AS "receivedAt", qr_code AS "qrCode", offline, manual, result, reason
      FROM reloop.scan_event WHERE submission_id = $1 ORDER BY scanned_at`, [s.id]);
    const commands = await many(db, `SELECT code, bin_id AS "binId", slot, status, sent_at AS "sentAt", acked_at AS "ackedAt", weighed_at AS "weighedAt" FROM reloop.bin_command WHERE submission_id = $1 ORDER BY sent_at`, [s.id]);
    const weights = await many(db, `SELECT w.message_id AS "messageId", w.grams, w.measured_at AS "measuredAt", w.result, w.reason FROM reloop.weigh_message w
      JOIN reloop.bin_command c ON c.code = w.command_code WHERE c.submission_id = $1 ORDER BY w.received_at`, [s.id]);
    const doc = await one(db, 'SELECT code, payload, created_at AS "createdAt" FROM reloop.handover_doc WHERE submission_id = $1', [s.id]);
    const points = await many(db, `SELECT delta, kind, ref_key AS "refKey", created_at AS at FROM reloop.point_entry WHERE submission_id = $1 ORDER BY created_at`, [s.id]);
    const rewards = await many(db, `SELECT e.amount, e.kind, e.created_at AS at, p.code AS "payoutCode", p.status AS "payoutStatus" FROM reloop.reward_entry e
      LEFT JOIN reloop.payout_batch p USING (payout_id) WHERE e.submission_id = $1`, [s.id]);
    const hold = await one(db, `SELECT customer_points AS points, driver_reward AS reward, reason, status, resolution_note AS note FROM reloop.reward_hold WHERE submission_id = $1`, [s.id]);
    const complaints = await many(db, `SELECT code, status, reason FROM reloop.complaint WHERE submission_id = $1`, [s.id]);
    const alerts = await many(db, `SELECT code, rule, score, status FROM reloop.fraud_alert WHERE $1 = ANY(submission_ids)`, [s.id]);
    return { submission: s, events, scans, commands, weights, document: doc, points, rewards, hold, complaints, alerts };
  });
  app.post("/admin/holds/:submissionId/resolve", async (req) => {
    const admin = await requireAdmin(req, db);
    const { submissionId } = z16.object({ submissionId: z16.uuid() }).parse(req.params);
    const { decision, note } = z16.object({ decision: z16.enum(["release", "cancel"]), note: z16.string().min(2).max(300) }).parse(req.body);
    const r = await withTx(db, async (tx) => decision === "release" ? releaseHold(tx, submissionId, admin.admin_id, note) : (await cancelHold(tx, submissionId, admin.admin_id, note), null));
    if (r) {
      const ids = await one(db, `SELECT c.external_customer_id, d.external_driver_id, s.code FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id)
        LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id WHERE s.submission_id = $1`, [submissionId]);
      await notify(ids.external_customer_id, `+${r.points} \u0111i\u1EC3m Eco`, `L\u01B0\u1EE3t ${ids.code} \u0111\xE3 \u0111\u01B0\u1EE3c duy\u1EC7t, \u0111i\u1EC3m v\xE0o v\xED.`, { submissionId });
      if (ids.external_driver_id) await notify(ids.external_driver_id, `+${r.reward.toLocaleString("vi-VN")}\u0111 th\u01B0\u1EDFng ReLoop`, `L\u01B0\u1EE3t ${ids.code} \u0111\xE3 \u0111\u01B0\u1EE3c duy\u1EC7t.`, { submissionId });
    }
    return { submissionId, decision };
  });
  app.get("/admin/incidents", async (req) => {
    await requireAdmin(req, db);
    return { incidents: await many(db, `SELECT i.incident_id AS id, i.incident_type AS type, i.status, i.reported_at AS "reportedAt", i.lat, i.lng, (i.photo_file IS NOT NULL) AS "hasPhoto",
        s.code AS "submissionCode", t.qr_code AS "qrCode", d.external_driver_id AS "externalDriverId"
      FROM reloop.battery_incident i LEFT JOIN reloop.battery_submission s USING (submission_id) LEFT JOIN reloop.qr_tag t ON t.submission_id = i.submission_id
      JOIN reloop.driver d ON d.driver_id = i.driver_id ORDER BY i.reported_at DESC LIMIT 100`) };
  });
  app.get("/admin/incidents/:id/photo", async (req, reply) => {
    await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const i = await one(db, "SELECT photo_file FROM reloop.battery_incident WHERE incident_id = $1", [id]);
    if (!i?.photo_file) throw notFound("Kh\xF4ng c\xF3 \u1EA3nh");
    reply.type("image/jpeg");
    return readEncrypted(i.photo_file);
  });
  app.post("/admin/incidents/:id/resolve", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    await db.query(`UPDATE reloop.battery_incident SET status = 'resolved' WHERE incident_id = $1`, [id]);
    await audit(db, `admin:${admin.admin_id}`, "incident.resolved", "battery_incident", id, {}, admin.admin_id);
    return { id, status: "resolved" };
  });
  const binBody = z16.object({
    binId: z16.string().regex(/^BIN-[A-Z0-9]{2,10}$/),
    name: z16.string().min(3).max(120),
    qrCode: z16.string().min(3).max(60),
    lat: z16.number().min(-90).max(90),
    lng: z16.number().min(-180).max(180),
    openFrom: z16.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    openTo: z16.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    capacityKg: z16.number().positive().max(500),
    compartments: z16.array(z16.object({ slot: z16.number().int().min(1).max(8), group: z16.string().min(1).max(10) })).min(1).max(8)
  });
  app.get("/admin/bins", async (req) => {
    await requireAdmin(req, db);
    const cfg = await getConfig(db);
    const rows = await many(db, `SELECT b.*, (SELECT json_agg(json_build_object('slot', c.slot, 'group', c.bin_group) ORDER BY c.slot) FROM reloop.bin_compartment c WHERE c.bin_id = b.bin_id) AS compartments,
      (SELECT row_to_json(x) FROM (SELECT removed_grams AS "removedGrams", collector, cleaned_at AS "cleanedAt" FROM reloop.bin_cleaning WHERE bin_id = b.bin_id ORDER BY cleaned_at DESC LIMIT 1) x) AS last_cleaning
      FROM reloop.bin b WHERE b.bin_id <> 'BIN-MON' ORDER BY b.status, b.bin_id`);
    const bins = rows.map((b) => ({ ...binDto(b), compartments: b.compartments ?? [], lastCleaning: b.last_cleaning }));
    const open = await listOrders(db, `o.status IN ('sent','accepted')`, []);
    const orderOf = (id) => open.find((o) => o.bin.id === id) ?? null;
    const alerts = bins.filter((b) => b.status === "active" && b.fillPct >= cfg.bin_near_full_pct).map((b) => {
      const o = orderOf(b.binId);
      const tail = o ? ` L\u1EC7nh ${o.code} \u2192 ${o.collector.name}: ${o.statusLabel.toLowerCase()}.` : ' Ch\u01B0a c\xF3 l\u1EC7nh thu gom: b\u1EA5m "B\xE1o thu gom".';
      return {
        binId: b.binId,
        name: b.name,
        fillPct: b.fillPct,
        hidden: b.hidden,
        hasOrder: !!o,
        message: (b.fillPct >= 100 ? `${b.name} \u0111\u1EA7y ${b.fillPct}%, \u0111ang t\u1EA1m \u1EA9n kh\u1ECFi g\u1EE3i \xFD cho t\xE0i x\u1EBF.` : `${b.name} \u0111\xE3 \u0111\u1EA7y ${b.fillPct}%.`) + tail
      };
    });
    return { bins: bins.map((b) => ({ ...b, openOrder: orderOf(b.binId) })), alerts, nearFullPct: cfg.bin_near_full_pct };
  });
  app.post("/admin/bins", async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const b = binBody.parse(req.body);
    const secret = randomBytes4(24).toString("hex");
    await withTx(db, async (tx) => {
      const ex = await one(tx, "SELECT 1 FROM reloop.bin WHERE bin_id = $1 OR qr_code = $2", [b.binId, b.qrCode]);
      if (ex) throw conflict("duplicate_bin", "M\xE3 th\xF9ng ho\u1EB7c m\xE3 QR \u0111\xE3 t\u1ED3n t\u1EA1i");
      await tx.query(
        `INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, open_from, open_to, capacity_grams, device_secret) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [b.binId, b.qrCode, b.name, b.lat, b.lng, b.openFrom ?? null, b.openTo ?? null, Math.round(b.capacityKg * 1e3), secret]
      );
      for (const c of b.compartments) await tx.query("INSERT INTO reloop.bin_compartment VALUES ($1,$2,$3)", [b.binId, c.slot, c.group]);
      await audit(tx, `admin:${admin.admin_id}`, "bin.created", "bin", b.binId, { name: b.name }, admin.admin_id);
    });
    reply.code(201);
    return { binId: b.binId, deviceSecret: secret };
  });
  app.patch("/admin/bins/:id", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.string() }).parse(req.params);
    const b = binBody.omit({ binId: true }).partial().parse(req.body);
    await withTx(db, async (tx) => {
      const cur = await one(tx, "SELECT * FROM reloop.bin WHERE bin_id = $1 FOR UPDATE", [id]);
      if (!cur) throw notFound("Kh\xF4ng c\xF3 th\xF9ng");
      await tx.query(
        `UPDATE reloop.bin SET name = coalesce($2,name), qr_code = coalesce($3,qr_code), lat = coalesce($4,lat), lng = coalesce($5,lng),
        open_from = CASE WHEN $6 THEN $7::time ELSE open_from END, open_to = CASE WHEN $6 THEN $8::time ELSE open_to END,
        capacity_grams = coalesce($9, capacity_grams), hidden = (fill_grams >= coalesce($9, capacity_grams)), updated_at = now() WHERE bin_id = $1`,
        [id, b.name ?? null, b.qrCode ?? null, b.lat ?? null, b.lng ?? null, b.openFrom !== void 0, b.openFrom ?? null, b.openTo ?? null, b.capacityKg ? Math.round(b.capacityKg * 1e3) : null]
      );
      if (b.compartments) {
        await tx.query("DELETE FROM reloop.bin_compartment WHERE bin_id = $1", [id]);
        for (const c of b.compartments) await tx.query("INSERT INTO reloop.bin_compartment VALUES ($1,$2,$3)", [id, c.slot, c.group]);
      }
      await audit(tx, `admin:${admin.admin_id}`, "bin.updated", "bin", id, { fields: Object.keys(b) }, admin.admin_id);
    });
    return { binId: id, updated: true };
  });
  app.post("/admin/bins/:id/remove", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.string() }).parse(req.params);
    const r = await one(db, `UPDATE reloop.bin SET status = 'removed', hidden = true, updated_at = now() WHERE bin_id = $1 RETURNING bin_id`, [id]);
    if (!r) throw notFound("Kh\xF4ng c\xF3 th\xF9ng");
    await audit(db, `admin:${admin.admin_id}`, "bin.removed", "bin", id, {}, admin.admin_id);
    return { binId: id, status: "removed" };
  });
  app.get("/admin/collectors", async (req) => {
    await requireAdmin(req, db);
    return { collectors: await many(db, `SELECT collector_id AS id, name, phone, email, areas, active FROM reloop.collector ORDER BY collector_id`) };
  });
  app.get("/admin/collection-orders", async (req) => {
    await requireAdmin(req, db);
    const { status } = z16.object({ status: z16.enum(["open", "collected", "cancelled", "all"]).default("open") }).parse(req.query);
    const where = status === "open" ? `o.status IN ('sent','accepted')` : status === "all" ? "true" : "o.status = $1";
    return { orders: await listOrders(db, where, ["open", "all"].includes(status) ? [] : [status]) };
  });
  app.post("/admin/bins/:id/collection-orders", async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.string() }).parse(req.params);
    const b = z16.object({ collectorId: z16.string().optional(), note: z16.string().max(200).optional() }).parse(req.body ?? {});
    if (!await one(db, `SELECT 1 FROM reloop.bin WHERE bin_id = $1 AND status = 'active'`, [id])) throw notFound("Kh\xF4ng c\xF3 th\xF9ng");
    const r = await createOrder(db, id, { trigger: "admin", collectorId: b.collectorId, note: b.note?.trim() || void 0, adminId: admin.admin_id });
    if (!r.orderId) throw unprocessable("no_collector", "Ch\u01B0a c\xF3 \u0111\u01A1n v\u1ECB thu gom n\xE0o \u0111ang ho\u1EA1t \u0111\u1ED9ng");
    if (!r.created) throw conflict("order_open", "Th\xF9ng n\xE0y \u0111\xE3 c\xF3 l\u1EC7nh thu gom \u0111ang m\u1EDF");
    reply.code(201);
    return getOrder(db, r.orderId);
  });
  app.post("/admin/collection-orders/:id/cancel", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.collection_order SET status = 'cancelled' WHERE order_id = $1 AND status IN ('sent','accepted')`, [id]);
    if (!r.rowCount) throw conflict("not_open", "L\u1EC7nh kh\xF4ng c\xF2n m\u1EDF");
    await audit(db, `admin:${admin.admin_id}`, "collection.cancelled", "collection_order", id, {}, admin.admin_id);
    return getOrder(db, id);
  });
  app.get("/admin/collector/orders", async (req) => {
    const me = await requireAdmin(req, db, { collector: "only" });
    const c = await one(db, "SELECT collector_id AS id, name, phone FROM reloop.collector WHERE collector_id = $1", [me.collector_id]);
    return {
      collector: c,
      open: await listOrders(db, `o.collector_id = $1 AND o.status IN ('sent','accepted')`, [me.collector_id]),
      done: await listOrders(db, `o.collector_id = $1 AND o.status = 'collected'`, [me.collector_id], 20)
    };
  });
  app.post("/admin/collector/orders/:id/accept", async (req) => {
    const me = await requireAdmin(req, db, { collector: "only" });
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const r = await db.query(`UPDATE reloop.collection_order SET status = 'accepted', accepted_at = now() WHERE order_id = $1 AND collector_id = $2 AND status = 'sent'`, [id, me.collector_id]);
    if (!r.rowCount) throw conflict("not_sent", "L\u1EC7nh kh\xF4ng c\xF2n \u1EDF b\u01B0\u1EDBc ch\u1EDD nh\u1EADn");
    await audit(db, `collector:${me.collector_id}`, "collection.accepted", "collection_order", id, {}, me.admin_id);
    return getOrder(db, id);
  });
  app.post("/admin/collector/orders/:id/collect", async (req) => {
    const me = await requireAdmin(req, db, { collector: "only" });
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const b = z16.object({ binQr: z16.string().trim().min(3), removedKg: z16.number().min(0.001, "Nhập khối lượng thu gom từ 0,001 kg").max(1e3) }).parse(req.body);
    await withTx(db, async (tx) => {
      const o = await one(tx, `SELECT o.*, b.qr_code, b.fill_grams, c.name AS collector_name FROM reloop.collection_order o JOIN reloop.bin b USING (bin_id)
        JOIN reloop.collector c USING (collector_id) WHERE o.order_id = $1 AND o.collector_id = $2 FOR UPDATE OF o, b`, [id, me.collector_id]);
      if (!o) throw notFound("Kh\xF4ng c\xF3 l\u1EC7nh n\xE0y");
      if (!["sent", "accepted"].includes(o.status)) throw conflict("not_open", "L\u1EC7nh \u0111\xE3 \u0111\xF3ng");
      if (b.binQr.toUpperCase() !== String(o.qr_code).toUpperCase()) throw unprocessable("wrong_bin", `M\xE3 th\xF9ng kh\xF4ng kh\u1EDBp l\u1EC7nh ${o.code}`);
      const cl = await one(
        tx,
        `INSERT INTO reloop.bin_cleaning (bin_id, removed_grams, fill_before, collector, admin_id) VALUES ($1,$2,$3,$4,$5) RETURNING cleaning_id, cleaned_at`,
        [o.bin_id, Math.round(b.removedKg * 1e3), o.fill_grams, o.collector_name, me.admin_id]
      );
      await tx.query(`UPDATE reloop.bin SET fill_grams = 0, hidden = false, last_cleaned_at = $2, updated_at = now() WHERE bin_id = $1`, [o.bin_id, cl.cleaned_at]);
      await tx.query(`UPDATE reloop.collection_order SET status = 'collected', collected_at = now(), collected_grams = $2, cleaning_id = $3, accepted_at = coalesce(accepted_at, now())
        WHERE order_id = $1`, [id, Math.round(b.removedKg * 1e3), cl.cleaning_id]);
      await audit(tx, `collector:${me.collector_id}`, "bin.cleaned", "bin", o.bin_id, { removedGrams: Math.round(b.removedKg * 1e3), fillBefore: o.fill_grams, order: o.code }, me.admin_id);
    });
    return getOrder(db, id);
  });
  app.post("/admin/bins/:id/cleanings", async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.string() }).parse(req.params);
    const b = z16.object({ removedKg: z16.number().min(0.001, "Nhập khối lượng thu gom từ 0,001 kg").max(1e3), collector: z16.string().max(120).optional() }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const bin = await one(tx, "SELECT * FROM reloop.bin WHERE bin_id = $1 FOR UPDATE", [id]);
      if (!bin) throw notFound("Kh\xF4ng c\xF3 th\xF9ng");
      const c = await one(
        tx,
        `INSERT INTO reloop.bin_cleaning (bin_id, removed_grams, fill_before, collector, admin_id) VALUES ($1,$2,$3,$4,$5) RETURNING cleaning_id, cleaned_at`,
        [id, Math.round(b.removedKg * 1e3), bin.fill_grams, b.collector ?? null, admin.admin_id]
      );
      await tx.query(`UPDATE reloop.bin SET fill_grams = 0, hidden = false, last_cleaned_at = $2, updated_at = now() WHERE bin_id = $1`, [id, c.cleaned_at]);
      await audit(tx, `admin:${admin.admin_id}`, "bin.cleaned", "bin", id, { removedGrams: Math.round(b.removedKg * 1e3), fillBefore: bin.fill_grams }, admin.admin_id);
      await tx.query(`UPDATE reloop.collection_order SET status = 'collected', collected_at = now(), collected_grams = $2, cleaning_id = $3
        WHERE bin_id = $1 AND status IN ('sent','accepted')`, [id, Math.round(b.removedKg * 1e3), c.cleaning_id]);
      return { cleaningId: c.cleaning_id, cleanedAt: c.cleaned_at, fillBefore: bin.fill_grams, fillPct: 0 };
    });
    reply.code(201);
    return out;
  });
  const configSchema = z16.object({
    max_batteries_per_submission: z16.number().int().min(1).max(200),
    max_vehicle_grams: z16.number().int().min(100).max(5e4),
    tag_hold_hours: z16.number().int().min(1).max(168),
    quiz_pass_score: z16.number().int().min(1).max(10),
    cert_valid_days: z16.number().int().min(30).max(1095),
    bin_scan_radius_m: z16.number().int().min(10).max(1e3),
    weigh_match_pct: z16.number().min(1).max(100),
    weigh_review_pct: z16.number().min(1).max(200),
    bin_near_full_pct: z16.number().int().min(50).max(100),
    max_submissions_per_month: z16.number().int().min(1).max(100),
    max_points_per_month: z16.number().int().min(100).max(1e6),
    bin_ack_timeout_s: z16.number().int().min(2).max(60),
    terms_version: z16.string().min(2).max(40)
  }).partial().strict();
  app.get("/admin/config", async (req) => {
    await requireAdmin(req, db);
    const ver = await one(db, `SELECT v.version, v.created_at, a.email FROM reloop.config_version v LEFT JOIN reloop.admin a USING (admin_id) ORDER BY version DESC LIMIT 1`);
    return {
      config: await getConfig(db),
      batteryTypes: await many(db, `SELECT battery_type_id AS id, type_name AS name, unit_weight AS "unitWeight", bin_group AS "binGroup", accepted FROM reloop.battery_type ORDER BY accepted DESC, unit_weight DESC`),
      pointRule: await one(db, `SELECT rule_id AS id, points_per_gram AS "pointsPerGram", reward_per_gram AS "rewardPerGram", effective_from AS "effectiveFrom" FROM reloop.point_rule
        WHERE current_date BETWEEN effective_from AND effective_to ORDER BY effective_from DESC LIMIT 1`),
      version: ver ? { version: ver.version, savedAt: ver.created_at, by: ver.email } : null
    };
  });
  app.put("/admin/config", async (req) => {
    const admin = await requireAdmin(req, db);
    const body = configSchema.parse(req.body);
    const merged = { ...await getConfig(db), ...body };
    if (merged.weigh_review_pct <= merged.weigh_match_pct) throw unprocessable("invalid_threshold", 'Ng\u01B0\u1EE1ng "ch\u1EDD xem x\xE9t" ph\u1EA3i l\u1EDBn h\u01A1n ng\u01B0\u1EE1ng "kh\u1EDBp"');
    const v = await withTx(db, async (tx) => {
      for (const [k, val] of Object.entries(body)) await tx.query(`INSERT INTO reloop.config (key, value, updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [k, JSON.stringify(val)]);
      const n = await one(tx, "SELECT coalesce(max(version),0)::int + 1 AS v FROM reloop.config_version");
      await tx.query("INSERT INTO reloop.config_version (version, snapshot, admin_id) VALUES ($1,$2,$3)", [n.v, JSON.stringify(await getConfig(tx)), admin.admin_id]);
      await audit(tx, `admin:${admin.admin_id}`, "config.saved", "config", `v${n.v}`, { changed: Object.keys(body) }, admin.admin_id);
      return n.v;
    });
    return { version: v, message: `\u0110\xE3 l\u01B0u phi\xEAn b\u1EA3n c\u1EA5u h\xECnh v${v} \xB7 \xE1p d\u1EE5ng cho l\u01B0\u1EE3t g\u1EEDi m\u1EDBi` };
  });
  const typeBody = z16.object({ name: z16.string().min(2).max(60), unitWeight: z16.number().int().min(1).max(5e3), binGroup: z16.string().min(1).max(10), accepted: z16.boolean() });
  app.put("/admin/battery-types/:id", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.string().regex(/^[A-Z0-9_]{2,20}$/) }).parse(req.params);
    const t = typeBody.parse(req.body);
    await db.query(
      `INSERT INTO reloop.battery_type (battery_type_id, type_name, unit_weight, bin_group, accepted) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (battery_type_id) DO UPDATE SET type_name = EXCLUDED.type_name, unit_weight = EXCLUDED.unit_weight, bin_group = EXCLUDED.bin_group, accepted = EXCLUDED.accepted`,
      [id, t.name, t.unitWeight, t.binGroup, t.accepted]
    );
    await audit(db, `admin:${admin.admin_id}`, "battery_type.saved", "battery_type", id, t, admin.admin_id);
    return { id, ...t };
  });
  app.put("/admin/point-rule", async (req) => {
    const admin = await requireAdmin(req, db);
    const r = z16.object({ pointsPerGram: z16.number().min(0).max(100), rewardPerGram: z16.number().min(0).max(1e3) }).parse(req.body);
    const id = `R${Date.now().toString(36).toUpperCase()}`;
    await withTx(db, async (tx) => {
      await tx.query(`UPDATE reloop.point_rule SET effective_to = current_date - 1 WHERE current_date BETWEEN effective_from AND effective_to AND effective_from < current_date`);
      await tx.query(`DELETE FROM reloop.point_rule WHERE effective_from = current_date`);
      await tx.query(`INSERT INTO reloop.point_rule VALUES ($1,'Quy t\u1EAFc c\u1EADp nh\u1EADt',$2,$3,current_date,'2099-12-31')`, [id, r.pointsPerGram, r.rewardPerGram]);
      await audit(tx, `admin:${admin.admin_id}`, "point_rule.saved", "point_rule", id, r, admin.admin_id);
    });
    return { id, ...r };
  });
  app.get('/admin/vouchers', async (req) => {
    await requireAdmin(req, db);
    const rows = await many(db, `SELECT v.*, CASE WHEN v.valid_to < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN 'expired'
        WHEN v.quantity_left = 0 THEN 'sold_out' ELSE v.status END AS effective_status, count(r.*)::int AS redeemed, count(r.*) FILTER (WHERE r.used_at IS NOT NULL)::int AS used,
        count(r.*) FILTER (WHERE r.created_at >= date_trunc('month', now()))::int AS month_redeemed
      FROM reloop.voucher v LEFT JOIN reloop.voucher_redemption r USING (voucher_id) GROUP BY v.voucher_id ORDER BY v.status, v.valid_to`);
    const pts = await one(db, `SELECT coalesce(-sum(delta),0)::int AS p FROM reloop.point_entry WHERE kind = 'redeem'`);
    return {
      stats: { open: rows.filter((v) => v.effective_status === 'open').length, monthRedeemed: rows.reduce((a, v) => a + v.month_redeemed, 0),
        redeemed: rows.reduce((a, v) => a + v.redeemed, 0), used: rows.reduce((a, v) => a + v.used, 0), pointsRedeemed: pts.p },
      vouchers: rows.map((v) => ({ id: v.voucher_id, name: displayLabel(v.name), sponsor: displaySponsor(v.voucher_id, v.sponsor), kind: v.kind, pointsCost: v.points_cost, valueVnd: v.value_vnd,
        quantityTotal: v.quantity_total, quantityLeft: v.quantity_left, redeemed: v.redeemed, used: v.used, validTo: v.valid_to, conditions: displayLabel(v.conditions),
        status: v.effective_status, vehicleScope: v.vehicle_scope, discountPct: v.discount_pct }))
    };
  });
  app.post('/admin/vouchers', async (req, reply) => {
    const admin = await requireAdmin(req, db);
    const v = z16.object({
      name: z16.string().min(3).max(120), sponsor: z16.string().min(2).max(80), kind: z16.enum(['ride_discount', 'partner']),
      pointsCost: z16.number().int().min(1).max(1_000_000), valueVnd: z16.number().int().min(0).max(10_000_000),
      vehicleScope: z16.enum(['all', 'bike', 'car']).default('all'),
      discountPct: z16.number().int().min(1).max(100).nullable().default(null),
      quantity: z16.number().int().min(1).max(1_000_000).nullable(), validTo: z16.iso.date(), conditions: z16.string().max(300).optional()
    }).parse(req.body);
    if (v.kind === 'ride_discount' && v.valueVnd <= 0)
      throw unprocessable('invalid_discount', 'Giá trị giảm hoặc mức trần phải lớn hơn 0 đồng.');
    if (v.kind === 'partner' && (v.discountPct !== null || v.vehicleScope !== 'all'))
      throw unprocessable('invalid_discount', 'Loại xe và tỷ lệ giảm chỉ dành cho voucher chuyến xe.');
    const valid = await one(db, `SELECT $1::date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ok`, [v.validTo]);
    if (!valid?.ok) throw unprocessable('invalid_date', 'Hạn dùng phải từ hôm nay trở đi');
    const id = `V-${randomUUID6().slice(0, 6).toUpperCase()}`;
    await db.query(`INSERT INTO reloop.voucher (voucher_id, name, sponsor, kind, points_cost, value_vnd, quantity_total, quantity_left, valid_to, conditions, vehicle_scope, discount_pct)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11)`, [id, v.name, v.sponsor, v.kind, v.pointsCost, v.valueVnd, v.quantity, v.validTo, v.conditions ?? null, v.vehicleScope, v.discountPct]);
    await audit(db, `admin:${admin.admin_id}`, 'voucher.imported', 'voucher', id, { name: v.name, quantity: v.quantity }, admin.admin_id);
    reply.code(201);
    return { id, ...v };
  });
  app.post("/admin/vouchers/:id/close", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.string() }).parse(req.params);
    await db.query(`UPDATE reloop.voucher SET status = 'closed' WHERE voucher_id = $1`, [id]);
    await audit(db, `admin:${admin.admin_id}`, "voucher.closed", "voucher", id, {}, admin.admin_id);
    return { id, status: "closed" };
  });
  const RULE_LABEL = { weight_mismatch: "L\u1EC7ch c\xE2n l\u1EB7p l\u1EA1i", repeated_pair: "Kh\xE1ch v\xE0 t\xE0i x\u1EBF l\u1EB7p l\u1EA1i", burst_submissions: "Nhi\u1EC1u l\u01B0\u1EE3t g\u1EEDi trong th\u1EDDi gian ng\u1EAFn", false_declaration: "Khai b\xE1o sai nhi\u1EC1u l\u1EA7n" };
  app.get("/admin/fraud-alerts", async (req) => {
    await requireAdmin(req, db);
    const { status } = z16.object({ status: z16.enum(["open", "confirmed", "dismissed"]).optional() }).parse(req.query);
    const rows = await many(db, `SELECT f.*, coalesce(d.external_driver_id, c.external_customer_id) AS external_id,
        (SELECT coalesce(sum(h.customer_points),0)::int FROM reloop.reward_hold h WHERE h.submission_id = ANY(f.submission_ids) AND h.status = 'held') AS held_points,
        (SELECT coalesce(sum(h.driver_reward),0)::int FROM reloop.reward_hold h WHERE h.submission_id = ANY(f.submission_ids) AND h.status = 'held') AS held_reward,
        (SELECT array_agg(code) FROM reloop.battery_submission WHERE submission_id = ANY(f.submission_ids)) AS submission_codes
      FROM reloop.fraud_alert f LEFT JOIN reloop.driver d ON f.subject_type = 'driver' AND d.driver_id = f.subject_id
      LEFT JOIN reloop.customer c ON f.subject_type = 'customer' AND c.customer_id = f.subject_id
      WHERE ($1::text IS NULL OR f.status = $1) ORDER BY f.status = 'open' DESC, f.score DESC, f.created_at DESC LIMIT 100`, [status ?? null]);
    return { alerts: rows.map((a) => ({
      id: a.alert_id,
      code: a.code,
      rule: a.rule,
      ruleLabel: RULE_LABEL[a.rule] ?? a.rule,
      subjectType: a.subject_type,
      subjectId: a.subject_id,
      externalId: a.external_id,
      score: a.score,
      evidence: a.evidence,
      submissionCodes: a.submission_codes ?? [],
      heldPoints: a.held_points,
      heldReward: a.held_reward,
      status: a.status,
      note: a.note,
      lockDays: a.lock_days,
      createdAt: a.created_at,
      resolvedAt: a.resolved_at
    })) };
  });
  app.post("/admin/fraud-alerts/:id/resolve", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const b = z16.object({ decision: z16.enum(["confirm", "dismiss"]), lockDays: z16.number().int().min(0).max(365).default(0), note: z16.string().min(2).max(500) }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const a = await one(tx, "SELECT * FROM reloop.fraud_alert WHERE alert_id = $1 FOR UPDATE", [id]);
      if (!a) throw notFound("Kh\xF4ng c\xF3 c\u1EA3nh b\xE1o");
      if (a.status !== "open") throw conflict("alert_resolved", "C\u1EA3nh b\xE1o \u0111\xE3 \u0111\u01B0\u1EE3c x\u1EED l\xFD");
      let affected = 0;
      for (const sid of a.submission_ids) {
        const h = await one(tx, `SELECT h.status, s.reconcile_result FROM reloop.reward_hold h JOIN reloop.battery_submission s USING (submission_id) WHERE h.submission_id = $1`, [sid]);
        if (!h || h.status !== "held") continue;
        if (b.decision === "confirm") {
          await cancelHold(tx, sid, admin.admin_id, `X\xE1c nh\u1EADn gian l\u1EADn ${a.code}`);
          affected++;
        } else if (h.reconcile_result === "match") {
          await releaseHold(tx, sid, admin.admin_id, `B\xE1c b\u1ECF c\u1EA3nh b\xE1o ${a.code}`);
          affected++;
        }
      }
      if (b.decision === "confirm" && b.lockDays > 0) {
        if (a.subject_type === "driver") await tx.query(`UPDATE reloop.driver SET status = 'locked', locked_until = now() + make_interval(days => $2) WHERE driver_id = $1`, [a.subject_id, b.lockDays]);
        else await tx.query(`UPDATE reloop.customer SET status = 'locked' WHERE customer_id = $1`, [a.subject_id]);
      }
      if (b.decision === "dismiss") await tx.query(`UPDATE reloop.battery_submission SET flagged = false WHERE submission_id = ANY($1)`, [a.submission_ids]);
      await tx.query(
        `UPDATE reloop.fraud_alert SET status = $2, note = $3, lock_days = $4, resolved_by = $5, resolved_at = now() WHERE alert_id = $1`,
        [id, b.decision === "confirm" ? "confirmed" : "dismissed", b.note, b.decision === "confirm" ? b.lockDays : null, admin.admin_id]
      );
      await audit(tx, `admin:${admin.admin_id}`, `fraud.${b.decision}ed`, "fraud_alert", id, { code: a.code, lockDays: b.lockDays, affected }, admin.admin_id);
      return { id, code: a.code, status: b.decision === "confirm" ? "confirmed" : "dismissed", affectedSubmissions: affected };
    });
    return out;
  });
  app.get("/admin/complaints", async (req) => {
    await requireAdmin(req, db);
    const { status } = z16.object({ status: z16.string().optional() }).parse(req.query);
    const rows = await many(db, `SELECT k.*, s.code AS submission_code, s.estimated_grams, s.measured_grams, s.deviation_pct, s.reconcile_result, s.status AS submission_status,
        h.status AS hold_status, h.customer_points AS hold_points, coalesce(c.external_customer_id, d.external_driver_id) AS filer_ext
      FROM reloop.complaint k JOIN reloop.battery_submission s USING (submission_id) LEFT JOIN reloop.reward_hold h ON h.submission_id = s.submission_id
      LEFT JOIN reloop.customer c ON k.filed_by_role = 'customer' AND c.customer_id = k.filed_by_id LEFT JOIN reloop.driver d ON k.filed_by_role = 'driver' AND d.driver_id = k.filed_by_id
      WHERE ($1::text IS NULL OR k.status = $1) ORDER BY k.status IN ('new','processing') DESC, k.created_at DESC LIMIT 100`, [status ?? null]);
    return { complaints: rows.map((k) => ({
      id: k.complaint_id,
      code: k.code,
      submissionId: k.submission_id,
      submissionCode: k.submission_code,
      filedByRole: k.filed_by_role,
      filerExternalId: k.filer_ext,
      reason: k.reason,
      reasonLabel: COMPLAINT_REASON[k.reason],
      description: k.description,
      status: k.status,
      statusLabel: COMPLAINT_STATUS[k.status],
      estimatedGrams: k.estimated_grams,
      measuredGrams: k.measured_grams,
      deviationPct: k.deviation_pct,
      reconcile: k.reconcile_result,
      submissionStatus: k.submission_status,
      hold: k.hold_status ? { status: k.hold_status, points: k.hold_points } : null,
      pointsAdjust: k.points_adjust,
      resolutionNote: k.resolution_note,
      createdAt: k.created_at,
      resolvedAt: k.resolved_at
    })) };
  });
  app.post("/admin/complaints/:id/resolve", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    const b = z16.object({ decision: z16.enum(["accept", "reject"]), pointsAdjust: z16.number().int().min(-1e5).max(1e5).default(0), note: z16.string().min(2).max(500) }).parse(req.body);
    const r = await withTx(db, async (tx) => {
      const k = await one(tx, `SELECT k.*, s.customer_id, s.code AS submission_code, c.external_customer_id, d.external_driver_id FROM reloop.complaint k
        JOIN reloop.battery_submission s USING (submission_id) JOIN reloop.customer c ON c.customer_id = s.customer_id LEFT JOIN reloop.driver d ON d.driver_id = s.assigned_driver_id
        WHERE k.complaint_id = $1 FOR UPDATE OF k`, [id]);
      if (!k) throw notFound("Kh\xF4ng c\xF3 khi\u1EBFu n\u1EA1i");
      if (!["new", "processing"].includes(k.status)) throw conflict("complaint_resolved", "Khi\u1EBFu n\u1EA1i \u0111\xE3 \u0111\u01B0\u1EE3c x\u1EED l\xFD");
      let credited = 0;
      if (b.decision === "accept") {
        const h = await one(tx, `SELECT status FROM reloop.reward_hold WHERE submission_id = $1`, [k.submission_id]);
        if (h?.status === "held") credited += (await releaseHold(tx, k.submission_id, admin.admin_id, `Ch\u1EA5p nh\u1EADn khi\u1EBFu n\u1EA1i ${k.code}`)).points;
        if (b.pointsAdjust) credited += await adjustPoints(tx, k.customer_id, b.pointsAdjust, `complaint:${k.complaint_id}`, k.submission_id, `\u0110i\u1EC1u ch\u1EC9nh theo ${k.code}`);
      }
      await tx.query(
        `UPDATE reloop.complaint SET status = $2, points_adjust = $3, resolution_note = $4, resolved_by = $5, resolved_at = now() WHERE complaint_id = $1`,
        [id, b.decision === "accept" ? "accepted" : "rejected", b.decision === "accept" ? credited : null, b.note, admin.admin_id]
      );
      await audit(tx, `admin:${admin.admin_id}`, `complaint.${b.decision}ed`, "battery_submission", k.submission_id, { submissionId: k.submission_id, complaint: k.code, credited }, admin.admin_id);
      return { k, credited };
    });
    const to = r.k.filed_by_role === "customer" ? r.k.external_customer_id : r.k.external_driver_id;
    await notify(
      to,
      b.decision === "accept" ? `Khi\u1EBFu n\u1EA1i ${r.k.code} \u0111\u01B0\u1EE3c ch\u1EA5p nh\u1EADn` : `Khi\u1EBFu n\u1EA1i ${r.k.code} b\u1ECB b\xE1c b\u1ECF`,
      b.decision === "accept" ? r.credited ? `\u0110\xE3 c\u1ED9ng ${r.credited} \u0111i\u1EC3m cho l\u01B0\u1EE3t ${r.k.submission_code}.` : b.note : b.note,
      { submissionId: r.k.submission_id }
    );
    return { id, code: r.k.code, status: b.decision === "accept" ? "accepted" : "rejected", credited: r.credited };
  });
  app.get("/admin/payouts", async (req) => {
    await requireAdmin(req, db);
    const rows = await many(db, "SELECT * FROM reloop.payout_batch ORDER BY created_at DESC LIMIT 50");
    const next = await one(db, `SELECT coalesce(sum(amount),0)::int AS total, count(DISTINCT driver_id)::int AS drivers FROM reloop.reward_entry WHERE payout_id IS NULL`);
    const held = await one(db, `SELECT coalesce(sum(driver_reward),0)::int AS total, count(*)::int AS n FROM reloop.reward_hold WHERE status = 'held'`);
    return { pending: { totalAmount: next.total, driverCount: next.drivers }, held: { totalAmount: held.total, count: held.n }, payouts: rows.map(payoutDto) };
  });
  app.post("/admin/payouts", async (req, reply) => {
    const a = await requireAdmin(req, db);
    reply.code(201);
    return createPayoutBatch(db, a.admin_id);
  });
  app.post("/admin/payouts/:id/send", async (req) => {
    const a = await requireAdmin(req, db);
    return sendPayout(db, veo, a.admin_id, z16.object({ id: z16.uuid() }).parse(req.params).id);
  });
  app.post("/admin/payouts/:id/reconcile", async (req) => {
    const a = await requireAdmin(req, db);
    return reconcilePayout(db, veo, a.admin_id, z16.object({ id: z16.uuid() }).parse(req.params).id);
  });
  const auditQuery = z16.object({
    actor: z16.string().optional(),
    action: z16.string().optional(),
    q: z16.string().optional(),
    from: z16.iso.datetime().optional(),
    to: z16.iso.datetime().optional(),
    limit: z16.coerce.number().int().min(1).max(1e3).default(100),
    offset: z16.coerce.number().int().min(0).default(0)
  });
  async function auditRows(p) {
    return many(db, `SELECT created_at AS at, actor, action, target_table AS "targetTable", target_id AS "targetId", detail FROM reloop.audit_log
      WHERE ($1::text IS NULL OR actor LIKE $1 || '%') AND ($2::text IS NULL OR action LIKE $2 || '%')
        AND ($3::text IS NULL OR target_id ILIKE '%' || $3 || '%' OR detail::text ILIKE '%' || $3 || '%')
        AND ($4::timestamptz IS NULL OR created_at >= $4) AND ($5::timestamptz IS NULL OR created_at <= $5)
      ORDER BY created_at DESC LIMIT $6 OFFSET $7`, [p.actor ?? null, p.action ?? null, p.q ?? null, p.from ?? null, p.to ?? null, p.limit, p.offset]);
  }
  app.get("/admin/audit", async (req) => {
    await requireAdmin(req, db);
    return { entries: await auditRows(auditQuery.parse(req.query)) };
  });
  app.get("/admin/audit.csv", async (req, reply) => {
    const a = await requireAdmin(req, db);
    const rows = await auditRows({ ...auditQuery.parse(req.query), limit: 1e3 });
    await audit(db, `admin:${a.admin_id}`, "audit.exported", "audit_log", "csv", { rows: rows.length }, a.admin_id);
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    reply.type("text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="nhat-ky-reloop.csv"');
    return "\uFEFF" + ["thoi_gian,doi_tuong,thao_tac,bang,ma,chi_tiet", ...rows.map((r) => [new Date(r.at).toISOString(), r.actor, r.action, r.targetTable, r.targetId, JSON.stringify(r.detail)].map(esc).join(","))].join("\n");
  });
  app.get("/admin/health", async (req) => {
    await requireAdmin(req, db);
    const { days } = z16.object({ days: z16.coerce.number().int().min(1).max(90).default(30) }).parse(req.query);
    const rows = await many(db, `SELECT service, count(*)::int AS checks, count(*) FILTER (WHERE ok)::int AS ok, min(checked_at) AS first, max(checked_at) AS last,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY ms)::int AS p95 FROM reloop.health_check WHERE checked_at >= now() - make_interval(days => $1) GROUP BY service ORDER BY service`, [days]);
    return { days, target: 99.5, services: rows.map((r) => {
      const expected = Math.max(r.checks, Math.round((Date.now() - new Date(r.first).getTime()) / 6e4) + 1);
      return { service: r.service, checks: r.checks, expected, ok: r.ok, availability: Math.round(r.ok / expected * 1e4) / 100, p95Ms: r.p95, lastCheck: r.last };
    }) };
  });
  app.get("/admin/data-requests", async (req) => {
    await requireAdmin(req, db);
    return { requests: await many(db, `SELECT r.request_id AS id, r.status, r.created_at AS "createdAt", r.processed_at AS "processedAt", c.external_customer_id AS "externalCustomerId"
      FROM reloop.data_deletion_request r JOIN reloop.customer c USING (customer_id) ORDER BY r.created_at DESC`) };
  });
  app.post("/admin/data-requests/:id/process", async (req) => {
    const admin = await requireAdmin(req, db);
    const { id } = z16.object({ id: z16.uuid() }).parse(req.params);
    await withTx(db, async (tx) => {
      const r = await one(tx, `SELECT * FROM reloop.data_deletion_request WHERE request_id = $1 FOR UPDATE`, [id]);
      if (!r || r.status !== "pending") throw conflict("not_pending", "Y\xEAu c\u1EA7u \u0111\xE3 x\u1EED l\xFD");
      await tx.query(`UPDATE reloop.customer SET external_customer_id = 'deleted:' || customer_id, customer_name = NULL WHERE customer_id = $1`, [r.customer_id]);
      await tx.query(`UPDATE reloop.scan_event SET lat = NULL, lng = NULL WHERE submission_id IN (SELECT submission_id FROM reloop.battery_submission WHERE customer_id = $1)`, [r.customer_id]);
      await tx.query(`UPDATE reloop.data_deletion_request SET status = 'done', processed_at = now() WHERE request_id = $1`, [id]);
      await audit(tx, `admin:${admin.admin_id}`, "customer.data_deleted", "customer", r.customer_id, {}, admin.admin_id);
    });
    return { id, status: "done" };
  });
  app.post("/admin/maintenance/reconcile", async (req) => {
    const admin = await requireAdmin(req, db);
    const issues = await many(db, `
      SELECT 'closed_without_ledger' AS issue, s.code FROM reloop.battery_submission s
        WHERE s.status IN ('completed') AND NOT EXISTS (SELECT 1 FROM reloop.point_entry p WHERE p.ref_key = 'earn:' || s.submission_id)
      UNION ALL SELECT 'closed_without_document', s.code FROM reloop.battery_submission s
        WHERE s.closed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reloop.handover_doc d WHERE d.submission_id = s.submission_id)
      UNION ALL SELECT 'tag_still_active', s.code FROM reloop.battery_submission s JOIN reloop.qr_tag t ON t.submission_id = s.submission_id
        WHERE s.closed_at IS NOT NULL AND t.status <> 'used'
      UNION ALL SELECT 'payout_unknown', p.code FROM reloop.payout_batch p WHERE p.status IN ('sent','unknown')`);
    if (issues.length) return { ok: false, issues, message: "C\xF2n sai l\u1EC7ch, ch\u01B0a m\u1EDF l\u1EA1i c\u1ED9ng \u0111i\u1EC3m v\xE0 chi th\u01B0\u1EDFng" };
    const frozen = await many(db, `SELECT submission_id FROM reloop.reward_hold WHERE status = 'held' AND reason LIKE 'H\u1EC7 th\u1ED1ng \u0111ang \u0111\u1ED1i so\xE1t%'`);
    await db.query(`UPDATE reloop.config SET value = 'false' WHERE key = 'ledger_frozen'`);
    for (const f of frozen) await withTx(db, (tx) => releaseHold(tx, f.submission_id, admin.admin_id, "\u0110\u1ED1i so\xE1t sau kh\xF4i ph\u1EE5c xong"));
    await audit(db, `admin:${admin.admin_id}`, "maintenance.reconciled", "config", "ledger_frozen", { released: frozen.length }, admin.admin_id);
    return { ok: true, released: frozen.length, message: "\u0110\u1ED1i so\xE1t xong, \u0111\xE3 m\u1EDF l\u1EA1i c\u1ED9ng \u0111i\u1EC3m v\xE0 chi th\u01B0\u1EDFng" };
  });
  app.post("/admin/customers/:customerId/lock", async (req) => {
    const admin = await requireAdmin(req, db);
    const { customerId } = z16.object({ customerId: z16.uuid() }).parse(req.params);
    const { locked } = z16.object({ locked: z16.boolean() }).parse(req.body);
    await db.query("UPDATE reloop.customer SET status = $2 WHERE customer_id = $1", [customerId, locked ? "locked" : "active"]);
    await audit(db, `admin:${admin.admin_id}`, locked ? "customer.locked" : "customer.unlocked", "customer", customerId, {}, admin.admin_id);
    return { customerId, status: locked ? "locked" : "active" };
  });
}

// apps/api/src/reloop/integration.routes.ts
import { z as z17 } from "zod";
async function reloopIntegrationRoutes(app, { db, notify }) {
  app.addHook("preHandler", async (req) => verifyPartner(req, "veo"));
  app.get("/areas/check", async (req) => {
    const { lat, lng } = z17.object({ lat: z17.coerce.number(), lng: z17.coerce.number() }).parse(req.query);
    const areas = await many(db, "SELECT area_id, name, center_lat, center_lng, radius_km FROM reloop.service_area WHERE active");
    const hit = areas.find((a) => distanceKm({ lat, lng }, { lat: a.center_lat, lng: a.center_lng }) <= a.radius_km);
    return { supported: !!hit, areaId: hit?.area_id ?? null, areaName: hit?.name ?? null };
  });
  app.post("/trips/battery-booked", async (req) => {
    const body = z17.object({ externalTripId: z17.string(), externalCustomerId: z17.string(), submissionId: z17.uuid() }).parse(req.body);
    await withTx(db, async (tx) => {
      const s = await one(tx, `SELECT s.*, c.external_customer_id FROM reloop.battery_submission s JOIN reloop.customer c USING (customer_id)
        WHERE s.submission_id = $1 FOR UPDATE OF s`, [body.submissionId]);
      if (!s) throw notFound("Kh\xF4ng t\xECm th\u1EA5y l\u01B0\u1EE3t g\u1EEDi");
      if (s.external_customer_id !== body.externalCustomerId) throw unprocessable("customer_mismatch", "L\u01B0\u1EE3t g\u1EEDi kh\xF4ng thu\u1ED9c kh\xE1ch c\u1EE7a chuy\u1EBFn n\xE0y");
      if (!["draft", "held"].includes(s.status)) throw conflict("submission_not_draft", "L\u01B0\u1EE3t g\u1EEDi \u0111\xE3 g\u1EAFn v\u1EDBi chuy\u1EBFn kh\xE1c ho\u1EB7c \u0111\xE3 k\u1EBFt th\xFAc");
      const trip = await one(tx, `INSERT INTO reloop.trip (external_trip_id, customer_id, trip_status) VALUES ($1,$2,'searching')
        ON CONFLICT (external_trip_id) DO UPDATE SET trip_status = 'searching' RETURNING trip_id, customer_id`, [body.externalTripId, s.customer_id]);
      if (trip.customer_id !== s.customer_id) throw unprocessable("customer_mismatch", "M\xE3 chuy\u1EBFn kh\xF4ng kh\u1EDBp kh\xE1ch h\xE0ng");
      await tx.query(
        `UPDATE reloop.battery_submission SET trip_id = $2, status = 'waiting_driver', assigned_driver_id = NULL, updated_at = now() WHERE submission_id = $1`,
        [s.submission_id, trip.trip_id]
      );
      await audit(tx, "partner:veo", "submission.trip_linked", "battery_submission", s.submission_id, { externalTripId: body.externalTripId, fromHeld: s.status === "held" });
    });
    return { accepted: true, submission: await loadSubmission(db, "s.submission_id = $1", [body.submissionId]) };
  });
  app.post("/trips/eligible-drivers", async (req) => {
    const body = z17.object({ externalTripId: z17.string(), candidates: z17.array(z17.string()).max(100) }).parse(req.body);
    const s = await one(db, `SELECT s.estimated_grams FROM reloop.battery_submission s JOIN reloop.trip t ON t.trip_id = s.trip_id
      WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver'`, [body.externalTripId]);
    if (!s) throw notFound("Chuy\u1EBFn kh\xF4ng c\xF3 l\u01B0\u1EE3t g\u1EEDi pin \u0111ang ch\u1EDD");
    const eligible = [];
    const drivers = [];
    for (const ext of body.candidates) {
      const d = await one(db, "SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1", [ext]);
      if (!d) {
        drivers.push({ id: ext, eligible: false, enrolled: false, acceptingPins: false, reason: "T\xE0i x\u1EBF kh\xF4ng tham gia ch\u01B0\u01A1ng tr\xECnh ReLoop" });
        continue;
      }
      const e = await driverEligibility(db, d.driver_id, s.estimated_grams);
      if (e.eligible) eligible.push(ext);
      drivers.push({ id: ext, eligible: e.eligible, enrolled: e.checks.enrolled, acceptingPins: e.checks.acceptingPins, reason: e.reason });
    }
    return { eligible, drivers };
  });
  app.post("/trips/driver-assigned", async (req) => {
    const body = z17.object({ externalTripId: z17.string(), externalDriverId: z17.string() }).parse(req.body);
    await withTx(db, async (tx) => {
      const row = await one(tx, `SELECT s.submission_id, s.estimated_grams, t.trip_id FROM reloop.battery_submission s
        JOIN reloop.trip t ON t.trip_id = s.trip_id WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver' FOR UPDATE OF s`, [body.externalTripId]);
      if (!row) throw notFound("Chuy\u1EBFn kh\xF4ng c\xF3 l\u01B0\u1EE3t g\u1EEDi pin \u0111ang ch\u1EDD");
      const d = await one(tx, "SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1", [body.externalDriverId]);
      if (!d) throw unprocessable("driver_not_eligible", "T\xE0i x\u1EBF kh\xF4ng tham gia ch\u01B0\u01A1ng tr\xECnh ReLoop", { reason: "T\xE0i x\u1EBF kh\xF4ng tham gia ch\u01B0\u01A1ng tr\xECnh ReLoop" });
      const e = await driverEligibility(tx, d.driver_id, row.estimated_grams);
      if (!e.eligible) throw unprocessable("driver_not_eligible", e.reason ?? "T\xE0i x\u1EBF kh\xF4ng c\xF2n \u0111\u1EE7 \u0111i\u1EC1u ki\u1EC7n nh\u1EADn pin", { reason: e.reason });
      await tx.query(`UPDATE reloop.trip SET driver_id = $2, trip_status = 'assigned' WHERE trip_id = $1`, [row.trip_id, d.driver_id]);
      await tx.query(`UPDATE reloop.battery_submission SET assigned_driver_id = $2, updated_at = now() WHERE submission_id = $1`, [row.submission_id, d.driver_id]);
      await audit(tx, "partner:veo", "submission.driver_assigned", "battery_submission", row.submission_id, { externalDriverId: body.externalDriverId });
    });
    return { ok: true };
  });
  app.post('/trips/no-eligible-driver', async (req) => {
    const body = z17.object({ externalTripId: z17.string(), reason: z17.string().max(160).optional() }).parse(req.body);
    const reason = body.reason ?? 'Không có tài xế ReLoop đang nhận pin gần bạn';
    const held = await holdSubmission(db, body.externalTripId, reason, 'partner:veo');
    if (held) await notifyHeld(held, reason);
    else {
      // Trả lại kết quả khi mất phản hồi đầu tiên, không gửi thông báo lần hai.
      const previous = await one(db, `SELECT submission_id AS id, code FROM reloop.battery_submission
        WHERE held_trip_id = $1 AND held_at IS NOT NULL ORDER BY held_at DESC LIMIT 1`, [body.externalTripId]);
      if (previous) return { ok: true, saved: true, submission: previous };
      const cancelled = await one(db, `SELECT s.submission_id FROM reloop.battery_submission s
        JOIN reloop.trip t ON t.trip_id = s.trip_id WHERE t.external_trip_id = $1 AND s.status = 'cancelled'`, [body.externalTripId]);
      if (cancelled) return { ok: true, saved: false, releasedId: cancelled.submission_id };
    }
    return { ok: true, saved: !!held, submission: held ? { id: held.submissionId, code: held.code, totalCount: held.totalCount } : null };
  });
  app.post("/trips/cancelled", async (req) => {
    const { externalTripId } = z17.object({ externalTripId: z17.string() }).parse(req.body);
    const customerExt = await releaseSubmission(externalTripId, "submission.trip_cancelled");
    return { ok: true, saved: !!customerExt };
  });
  app.get("/customers/:externalCustomerId/held-submission", async (req) => {
    const { externalCustomerId } = z17.object({ externalCustomerId: z17.string() }).parse(req.params);
    const s = await loadSubmission(db, `s.submission_id = (SELECT s2.submission_id FROM reloop.battery_submission s2 JOIN reloop.customer c ON c.customer_id = s2.customer_id
      WHERE c.external_customer_id = $1 AND s2.status = 'held' ORDER BY s2.held_at DESC NULLS LAST LIMIT 1)`, [externalCustomerId]);
    return { submission: s };
  });
  app.get("/drivers/:externalDriverId/shift", async (req) => {
    const { externalDriverId } = z17.object({ externalDriverId: z17.string() }).parse(req.params);
    return shiftView(externalDriverId);
  });
  app.patch("/drivers/:externalDriverId/shift", async (req) => {
    const { externalDriverId } = z17.object({ externalDriverId: z17.string() }).parse(req.params);
    const { acceptingPins } = z17.object({ acceptingPins: z17.boolean() }).parse(req.body);
    const d = await one(db, `SELECT d.driver_id, p.status FROM reloop.driver d LEFT JOIN reloop.driver_program p USING (driver_id) WHERE d.external_driver_id = $1`, [externalDriverId]);
    if (!d || !["active", "paused"].includes(d.status)) throw forbidden("Anh/ch\u1ECB ch\u01B0a \u0111\u01B0\u1EE3c k\xEDch ho\u1EA1t quy\u1EC1n nh\u1EADn pin. M\u1EDF ReLoop \u0111\u1EC3 \u0111\u0103ng k\xFD tham gia.");
    await db.query(`UPDATE reloop.driver_program SET accepting_pins = $2, status = CASE WHEN $2 AND status = 'paused' THEN 'active' ELSE status END, updated_at = now()
      WHERE driver_id = $1`, [d.driver_id, acceptingPins]);
    await audit(db, `driver:${d.driver_id}`, "driver.shift_toggle", "driver_program", d.driver_id, { acceptingPins, via: "veo_driver_app" });
    return shiftView(externalDriverId);
  });
  async function shiftView(externalDriverId) {
    const d = await one(db, "SELECT driver_id FROM reloop.driver WHERE external_driver_id = $1", [externalDriverId]);
    if (!d) return { enrolled: false, programStatus: null, acceptingPins: false, eligible: false, reason: "Ch\u01B0a tham gia ch\u01B0\u01A1ng tr\xECnh ReLoop", emptyTags: 0, loadGrams: 0, maxGrams: 0, waitingPickup: 0 };
    const e = await driverEligibility(db, d.driver_id);
    const w = await one(db, `SELECT count(*)::int AS n FROM reloop.battery_submission WHERE assigned_driver_id = $1 AND status = 'waiting_driver'`, [d.driver_id]);
    return {
      enrolled: ["active", "paused"].includes(e.programStatus ?? ""),
      programStatus: e.programStatus,
      acceptingPins: e.checks.acceptingPins,
      eligible: e.eligible,
      reason: e.reason,
      emptyTags: e.emptyTags,
      loadGrams: e.loadGrams,
      maxGrams: e.maxGrams,
      waitingPickup: w.n
    };
  }
  app.get('/trips/:externalTripId/battery', async (req) => {
    const { externalTripId } = z17.object({ externalTripId: z17.string() }).parse(req.params);
    const s = await loadSubmission(db, `t.external_trip_id = $1`, [externalTripId]);
    if (s?.status === 'cancelled') return { hasBattery: false, releasedId: s.id };
    if (s) return { hasBattery: true, submission: s };
    // Tài xế chuyến này trả lượt gửi về "Chờ ghép" (vd. hết túi): báo để app khách hiện rõ
    const h = await one(db, `SELECT submission_id, code, held_reason, held_at FROM reloop.battery_submission WHERE held_trip_id = $1 AND status IN ('held','draft')
      ORDER BY held_at DESC LIMIT 1`, [externalTripId]);
    return { hasBattery: false, held: h ? { submissionId: h.submission_id, code: h.code, reason: h.held_reason, at: h.held_at } : null };
  });
  async function releaseSubmission(externalTripId, action) {
    return withTx(db, async (tx) => {
      const row = await one(tx, `SELECT s.submission_id, c.external_customer_id, t.trip_id FROM reloop.battery_submission s
        JOIN reloop.trip t ON t.trip_id = s.trip_id JOIN reloop.customer c ON c.customer_id = s.customer_id
        WHERE t.external_trip_id = $1 AND s.status = 'waiting_driver' FOR UPDATE OF s`, [externalTripId]);
      if (!row) return null;
      await tx.query(`UPDATE reloop.battery_submission SET status = 'draft', trip_id = NULL, assigned_driver_id = NULL, updated_at = now() WHERE submission_id = $1`, [row.submission_id]);
      await tx.query(`UPDATE reloop.trip SET trip_status = $2 WHERE trip_id = $1`, [row.trip_id, action === "submission.no_driver" ? "no_eligible_driver" : "cancelled"]);
      await audit(tx, "partner:veo", action, "battery_submission", row.submission_id, { externalTripId });
      return row.external_customer_id;
    });
  }
  async function notifyHeld(h, reason) {
    await notify(
      h.customerExt,
      "T\xE0i x\u1EBF kh\xF4ng nh\u1EADn pin chuy\u1EBFn n\xE0y",
      `${reason}. L\u01B0\u1EE3t g\u1EEDi ${h.code} \u0111\xE3 quay v\u1EC1 "Ch\u1EDD gh\xE9p" v\xE0 s\u1EBD t\u1EF1 g\u1EAFn v\xE0o l\u1EA7n \u0111\u1EB7t xe sau c\xF3 t\xE0i x\u1EBF ReLoop.`,
      { submissionId: h.submissionId, kind: "battery_held" }
    );
  }
  app.post("/vouchers/usage", async (req) => {
    const { codes } = z17.object({ codes: z17.array(z17.object({ code: z17.string().min(3).max(40), usedAt: z17.iso.datetime() })).min(1).max(500) }).parse(req.body);
    let updated = 0;
    for (const c of codes) {
      const r = await db.query(`UPDATE reloop.voucher_redemption SET used_at = $2 WHERE code = $1 AND used_at IS NULL`, [c.code, c.usedAt]);
      updated += r.rowCount ?? 0;
    }
    if (updated) await audit(db, "partner:veo", "voucher.usage_reported", "voucher_redemption", "batch", { count: updated });
    return { updated };
  });
}

// apps/api/src/reloop/index.ts
async function reloopService(app, { db }) {
  const notify = makeNotifier(app);
  const veo = partnerClient(app, "reloop", config.veoBaseUrl);
  await app.register(async (r) => {
    r.get("/bins/demo-locations", async (req) => {
      const claims = await verifyReloop(req);
      if (claims.role === "driver") await requireDriver(req, db);
      else await requireCustomer(req, db);
      return { bins: await demoBinLocations(db) };
    });
    await reloopCustomerRoutes(r, { db, notify, veo });
    await reloopDriverRoutes(r, { db, notify });
    await reloopAdminRoutes(r, { db, notify, veo });
  }, { prefix: "/reloop/v1" });
  await app.register(async (r) => reloopIntegrationRoutes(r, { db, notify }), { prefix: "/integration/v1" });
  await app.register(async (r) => reloopBinRoutes(r, { db, notify }), { prefix: "/bins/v1" });
}

// apps/api/src/app.ts
async function buildApp({ db, logger = false, https }) {
  const loggerOpts = logger ? { level: "info", redact: ["req.headers.authorization", 'req.headers["x-signature"]', "req.body.password", "req.body.code", "req.body.token"] } : false;
  const app = https ? Fastify({ logger: loggerOpts, https, bodyLimit: 8 * 1024 * 1024 }) : Fastify({ logger: loggerOpts, bodyLimit: 8 * 1024 * 1024 });
  if (https) app.addHook("onSend", async (_req, reply) => {
    reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
  });
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body;
    try {
      done(null, body ? JSON.parse(body) : {});
    } catch {
      done(new AppError(400, "invalid_json", "D\u1EEF li\u1EC7u g\u1EEDi l\xEAn kh\xF4ng ph\u1EA3i JSON h\u1EE3p l\u1EC7"), void 0);
    }
  });
  await app.register(cors, { origin: true, methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, details: err.details });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "validation_error", message: "D\u1EEF li\u1EC7u g\u1EEDi l\xEAn kh\xF4ng h\u1EE3p l\u1EC7", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    const status = err.statusCode;
    if (status && status < 500) return reply.code(status).send({ code: "bad_request", message: err.message });
    req.log.error({ err }, "L\u1ED7i m\xE1y ch\u1EE7");
    return reply.code(500).send({ code: "internal_error", message: "C\xF3 l\u1ED7i \u1EDF m\xE1y ch\u1EE7, vui l\xF2ng th\u1EED l\u1EA1i" });
  });
  app.get("/health", async () => ({ ok: true, service: "veo+reloop", time: (/* @__PURE__ */ new Date()).toISOString() }));
  await app.register(async (r) => veoService(r, { db }));
  await app.register(async (r) => reloopService(r, { db }));
  return app;
}

// apps/api/src/migrate.ts
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
var dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
async function migrate(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, run_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query("SELECT name FROM public.schema_migrations")).rows.map((r) => r.name));
  const files2 = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files2) {
    if (done.has(f) || config.isProduction && f.endsWith(".local.sql")) continue;
    const sql = await readFile(path.join(dir, f), "utf8");
    await withTx(db, async (tx) => {
      await tx.query(sql);
      await tx.query("INSERT INTO public.schema_migrations (name) VALUES ($1)", [f]);
    });
    console.log(`  \u2713 ${f}`);
  }
}

// apps/api/src/web.ts
async function initialize(db) {
  await migrate(db);
  await seed(db);
  await addSamples(db);
  await db.query("UPDATE veo.drivers SET lat=10.86715, lng=106.755, online=false WHERE user_id=$1", [SEED.driverHung.id]);
}
async function create(db) {
  useAccounts(db);
  useFiles(db);
  const app = await buildApp({ db });
  startVeoJobs(app, db);
  startJobs(app, db, { monitor: false });
  await app.ready();
  const notify = makeNotifier(app);
  async function enter(role) {
    if (role === "khach") return signVeoToken({ sub: SEED.customer.id, role: "customer" });
    if (role === "tai-xe") return signVeoToken({ sub: SEED.driverHung.id, role: "driver" });
    if (role === "quan-tri-ttap") {
      const { rows: [a] } = await db.query("select id from veo.staff where email=$1 and active", [SEED.veoAdmin.email]);
      return signVeoStaffToken(a.id);
    }
    if (role === "quan-tri-reloop") {
      const { rows: [s] } = await db.query("insert into reloop.admin_session(admin_id,expires_at,user_agent) select admin_id,now()+interval '2 hours','TTAP Class' from reloop.admin where email=$1 and status='active' returning session_id,admin_id", [SEED.admin.email]);
      return signReloopToken({ sub: s.admin_id, role: "admin", sid: s.session_id });
    }
    throw Error();
  }
  async function weigh(bin, c) {
    if (c.resumeStatus !== "opened") {
      await delay(600);
      await ackCommand(db, bin, c.code, true);
    }
    await delay(2700);
    const result = await applyWeight(db, bin, { commandCode: c.code, qrCode: c.qrCode, grams: Number(c.devEstimatedGrams ?? 120), messageId: "TTAP-" + randomUUID7(), measuredAt: (/* @__PURE__ */ new Date()).toISOString() });
    if (result.result === "applied") await notifyWeight(notify, result);
  }
  async function scan() {
    const { rows } = await db.query("select distinct bin_id from reloop.bin_command where status in ('sent','opened')");
    for (const row of rows) for (const cmd of await pullCommands(db, row.bin_id, true)) {
      void weigh(row.bin_id, cmd).catch(() => console.warn("Kh\xF4ng c\xE2n \u0111\u01B0\u1EE3c l\u1EC7nh c\u1EE7a th\xF9ng \u1EA3o."));
    }
  }
  let timer;
  function bins() {
    const run = () => void scan().catch(() => console.warn("Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c l\u1EC7nh c\xE2n."));
    run();
    clearTimeout(timer);
    timer = setTimeout(run, 11500);
  }
  bins();
  return { app, enter, bins };
}
export {
  create,
  initialize,
  migrate
};
