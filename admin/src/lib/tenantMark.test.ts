import { describe, it, expect } from 'vitest'
import { duplicateNames, tenantMarkIfNeeded } from './tenantMark'
import { visitorListName } from './visitorLabel'

describe('조직 구분 표시는 같은 이름이 있을 때만 붙는다(#608)', () => {
  const dup = duplicateNames(['모래상회', '모래상회', '바다상점'])
  it('같은 이름이 둘 이상인 이름만 모은다', () => {
    expect([...dup]).toEqual(['모래상회'])
  })
  it('slug 가 있으면 늘 slug, 없으면 같은 이름일 때만 id 앞 8자, 이름이 다르면 빈 글', () => {
    expect(tenantMarkIfNeeded({ id: 'abcdef0123', name: '바다상점', slug: 'sea' }, dup)).toBe('/sea')
    expect(tenantMarkIfNeeded({ id: 'abcdef0123', name: '모래상회' }, dup)).toBe('#abcdef01')
    expect(tenantMarkIfNeeded({ id: 'abcdef0123', name: '바다상점' }, dup)).toBe('')
  })
})

describe('손님 목록 이름(#608)', () => {
  it('익명 id(anon-…·UUID)는 「손님 · 끝 네 글자」, 그 밖은 그대로', () => {
    expect(visitorListName('anon-1700000-53272')).toBe('손님 · 3272')
    expect(visitorListName('3f2b8c1e-1111-4222-8333-444455556666')).toBe('손님 · 6666')
    expect(visitorListName('user-42')).toBe('user-42')
  })
})
