import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Cho phép mở qua đường hầm Cloudflare (npm run tunnel)
  server: { port: 5174, host: true, allowedHosts: ['.trycloudflare.com'] },
  preview: { port: 5174, host: true, allowedHosts: ['.trycloudflare.com'] }
});
