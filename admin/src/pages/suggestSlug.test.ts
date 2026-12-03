// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { romanize, suggestSlug } from './TenantOnboarding'

describe('공개 주소 후보(#578)', () => {
  it('한글 이름은 로마자로 옮긴다 — 한글이 그대로 들어가지 않는다', () => {
    expect(suggestSlug('모래상점9')).toBe('moraesangjeom9')
    expect(suggestSlug('모래 상회')).toBe('morae-sanghoe')
    expect(suggestSlug('E2E 새 조직 abc')).toBe('e2e-sae-jojik-abc')
  })

  it('영문·숫자는 그대로, 허용 밖 글자는 버리고 하이픈은 하나로 접는다', () => {
    expect(suggestSlug('Acme  Shop!!')).toBe('acme-shop')
    expect(suggestSlug('  --a--b--  ')).toBe('a-b')
    expect(suggestSlug('가게🙂')).toBe('gage')
    expect(suggestSlug('🙂')).toBe('')
  })

  it('63자를 넘지 않는다', () => {
    expect(suggestSlug('가'.repeat(100)).length).toBeLessThanOrEqual(63)
  })

  it('받침 소리: ㄱ→k ㅇ→ng ㅂ→p', () => {
    expect(romanize('국')).toBe('guk')
    expect(romanize('강')).toBe('gang')
    expect(romanize('집')).toBe('jip')
  })
})
