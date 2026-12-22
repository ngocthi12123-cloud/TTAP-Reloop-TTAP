import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Web quản trị TTAP (nhân viên vận hành TTAP): duyệt hồ sơ tài xế. Cổng 5175, tách khỏi quản trị ReLoop (5174).
export default defineConfig({
  plugins: [react()],
  // Cho phép mở qua đường hầm Cloudflare (npm run tunnel)
  server: { port: 5175, host: true, allowedHosts: ['.trycloudflare.com'] },
  preview: { port: 5175, host: true, allowedHosts: ['.trycloudflare.com'] }
});
