import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react()],
  base: '/admin-ui/',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: { outDir: 'dist' },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/setupTests.js',
    // 일꾼은 하나다 — 한 잡 안 병렬 일꾼도 시험 쪼개기다(#625)
    maxWorkers: 1,
    minWorkers: 1,
    // afterEach 를 등록한 순서대로 돌린다(기본 stack 은 거꾸로) — 시험 파일의 `afterEach(vi.unstubAllGlobals)` 보다 RTL 의 자동 cleanup(먼저 등록)이 앞서
    // 화면이 치워진 뒤에 전역 대역이 풀린다. 거꾸로면 마운트 직후의 effect 가 풀린 EventSource 를 만나 간헐 실패했다(src/hookOrder.test.tsx).
    sequence: { hooks: 'list' },
    // 빌드 때 받는 계정 화면 주소(VITE_ACCOUNT_URL, #465) — 시험은 기존 단언과 같은 값으로 고정한다.
    env: { VITE_ACCOUNT_URL: 'https://auth.sandcorp.co.kr/account' },
  },
  server: {
    port: 5174,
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
