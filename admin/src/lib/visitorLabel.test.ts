// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { visitorNamer } from './visitorLabel'

const at = (h: number, m: number, day = 22) => new Date(2026, 5, day, h, m, 30).toISOString()
const seen = (visitorId: string, firstSeenAt?: string) => ({ visitorId, firstSeenAt })

describe('visitorNamer — 손님 이름은 한 규칙(#505·#660)', () => {
  it('익명 id(anon-…·UUID)는 「손님 · 첫 방문 시각」이다', () => {
    const uuid = '3f9c2a10-1b2c-4d3e-8f4a-123456789012'
    const name = visitorNamer([seen('anon-bm7xa6qpaa8-1796215853272', at(21, 50)), seen(uuid, at(9, 5))])
    expect(name('anon-bm7xa6qpaa8-1796215853272')).toBe('손님 · 21:50')
    expect(name(uuid)).toBe('손님 · 09:05')
  })
  it('같은 손님이 여러 번 들어와도 이름은 가장 이른 시각 하나다', () => {
    const name = visitorNamer([seen('anon-a-1111', at(14, 0, 23)), seen('anon-a-1111', at(9, 5)), seen('anon-a-1111', at(9, 5))])
    expect(name('anon-a-1111')).toBe('손님 · 09:05')
  })
  it('이름 있는 방문자는 「손님 이름」, id 가 없으면 세션 조각', () => {
    const name = visitorNamer([])
    expect(name('visitor-김철수')).toBe('손님 visitor-김철수')
    expect(name(undefined, '3f9c2a10-aaaa')).toBe('세션 3f9c2a10…')
  })
  it('같은 분에 처음 온 손님이 둘이면 id 끝 네 글자를 꼬리표로 붙인다', () => {
    const name = visitorNamer([
      seen('anon-aaaa-1796215853272', at(21, 50)),
      seen('anon-bbbb-1796215859999', at(21, 50)),
      seen('anon-cccc-1796215999111', at(21, 51)),
    ])
    expect(name('anon-aaaa-1796215853272')).toBe('손님 · 21:50 · 3272')
    expect(name('anon-bbbb-1796215859999')).toBe('손님 · 21:50 · 9999')
    expect(name('anon-cccc-1796215999111')).toBe('손님 · 21:51')
  })
  it('시각을 못 읽으면 「손님」', () => {
    expect(visitorNamer([seen('anon-x-1')])('anon-x-1')).toBe('손님')
  })
})
