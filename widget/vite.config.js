import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react()],
  base: '/embed/',
  build: {
    outDir: 'dist',
    // 멀티페이지: 챗봇 위젯(index.html) + 공개 랜딩(landing.html, nginx가 /에 서빙).
    // 랜딩 전용 무거운 의존(react-force-graph)은 landing 청크에만 들어가 위젯 번들은 경량 유지.
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        landing: fileURLToPath(new URL('./landing.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./privacy.html', import.meta.url)),
        terms: fileURLToPath(new URL('./terms.html', import.meta.url)),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/setupTests.ts',
    // 일꾼은 하나다 — 한 잡 안 병렬 일꾼도 시험 쪼개기다(#625)
    maxWorkers: 1,
    minWorkers: 1,
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
