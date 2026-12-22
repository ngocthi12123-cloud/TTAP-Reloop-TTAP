import { distanceKm, type LatLng } from '../lib/geo.js';

export type VehicleType = 'bike' | 'car4' | 'car7';

const PRICE: Record<VehicleType, { name: string; base: number; perKm: number; note: string }> = {
  bike: { name: 'TTAP Bike', base: 12000, perKm: 4000, note: '1 người' },
  car4: { name: 'TTAP Car 4 chỗ', base: 25000, perKm: 11000, note: 'Xe điện 4 chỗ' },
  car7: { name: 'TTAP Car 7 chỗ', base: 30000, perKm: 14000, note: 'Gia đình, nhiều hành lý' }
};

/** Quãng đường ước tính = đường chim bay × 1,3 (khi chưa nối API chỉ đường). */
export function routeKm(a: LatLng, b: LatLng) {
  return Math.round(distanceKm(a, b) * 1.3 * 10) / 10;
}

export function fareFor(type: VehicleType, km: number) {
  const p = PRICE[type];
  return Math.round((p.base + p.perKm * km) / 1000) * 1000;
}

export function fareOptions(a: LatLng, b: LatLng) {
  const km = routeKm(a, b);
  const minutes = Math.round((km / 20) * 60) + 3;
  return {
    distanceKm: km,
    durationMin: minutes,
    options: (Object.keys(PRICE) as VehicleType[]).map((t) => ({ vehicleType: t, name: PRICE[t].name, note: PRICE[t].note, fare: fareFor(t, km) }))
  };
}

export const VEHICLE_NAME = Object.fromEntries(Object.entries(PRICE).map(([k, v]) => [k, v.name])) as Record<VehicleType, string>;
