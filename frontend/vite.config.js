import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the API is proxied so no CORS setup is needed: /api -> FastAPI on :8000
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': { target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:8000', changeOrigin: true } } },
  test: { environment: 'node', include: ['src/**/*.test.js'] },
})
