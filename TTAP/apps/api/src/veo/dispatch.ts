import '../loadEnv.js'; // đọc BATTERY_RADIUS_KM... từ .env trước khi tính DISPATCH
import { many, one } from '../db.js';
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
  const trip = await one(db, 'SELECT * FROM veo.trips WHERE id = $1', [tripId]);
  if (!trip || trip.status !== 'searching') return;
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
    battery = { eligible: new Set<string>(r && r.status < 400 ? r.body.eligible : []) };
  }

  const plan = planDispatch(cands, battery);
  if (!plan) {
    const result = await db.query(`UPDATE veo.trips SET status = 'no_driver', updated_at = now()
      WHERE id = $1 AND status = 'searching' AND NOT EXISTS (
        SELECT 1 FROM veo.trip_offers WHERE trip_id = $1 AND status = 'pending')`, [tripId]);
    if (!result.rowCount) return;
    if (trip.reloop_submission_id) await holdBattery(ctx, trip, 'Chưa tìm được tài xế cho chuyến này');
    await ctx.notifyUser(db, trip.customer_id, 'Chưa tìm được tài xế', 'Hiện chưa có tài xế gần bạn. Hãy thử đặt lại sau ít phút.', { tripId });
    return;
  }
  if (trip.reloop_submission_id && !plan.withBattery) await holdBattery(ctx, trip, plan.holdReason!);

  await db.query('UPDATE veo.trips SET dispatch_priority = $2 WHERE id = $1', [tripId, plan.priority]);
  await db.query(`INSERT INTO veo.trip_offers (trip_id, driver_id, status) VALUES ($1,$2,'pending') ON CONFLICT DO NOTHING`, [tripId, plan.driver.id]);
  await ctx.notifyUser(db, plan.driver.id, 'Có đơn mới', plan.withBattery && trip.reloop_submission_id ? 'Đơn có gửi pin ReLoop' : 'Mở app để nhận chuyến', { tripId });
}

/**
 * Tài xế của chuyến không nhận pin: báo ReLoop chuyển lượt gửi về "Chờ ghép" (ReLoop tự báo khách),
 * bỏ pin khỏi chuyến và ghi lại để app khách hiện thông báo trên màn chuyến.
 */
export async function holdBattery(ctx: VeoCtx, trip: { id: string; code: string; reloop_submission_id: string | null }, reason: string) {
  if (!trip.reloop_submission_id) return;
  const r = await ctx.reloop('POST', '/integration/v1/trips/no-eligible-driver', { externalTripId: trip.code, reason }).catch(() => null);
  const sub = r && r.status < 400 ? r.body.submission : null;
  const note = { submissionId: sub?.id ?? trip.reloop_submission_id, code: sub?.code ?? null, totalCount: sub?.totalCount ?? null, reason, at: new Date().toISOString() };
  await ctx.db.query('UPDATE veo.trips SET reloop_submission_id = NULL, battery_note = $2, updated_at = now() WHERE id = $1', [trip.id, JSON.stringify(note)]);
}

/**
 * Lời mời quá hạn: máy chủ tự hủy rồi mời người kế tiếp, để chuyến không kẹt ở "Đang tìm tài xế"
 * khi tài xế tắt màn hình, thoát app hay rớt mạng. Tìm quá lâu thì dừng và báo khách.
 * Chạy định kỳ (startVeoJobs) và mỗi khi app hỏi trạng thái. Câu UPDATE … RETURNING bảo đảm mỗi lời mời chỉ xử lý một lần.
 */
export async function expireStaleOffers(ctx: VeoCtx) {
  const expired = await many(ctx.db, `UPDATE veo.trip_offers o SET status = 'expired' FROM veo.trips t
    WHERE o.trip_id = t.id AND o.status = 'pending' AND o.created_at <= now() - make_interval(secs => $1)
    RETURNING o.trip_id, o.driver_id, t.status AS trip_status, t.code`, [DISPATCH.offerTtlSec]);
  for (const e of expired) {
    await ctx.notifyUser(ctx.db, e.driver_id, 'Đơn đã chuyển cho tài xế khác', `Anh/chị chưa phản hồi đơn ${e.code} kịp thời gian.`, { tripId: e.trip_id });
    if (e.trip_status === 'searching') await dispatchTrip(ctx, e.trip_id);
  }
  const stale = await many(ctx.db, `SELECT id, code, customer_id, reloop_submission_id FROM veo.trips t WHERE status = 'searching'
    AND created_at < now() - make_interval(secs => $1)
    AND NOT EXISTS (SELECT 1 FROM veo.trip_offers o WHERE o.trip_id = t.id AND o.status = 'pending')`, [DISPATCH.searchTimeoutSec]);
  for (const t of stale) {
    const r = await ctx.db.query(`UPDATE veo.trips SET status = 'no_driver', updated_at = now() WHERE id = $1 AND status = 'searching'`, [t.id]);
    if (!r.rowCount) continue;
    if (t.reloop_submission_id) await holdBattery(ctx, t, 'Chưa tìm được tài xế cho chuyến này');
    await ctx.notifyUser(ctx.db, t.customer_id, 'Chưa tìm được tài xế', 'Các tài xế gần bạn chưa nhận chuyến. Hãy thử đặt lại sau ít phút.', { tripId: t.id });
  }
  return { expired: expired.length, timedOut: stale.length };
}
