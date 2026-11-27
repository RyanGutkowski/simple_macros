import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` serves the PWA on :5173 and sends /api to a local server (`npm run server`, :8770).
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: true },
  server: { proxy: { '/api': process.env.MACROS_SERVER ?? 'http://localhost:8770' } },
});
