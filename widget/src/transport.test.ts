import { describe, it, expect, vi, afterEach } from 'vitest'
import { resolveTenant, realTransport } from './transport'

afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('resolveTenant — 배포 전 흐름(#463)', () => {
  it.each([
    ['ready: false 면 notready', json({ brand_name: '', flow_name: '기본', ready: false }), 'notready'],
    ['ready: true 면 valid', json({ brand_name: '', flow_name: '기본', ready: true }), 'valid'],
    ['ready 칸이 없는 옛 응답도 valid', json({ brand_name: '', flow_name: '기본' }), 'valid'],
    ['본문이 JSON 이 아니어도 valid', new Response('ok', { status: 200 }), 'valid'],
    ['404 는 notfound', json({ detail: 'Not found' }, 404), 'notfound'],
    ['5xx 는 error', json({}, 500), 'error'],
  ])('%s', async (_, response, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => response))
    expect(await resolveTenant('shop', '')).toBe(expected)
  })
})

describe('postMessage 의 403(#463)', () => {
  it.each([
    ['Flow not ready', 'notready'],
    ['Flow not open', 'closed'],
  ])('detail %s → %s', async (detail, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ detail }, 403)))
    expect(await realTransport.postMessage('s1', '안녕')).toBe(expected)
  })

  it('본문이 없는 403 은 closed 다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })))
    expect(await realTransport.postMessage('s1', '안녕')).toBe('closed')
  })
})
