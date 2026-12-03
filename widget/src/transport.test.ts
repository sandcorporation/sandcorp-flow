import { describe, it, expect, vi, afterEach } from 'vitest'
import { resolveTenant, resolveWidget, realTransport } from './transport'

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

describe('resolveWidget — 가게 이름·신원 확인 여부(#549)', () => {
  it('brand_name·identity_required 를 그대로 싣고, 칸이 없으면 빈 이름·거짓이다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ brand_name: '봄 카페', ready: true, identity_required: true })))
    expect(await resolveWidget('shop')).toEqual({ result: 'valid', brandName: '봄 카페', identityRequired: true })
    vi.stubGlobal('fetch', vi.fn(async () => json({ ready: true })))
    expect(await resolveWidget('shop')).toEqual({ result: 'valid', brandName: '', identityRequired: false })
  })

  it('404·망 오류에는 값이 없다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 404)))
    expect(await resolveWidget('shop')).toEqual({ result: 'notfound', brandName: '', identityRequired: false })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect((await resolveWidget('shop')).result).toBe('error')
  })
})

describe('postMessage 의 403(#463)', () => {
  it.each([
    [{ detail: '아직 준비 중인 상담입니다.', code: 'flow_not_ready' }, 'notready'],
    [{ detail: '지금 열려 있지 않은 상담입니다.', code: 'flow_not_open' }, 'closed'],
    [{ detail: 'Flow not ready' }, 'notready'],
    [{ detail: 'Flow not open' }, 'closed'],
  ])('몸통 %j → %s', async (body, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => json(body, 403)))
    expect(await realTransport.postMessage('s1', '안녕')).toBe(expected)
  })

  it('본문이 없는 403 은 closed 다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })))
    expect(await realTransport.postMessage('s1', '안녕')).toBe('closed')
  })
})
