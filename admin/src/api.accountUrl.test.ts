// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'

// 계정 화면 주소는 코드에 박지 않고 빌드 때 환경 값(VITE_ACCOUNT_URL)으로 받는다(#465).
async function loadAccountUrl() {
  vi.resetModules()
  return (await import('./api')).ACCOUNT_URL
}

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

describe('ACCOUNT_URL', () => {
  it('환경 값이 바뀌면 그 주소가 된다', async () => {
    vi.stubEnv('VITE_ACCOUNT_URL', 'https://accounts.staging.invalid/account')
    expect(await loadAccountUrl()).toBe('https://accounts.staging.invalid/account')
  })

  it('환경 값이 비면 주소가 없다 — 운영 주소로 되돌아가지 않는다', async () => {
    vi.stubEnv('VITE_ACCOUNT_URL', '')
    expect(await loadAccountUrl()).toBeUndefined()
  })
})
