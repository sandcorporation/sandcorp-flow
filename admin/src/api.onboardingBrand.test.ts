import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createOrganization } from './api'

// 조직을 만들 때 브랜드 텍스트를 조직 이름으로 미리 채운다(#503) — 손님 위젯 머리말이 「AI 상담」뿐이지 않게.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const CREATED = { tenant_id: 't1', tenant_name: '모래상회', access_token: 'tok-new' }

type Call = { url: string; method: string; body: unknown; auth: string | null }
function serve(handler: (call: Call) => Response) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input), method: (init?.method ?? 'GET').toUpperCase(),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      auth: new Headers(init?.headers).get('Authorization'),
    }
    calls.push(call)
    return handler(call)
  }))
  return calls
}

beforeEach(() => { sessionStorage.clear(); vi.unstubAllGlobals() })

describe('온보딩 — 브랜드 텍스트 미리 채움', () => {
  it('조직을 만든 직후 새 관리자 세션으로 브랜드 텍스트를 조직 이름으로 저장한다', async () => {
    const calls = serve((c) => (c.method === 'POST' ? json(CREATED, 201) : json({})))
    await createOrganization('모래상회', 'morae')
    const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/api/tenant/config/'))
    expect(patch?.body).toEqual({ brand_name: '모래상회' })
    expect(patch?.auth).toBe('Bearer tok-new')
    expect(calls.indexOf(patch!)).toBe(1) // 만들기 다음에 한 번만
  })

  it('브랜드 텍스트 최대 길이(100자)를 넘는 이름은 잘라 저장한다', async () => {
    const calls = serve((c) => (c.method === 'POST' ? json(CREATED, 201) : json({})))
    await createOrganization('가'.repeat(150), 'long')
    const body = calls.find((c) => c.method === 'PATCH')?.body as { brand_name: string }
    expect(body.brand_name).toHaveLength(100)
  })

  it('브랜드 텍스트 저장이 실패해도 조직 만들기는 성공이다', async () => {
    serve((c) => (c.method === 'POST' ? json(CREATED, 201) : json({ detail: 'boom' }, 500)))
    await expect(createOrganization('모래상회', 'morae')).resolves.toMatchObject({ tenant_id: 't1' })
  })

  it('만들기가 실패하면 브랜드 텍스트를 저장하지 않는다', async () => {
    const calls = serve(() => json({ detail: '이미 쓰는 주소예요.', code: 'slug_taken', reason: 'slug_taken' }, 409))
    await expect(createOrganization('모래상회', 'taken')).rejects.toThrow('이미 쓰는 주소예요.')
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  })
})
