import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

// e2e 빌드본 서버(vite preview)는 요청마다 번들을 그때그때 gzip 한다. 시험은 새 브라우저 컨텍스트마다 번들을 다시 받는데,
// 컨테이너 사이에서는 압축·해제가 전송보다 비싸다(#686). e2e 이미지만 켠다(Dockerfile.e2e).
const uncompressedPreview = {
  name: 'e2e-uncompressed-preview',
  configurePreviewServer(server) {
    server.middlewares.use((req, _res, next) => {
      delete req.headers['accept-encoding']
      next()
    })
  },
}

export default defineConfig({
  plugins: [react(), ...(process.env.E2E_UNCOMPRESSED_PREVIEW ? [uncompressedPreview] : [])],
  base: '/admin-ui/',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: { outDir: 'dist' },
  test: {
    environment: 'jsdom',
    // 시험 파일마다 새로 띄우는 일꾼을 프로세스가 아니라 스레드로 띄운다(일꾼 수는 그대로 하나).
    pool: 'threads',
    // 파일마다 다시 읽는 무거운 의존성을 한 번 묶어 둔다. react-markdown·remark-gfm 은 넣지 않는다 — 묶으면
    // micromark 개발판의 debug 가 node 용 util 을 찾아 깨진다.
    deps: {
      optimizer: {
        web: {
          enabled: true,
          include: [
            'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-router-dom',
            '@testing-library/react', '@testing-library/user-event', '@xyflow/react', 'recharts', 'lucide-react', '@sentry/react',
          ],
        },
      },
    },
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
