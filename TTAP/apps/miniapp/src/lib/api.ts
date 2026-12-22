// Gọi API dịch vụ ReLoop. Token ReLoop chỉ giữ trong bộ nhớ, không lưu xuống máy.

const params = new URLSearchParams(location.search);
export const API_BASE: string =
  params.get('api') ?? (import.meta.env.VITE_API_URL as string | undefined) ?? `${location.protocol}//${location.hostname}:4000`;

let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), method === 'GET' ? 10000 : 20000);
  let res: Response;
  let json: any;
  try {
    res = await fetch(API_BASE + path, {
      method, signal: controller.signal,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const raw = await res.text();
    json = raw ? JSON.parse(raw) : null;
    if (json == null && res.status !== 204) throw new Error('empty');
  } catch {
    const hint = controller.signal.aborted ? 'Máy chủ phản hồi chậm.' : 'Chưa nhận được phản hồi từ máy chủ.';
    throw new ApiError(0, 'network', hint + (method === 'GET'
      ? ' Kiểm tra mạng rồi thử lại.' : ' Kiểm tra trạng thái trước khi thao tác lại.'));
  } finally { clearTimeout(timeout); }
  if (!res.ok) throw new ApiError(res.status, json?.code ?? 'error', json?.message ?? 'Có lỗi xảy ra', json?.details);
  return json as T;
}

// ---- Kiểu dữ liệu trả về từ API ----
export type BatteryType = { id: string; name: string; unitWeight: number };
export type Catalog = { types: BatteryType[]; maxPerSubmission: number; hazards: { id: string; label: string }[]; preparation: string[] };
export type Estimate = { totalCount: number; estimatedGrams: number; estimatedPoints: number; maxPerSubmission: number; blocked: null | { code: string; message: string } };
export type Submission = {
  id: string; code: string; status: string; statusLabel: string;
  items: { batteryTypeId: string; typeName: string; quantity: number }[];
  totalCount: number; estimatedGrams: number; estimatedPoints: number; version: number;
  externalTripId: string | null; qrCode: string | null; pickedUpAt: string | null; rejectReason: string | null;
  canEdit: boolean; createdAt: string; updatedAt: string;
  /** Chờ ghép: tài xế chuyến trước không nhận pin, tự gắn vào lần đặt xe sau */
  held?: { at: string; reason: string | null; tripId: string | null; times: number } | null;
  events?: { action: string; label: string; at: string }[];
};
export type Me = { customerId: string; termsAccepted: boolean; pointsBalance: number; submissionsCount: number; openSubmissionId: string | null };
export type Terms = { version: string; dataCollected: string[]; dataNotCollected: string[]; summary: string };

// ---- GĐ3–6 ----
export type MeFull = Me & {
  status: string; pointsHeld: number; recycledGrams: number;
  monthUsage: { submissions: number; maxSubmissions: number; points: number; maxPoints: number };
};
export type SubmissionFull = Submission & {
  measuredGrams: number | null; reconcileResult: string | null; reconcileLabel: string | null; deviationPct: number | null;
  binName: string | null; depositedAt: string | null; closedAt: string | null; docCode: string | null; pointsCredited: number;
  hold: { status: string; points: number; reason: string } | null;
  selfDrop?: boolean; pendingCommand?: string | null;
};
export type Voucher = { id: string; name: string; sponsor: string | null; kind: string; pointsCost: number; validTo: string; quantityLeft: number | null; conditions: string | null; canRedeem: boolean; reason: string | null };
export type Complaint = { complaintId: string; code: string; submissionCode: string; reason: string; reasonLabel: string; description: string; status: string; statusLabel: string; pointsAdjust: number | null; resolutionNote: string | null; createdAt: string; resolvedAt: string | null };
export type HandoverDoc = { code: string; createdAt: string; [k: string]: any };

// ---- Tài xế ----
export type Eligibility = {
  eligible: boolean; checks: { enrolled: boolean; acceptingPins: boolean; hasEmptyTag: boolean; certValid: boolean; withinLoad: boolean };
  emptyTags: number; loadGrams: number; maxGrams: number; programStatus: string | null; certExpiresAt: string | null; reason: string | null;
  quiz?: { score: number | null; total: number | null; passScore: number; submittedAt: string | null; wrong: number[]; reviewNote: string | null };
};
export type Bag = { submissionId: string; code: string; qrCode: string; status: string; estimatedGrams: number; pickedUpAt: string | null; dueAt: string | null; overdue: boolean; hoursLeft: number | null; pendingCommand: string | null };
export type Carrying = { bags: Bag[]; totalGrams: number; maxGrams: number; holdHours: number };
export type DriverHome = { eligibility: Eligibility; carrying: Carrying; weekReward: number; heldReward: number; waitingPickup: { id: string; code: string }[] };
export type Bin = { binId: string; name: string; qrCode: string; lat: number; lng: number; openHours: string; capacityGrams: number; fillGrams: number; fillPct: number; distanceKm: number; distanceM: number; availableGrams: number; extraKm: number; navigation: { veo: string; web: string } };
export type Session = { sessionId: string; openedAt: string; distanceM: number; bin: Bin; compartments: { slot: number; group: string }[] };
export type Command = {
  code: string; status: string; label: string; unconfirmed: boolean; canCancel: boolean; ageSec: number; slot: number; binId: string; binName: string; qrCode: string; submissionId: string; submissionCode: string;
  result: null | { estimatedGrams: number; measuredGrams: number; reconcile: string; reconcileLabel: string; deviationPct: number; rewardVnd: number; heldRewardVnd: number; holdMessage?: string | null; submissionStatus: string };
};
export type ScanResult = { clientScanId: string; result: 'accepted' | 'rejected'; reason: string | null; message: string; submissionId: string; qrCode: string };
export type Tag = { qrCode: string; status: string; receivedAt: string | null; activatedAt: string | null; disabledReason: string | null; batchCode: string | null; submissionCode: string | null };
export type Guide = { title: string; steps: string[] };

export const vnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
export const kg = (g: number) => `${(g / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} kg`;
export const dt = (s: string | Date) => new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
