const { defineConfig } = require('@playwright/test')
const { NO_EXTERNAL_FONTS_ARG } = require('./no-external-fonts')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const API_URL = process.env.API_URL || 'http://localhost:8000'

module.exports = defineConfig({
  testDir: './tests',
  timeout: 3_000, // 시험 하나(앞뒤 걸이 포함) 3초. 스펙에서 test.setTimeout/slow 로 올리지 않는다(#257)
  retries: 0,
  // 파일이 아니라 시험 단위로 워커에 나눠 큰 파일 하나가 끝을 끌지 않게 한다(#333).
  // 파일 안 시험도 워커에 흩어지므로 test.beforeAll 은 워커마다 다시 돈다(각자 새 테넌트를 만든다). 시험끼리 상태를 넘기지 않는다.
  fullyParallel: true,
  // 시험마다 걸린 시간을 남긴다 — 3초 한도 근처(2초 넘는) 시험을 CI 로그에서 바로 찾는다
  reporter: [['list']],
  // 일꾼은 하나다 — 한 잡 안 병렬 일꾼도 시험 쪼개기다(#625, scripts/ci/split-lint.py). 손으로 돌릴 때만 E2E_WORKERS·--workers 로 늘린다.
  workers: Number(process.env.E2E_WORKERS) || 1,
  globalSetup: require.resolve('./global-setup'),
  use: {
    headless: true,
    launchOptions: { args: [NO_EXTERNAL_FONTS_ARG] },
    baseURL: ADMIN_URL,
    // 영상은 기본으로 끈다 — retain-on-failure 도 모든 시험을 녹화(인코딩)한 뒤 버려서 4 vCPU 실행기에서 CPU 를 먹고,
    // CI 는 test-results 를 올리지 않아 아무도 보지 않았다(#343). 실패를 영상으로 볼 때만 E2E_VIDEO=retain-on-failure.
    video: process.env.E2E_VIDEO || 'off',
    // trace 는 기본으로 끈다 — retain-on-failure 도 모든 시험을 기록한 뒤 버려서 315개 시험이 CI 에서 느려졌다(시험 단계 186·209초, 끄면 137·152·188초).
    // 실패를 trace 로 볼 때만 E2E_TRACE=retain-on-failure(D2 는 CPU 비용 때문에 기본으로는 넣지 않는다).
    trace: process.env.E2E_TRACE || 'off',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
})

// Export URLs for use in tests
module.exports.ADMIN_URL = ADMIN_URL
module.exports.WIDGET_URL = WIDGET_URL
module.exports.API_URL = API_URL
