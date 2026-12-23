import '../loadEnv.js'; // đọc BATTERY_RADIUS_KM... từ .env trước khi tính DISPATCH
import { many, one, withTx } from '../db.js';
import { distanceKm } from '../lib/geo.js';
import type { VeoCtx } from './context.js';

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

/** Thông số ghép tài xế. Đổi qua biến môi trường nếu cần thử bán kính khác. */
export const DISPATCH = {
  /** Bán kính tìm tài xế cho mọi chuyến (km) */
  searchKm: num(process.env.DISPATCH_RADIUS_KM, 5),
  /** Ưu tiên 1 cho chuyến kèm pin: xét vòng 2 km trước, chưa có ai thì nới ra 3 km */
  batteryRingsKm: (process.env.BATTERY_RADIUS_KM ?? '2,3').split(',').map(Number).filter((n) => n > 0).sort((a, b) => a - b),
  /** Hai tài xế lệch nhau không quá chừng này (km) thì coi như ngang nhau → chọn ngẫu nhiên */
  tieKm: num(process.env.DISPATCH_TIE_M, 100) / 1000,
  /** Lời mời không ai bấm (tắt màn hình, rớt mạng…) sau chừng này giây thì máy chủ tự hủy và mời người kế tiếp */
  offerTtlSec: num(process.env.OFFER_TTL_S, 20),
  /** Tìm tài xế quá chừng này giây mà chưa ai nhận thì báo khách "Chưa tìm được tài xế" */
  searchTimeoutSec: num(process.env.SEARCH_TIMEOUT_S, 180)
};

export type Candidate = { id: string; km: number };
export type Plan = { driver: Candidate; priority: 1 | 2; withBattery: boolean; holdReason: string | null };

/** Người gần nhất; ai cách người gần nhất không quá tieKm thì ngang nhau, bốc ngẫu nhiên một người. */
export function nearestWithTie(cands: Candidate[], tieKm = DISPATCH.tieKm, random: () => number = Math.random): Candidate | null {
  if (!cands.length) return null;
  const min = Math.min(...cands.map((c) => c.km));
  const tied = cands.filter((c) => c.km - min <= tieKm + 1e-9);
  return tied[Math.min(tied.length - 1, Math.floor(random() * tied.length))];
}

/**
 * Chọn tài xế cho một chuyến.
 * - Chuyến thường: tài xế gần nhất (ngang nhau thì ngẫu nhiên).
 * - Chuyến kèm pin:
 *   Ưu tiên 1: tài xế đang tham gia ReLoop và đang bật nhận pin (còn túi, còn hạn chứng nhận, chưa quá tải)
 *              trong vòng 2 km, chưa có thì 3 km. Chọn người gần nhất trong vòng đó.
 *   Ưu tiên 2: không có ai như trên → tài xế gần nhất còn lại (chưa tham gia, đang tắt nhận pin, hoặc ở xa hơn).
 *              Lượt gửi pin chuyển "Chờ ghép", trừ khi người được chọn vẫn nhận được pin.
 */
export function planDispatch(cands: Candidate[], battery: { eligible: Set<string> } | null, random: () => number = Math.random): Plan | null {
  if (!cands.length) return null;
  if (battery) {
    for (const ring of DISPATCH.batteryRingsKm) {
      const inRing = cands.filter((c) => battery.eligible.has(c.id) && c.km <= ring);
      const pick = nearestWithTie(inRing, DISPATCH.tieKm, random);
      if (pick) return { driver: pick, priority: 1, withBattery: true, holdReason: null };
    }
  }
  const pick = nearestWithTie(cands, DISPATCH.tieKm, random)!;
  if (!battery) return { driver: pick, priority: 2, withBattery: false, holdReason: null };
  const keeps = battery.eligible.has(pick.id);
  const maxRing = DISPATCH.batteryRingsKm[DISPATCH.batteryRingsKm.length - 1] ?? 3;
  return {
    driver: pick, priority: 2, withBattery: keeps,
    holdReason: keeps ? null : `Không có tài xế ReLoop đang bật nhận pin trong bán kính ${maxRing.toLocaleString('vi-VN')} km quanh điểm đón`
  };
}

/**
 * Ghép tài xế cho chuyến đang tìm tài xế và gửi lời mời cho người được chọn.
 * Tài xế đã từ chối chuyến này không được hỏi lại.
 */
export async function dispatchTrip(ctx: VeoCtx, tripId: string) {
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
  const cands: Candidate[] = rows
    .map((r) => ({ id: r.user_id as string, km: distanceKm({ lat: r.lat, lng: r.lng }, trip.pickup) }))
    .filter((c) => c.km <= DISPATCH.searchKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, 100);

  // Chuyến kèm pin: hỏi ReLoop ai đang tham gia và bật nhận pin (FR-22)
  let battery: { eligible: Set<string> } | null = null;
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
    battery = { eligible: new Set<string>(r.body.eligible) };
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
export async function readTripBattery(ctx: VeoCtx, t: { code: string; reloop_submission_id: string }) {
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
export async function syncBattery(ctx: VeoCtx, id: string) {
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

async function endSearch(ctx: VeoCtx, id: string, timeout: boolean) {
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
export async function expireStaleOffers(ctx: VeoCtx) {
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

export async function retryBatterySync(ctx: VeoCtx) {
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
