import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Local development: the API runs on :4000; /api and /uploads are proxied so the
// browser sees one origin (no CORS). In production VITE_API_BASE points at the API.
// DEV_API_TARGET (env or .env.local) overrides the proxy target; it has no VITE_
// prefix, so it never reaches the browser bundle.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'DEV_');
  const api = env.DEV_API_TARGET || 'http://localhost:4000';
  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: api, changeOrigin: false },
        '/uploads': { target: api, changeOrigin: false },
      },
    },
    preview: { port: 4173 },
    build: {
      outDir: 'dist',
      sourcemap: false,
      target: 'es2022',
    },
  };
});
