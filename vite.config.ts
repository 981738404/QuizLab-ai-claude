import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // `npm run dev:web` 时把 /api 转发给 `wrangler dev`（默认 8787 端口）
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
});
