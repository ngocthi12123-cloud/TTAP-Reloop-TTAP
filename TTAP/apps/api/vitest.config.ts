import { defineConfig } from 'vitest/config';
import './src/loadEnv.ts'; // đọc TEST_DATABASE_URL từ file .env ở thư mục gốc

// Bộ kiểm thử xóa và dựng lại các bảng. Chặn trường hợp trỏ nhầm sang CSDL đang sử dụng.
const testUrl = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/reloop_test';
const dbId = (value: string) => {
  const u = new URL(value);
  const host = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ? 'localhost' : u.hostname;
  return host + ':' + (u.port || '5432') + decodeURIComponent(u.pathname);
};
if (dbId(testUrl) === dbId(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/reloop_dev')) {
  throw new Error('TEST_DATABASE_URL phải trỏ đến CSDL kiểm thử riêng. Đã dừng trước khi thay đổi dữ liệu.');
}

export default defineConfig({
  test: {
    // Các file kiểm thử dùng chung một CSDL nên chạy lần lượt
    fileParallelism: false,
    // Dựng lại CSDL trước từng bài có thể tốn nhiều thời gian trên máy dùng chung.
    hookTimeout: 120000,
    testTimeout: 120000,
    env: {
      DATABASE_URL: testUrl,
      VEO_BANK_BIN: '', VEO_BANK_ACCOUNT: '',
      BANK_WEBHOOK_SECRET: 'test-only-ttap-bank-webhook'
    }
  }
});
