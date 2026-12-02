import { describe, it, expect } from 'vitest'
import { visitorLabels } from './visitorLabel'

const at = (h: number, m: number) => new Date(2026, 5, 22, h, m, 30).toISOString()

describe('visitorLabels — 방문자 이름(#505)', () => {
  it('익명 id 는 「손님 · 시각」으로 보인다', () => {
    const l = visitorLabels([{ key: 's1', visitorId: 'anon-bm7xa6qpaa8-1796215853272', startedAt: at(21, 50) }])
    expect(l.get('s1')).toBe('손님 · 21:50')
  })
  it('UUID 방문자 id 도 기계 id 라 「손님 · 시각」이다', () => {
    const l = visitorLabels([{ key: 's1', visitorId: '3f9c2a10-1b2c-4d3e-8f4a-123456789012', startedAt: at(9, 5) }])
    expect(l.get('s1')).toBe('손님 · 09:05')
  })
  it('이름 있는 방문자는 「방문자 이름」, id 가 없으면 세션 조각', () => {
    const l = visitorLabels([
      { key: 's1', visitorId: 'visitor-김철수', startedAt: at(9, 5) },
      { key: '3f9c2a10-aaaa', visitorId: undefined, startedAt: at(9, 5) },
    ])
    expect(l.get('s1')).toBe('방문자 visitor-김철수')
    expect(l.get('3f9c2a10-aaaa')).toBe('세션 3f9c2a10…')
  })
  it('같은 분에 시작한 손님이 둘이면 id 끝 네 글자를 꼬리표로 붙인다', () => {
    const l = visitorLabels([
      { key: 's1', visitorId: 'anon-aaaa-1796215853272', startedAt: at(21, 50) },
      { key: 's2', visitorId: 'anon-bbbb-1796215859999', startedAt: at(21, 50) },
      { key: 's3', visitorId: 'anon-cccc-1796215999111', startedAt: at(21, 51) },
    ])
    expect(l.get('s1')).toBe('손님 · 21:50 · 3272')
    expect(l.get('s2')).toBe('손님 · 21:50 · 9999')
    expect(l.get('s3')).toBe('손님 · 21:51')
  })
  it('시각을 못 읽으면 「손님」', () => {
    expect(visitorLabels([{ key: 's1', visitorId: 'anon-x-1', startedAt: undefined }]).get('s1')).toBe('손님')
  })
})
