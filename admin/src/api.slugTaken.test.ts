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
    await expect(updateTenantSlug('-bad-')).rejects.toThrow('공개 주소 형식이 맞지 않습니다')
  })
})

describe('서버 문구가 영어면 일반 한국어 문구로(#541)', () => {
  it('가입 400 의 영어 detail 은 「조직을 만들지 못했습니다」, 한국어 detail 은 그대로', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(err(400, { detail: 'Invalid slug format', reason: 'slug_invalid' }))
    await expect(createOrganization('내 조직', '-x-')).rejects.toThrow('조직을 만들지 못했습니다. 다시 시도하세요.')
    globalThis.fetch = vi.fn().mockResolvedValueOnce(err(400, { detail: '주소 형식이 맞지 않아요.', reason: 'slug_invalid' }))
    await expect(createOrganization('내 조직', '-x-')).rejects.toThrow('주소 형식이 맞지 않아요.')
  })
})
