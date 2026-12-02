import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createOrganization } from './api'

// 브랜드 텍스트 미리 채움(#503)은 서버의 조직 생성 서비스로 옮겼다(#534) — 화면은 요청 하나만 보낸다.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const CREATED = { tenant_id: 't1', tenant_name: '모래상회', access_token: 'tok-new' }

type Call = { url: string; method: string; body: unknown }
function serve(handler: (call: Call) => Response) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input), method: (init?.method ?? 'GET').toUpperCase(),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    return handler(call)
  }))
  return calls
}

beforeEach(() => { sessionStorage.clear(); vi.unstubAllGlobals() })

describe('온보딩 — 조직 만들기는 요청 하나', () => {
  it('조직을 만들 때 요청이 하나뿐이다 — 브랜드 텍스트·환영 문구는 서버가 채운다', async () => {
    const calls = serve(() => json(CREATED, 201))
    const data = await createOrganization('모래상회', 'morae')
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].body).toEqual({ name: '모래상회', slug: 'morae' })
    expect(data).toMatchObject({ tenant_id: 't1' })
  })

  it('긴 이름이어도 설정을 따로 저장하는 요청이 없다', async () => {
    const calls = serve(() => json(CREATED, 201))
    await createOrganization('가'.repeat(150), 'long')
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  })

  it('만들기가 실패하면 서버 문구로 거절한다', async () => {
    const calls = serve(() => json({ detail: '이미 쓰는 주소예요.', code: 'slug_taken', reason: 'slug_taken' }, 409))
    await expect(createOrganization('모래상회', 'taken')).rejects.toThrow('이미 쓰는 주소예요.')
    expect(calls).toHaveLength(1)
  })
})
