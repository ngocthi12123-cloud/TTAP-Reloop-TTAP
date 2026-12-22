/**
 * Giao thức JS Bridge giữa miniapp (chạy trong WebView) và app chủ TTAP.
 * Miniapp gửi:  { __veo: 1, id, method, params }
 * App chủ trả:  { __veo: 1, id, result } hoặc { __veo: 1, id, error: { code, message } }
 * App chủ có thể đẩy sự kiện: { __veo: 1, event, data }
 */
export const BRIDGE_VERSION = 1;

export type HostContext = {
  appId: string;
  /** Miniapp mở trong app khách (TTAP) hay app tài xế (TTAP Driver) */
  role: 'customer' | 'driver';
  platform: 'ios' | 'android' | 'web';
  locale: 'vi';
  /** Miniapp được mở từ đâu: màn đặt xe (khai báo kèm chuyến), trang chủ/khám phá, hoặc thông báo lượt pin "Chờ ghép" */
  entry: 'booking' | 'home' | 'notice';
  /** Có khi entry = booking: điểm đón khách vừa chọn */
  pickup?: { name: string; lat: number; lng: number };
  /** Lượt gửi đang gắn với màn đặt xe (khi khách bấm "Sửa"), hoặc lượt tài xế cần kiểm tra khai báo */
  submissionId?: string;
  /** Màn mở đầu do app chủ chỉ định. Tài xế: 'check' (kiểm tra khai báo khi đến điểm đón), 'deposit' (thả pin) */
  start?: 'home' | 'declare' | 'check' | 'deposit' | 'incident' | 'bags';
  /** Điểm trả khách của chuyến đang chạy, để gợi ý thùng gần lộ trình (FR-31) */
  destination?: { name: string; lat: number; lng: number };
  safeAreaTop: number;
};

export type BatteryDeclaredResult = {
  type: 'battery_declared';
  submissionId: string;
  code: string;
  totalCount: number;
  estimatedGrams: number;
  estimatedPoints: number;
};
/** Tài xế đã xử lý khai báo của khách tại điểm đón: nhận túi hoặc báo cáo sai khai báo */
export type DeclarationCheckedResult = { type: 'declaration_checked'; submissionId: string; outcome: 'picked_up' | 'reported'; qrCode?: string; label: string };
export type MiniappResult = BatteryDeclaredResult | DeclarationCheckedResult | { type: 'battery_removed' } | { type: 'none' };

export type Methods = {
  getContext: { params: void; result: HostContext };
  /** Xin link token. App chủ tự hỏi quyền nếu người dùng chưa cho phép. */
  login: { params: void; result: { linkToken: string } };
  getLocation: { params: { fresh?: boolean }; result: { lat: number; lng: number } };
  showToast: { params: { message: string }; result: void };
  /** Mở camera của app chủ để quét mã QR (cần quyền camera) */
  scanQR: { params: { title: string; hint?: string; binOnly?: boolean }; result: { code: string } };
  /** Chụp ảnh bằng camera của app chủ, trả về JPEG base64 đã nén */
  takePhoto: { params: { title: string }; result: { base64: string } };
  /** Lưu trữ mã hóa trên máy (SecureStore). Mỗi khóa một mục nhỏ (< 2 KB) */
  storageGet: { params: { key: string }; result: { value: string | null } };
  storageSet: { params: { key: string; value: string }; result: void };
  storageRemove: { params: { key: string }; result: void };
  storageKeys: { params: { prefix: string }; result: { keys: string[] } };
  /** Mở chỉ đường trên bản đồ của app chủ */
  openNavigation: { params: { lat: number; lng: number; name: string }; result: void };
  /** Trả kết quả cho app chủ và đóng miniapp (ví dụ: đã khai báo pin cho chuyến đang đặt) */
  finish: { params: MiniappResult; result: void };
  close: { params: void; result: void };
};
export type MethodName = keyof Methods;

export type BridgeRequest = { __veo: 1; id: string; method: MethodName; params?: unknown };
export type BridgeResponse = { __veo: 1; id: string; result?: unknown; error?: { code: string; message: string } };
export type BridgeEvent = { __veo: 1; event: 'resume' | 'back'; data?: unknown };

export const ERR = {
  USER_DENIED: 'user_denied',
  NOT_SUPPORTED: 'not_supported',
  INTERNAL: 'internal'
} as const;
