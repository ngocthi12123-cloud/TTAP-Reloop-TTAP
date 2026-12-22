import './loadEnv.js';

// Cấu hình đọc từ biến môi trường (hoặc file .env ở thư mục gốc). Giá trị mặc định chỉ dành cho máy dev.
const env = process.env;

export const config = {
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/reloop_dev',
  // Khóa ký phiên đăng nhập của app TTAP
  veoJwtSecret: env.VEO_JWT_SECRET ?? 'dev-veo-jwt-secret-change-me',
  // Khóa TTAP dùng ký "link token" giao cho miniapp; ReLoop dùng cùng khóa để xác minh (FR-01).
  // Khi triển khai thật nên đổi sang khóa bất đối xứng (TTAP ký bằng khóa riêng, ReLoop xác minh bằng khóa công khai).
  miniappLinkSecret: env.MINIAPP_LINK_SECRET ?? 'dev-miniapp-link-secret-change-me',
  // Khóa phiên của dịch vụ ReLoop
  reloopJwtSecret: env.RELOOP_JWT_SECRET ?? 'dev-reloop-jwt-secret-change-me',
  // Khóa HMAC cho API tích hợp hai chiều TTAP ↔ ReLoop (NFR-13)
  partnerSecret: env.PARTNER_SECRET ?? 'dev-partner-hmac-secret-change-me',
  // Khi để trống, TTAP và ReLoop chạy chung một tiến trình và gọi nhau qua HTTP nội bộ (inject).
  reloopBaseUrl: env.RELOOP_BASE_URL ?? '',
  veoBaseUrl: env.VEO_BASE_URL ?? '',
  // Mã OTP cố định khi chạy dev; production phải gửi SMS thật.
  devOtpCode: env.DEV_OTP_CODE ?? '123456',
  demoBinLocation: env.DEMO_BIN_LOCATION !== '0',
  isProduction: env.NODE_ENV === 'production',
  miniappUrl: env.MINIAPP_URL ?? 'http://localhost:5173',
  // NFR-17: khóa mã hóa dữ liệu lưu trữ (ảnh sự cố, bản sao lưu). 32 byte dạng base64.
  dataKey: env.DATA_KEY ?? '',
  dataDir: env.DATA_DIR ?? '',
  // NFR-17: bật HTTPS khi có chứng chỉ
  tlsCertFile: env.TLS_CERT_FILE ?? '',
  tlsKeyFile: env.TLS_KEY_FILE ?? '',
  // NFR-04: tự kiểm tra dịch vụ mỗi phút khi chạy máy chủ
  monitor: env.MONITOR !== '0',
  // Thanh toán chuyển khoản VietQR của TTAP. Để trống số tài khoản thì app chỉ hiện mã minh họa.
  bank: {
    bin: env.VEO_BANK_BIN ?? '',              // mã BIN ngân hàng theo NAPAS, ví dụ 970436
    account: env.VEO_BANK_ACCOUNT ?? '',
    accountName: env.VEO_BANK_ACCOUNT_NAME ?? 'CONG TY TNHH VEO',
    bankName: env.VEO_BANK_NAME ?? 'Vietcombank',
    webhookSecret: env.BANK_WEBHOOK_SECRET ?? 'dev-bank-webhook-secret-change-me'
  }
};
