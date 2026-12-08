import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  server: {
    port: 5174,
    strictPort: true,
    // Same-origin in development too: the session cookie and SSE work without CORS.
    proxy: { '/api': { target: 'http://127.0.0.1:8788', changeOrigin: false } },
  },
  build: { target: 'es2022' },
})
