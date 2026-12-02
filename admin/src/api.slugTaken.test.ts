import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createOrganization, updateTenantSlug } from './api'

// 가입(createOrganization)과 설정(updateTenantSlug)이 slug 중복에 같은 문구로 안내한다(#464).
function err(status: number, body: unknown) {
  return { ok: false, status, headers: new Headers(), text: async () => JSON.stringify(body) }
}

const TAKEN = { detail: '이미 쓰는 주소예요.', code: 'slug_taken' }

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('slug 중복 안내', () => {
  it('설정에서 slug 를 바꿀 때 409 slug_taken 이면 서버 문구를 그대로 보인다', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(err(409, TAKEN))
    await expect(updateTenantSlug('taken')).rejects.toThrow('이미 쓰는 주소예요.')
  })

  it('가입도 같은 문구다', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(err(409, { ...TAKEN, reason: 'slug_taken' }))
    await expect(createOrganization('내 조직', 'taken')).rejects.toThrow('이미 쓰는 주소예요.')
  })

  it('형식·예약어 같은 다른 실패는 기존 안내를 쓴다', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(err(400, { detail: 'Invalid slug format' }))
    await expect(updateTenantSlug('-bad-')).rejects.toThrow('slug 저장 실패 (형식·중복·예약어 확인)')
  })
})
