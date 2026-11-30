import { describe, it, expect } from 'vitest'
import { unnamedControls } from './a11yNames'

const html = (markup: string) => {
  const root = document.createElement('div') // 문서에 붙이지 않는다 — 전역 감시에 걸리지 않게.
  root.innerHTML = markup
  return root
}

describe('unnamedControls', () => {
  it('placeholder·title·감싼 라벨 안의 값은 이름으로 치지 않는다', () => {
    expect(unnamedControls(html('<input placeholder="검색">'))).toHaveLength(1)
    expect(unnamedControls(html('<textarea title="메모"></textarea>'))).toHaveLength(1)
    expect(unnamedControls(html('<label><textarea>상담원</textarea></label>'))).toHaveLength(1)
    expect(unnamedControls(html('<label><select><option>상담원</option></select></label>'))).toHaveLength(1)
    expect(unnamedControls(html('<input aria-labelledby="none">'))).toHaveLength(1)
  })

  it('aria-label·연결된 라벨·감싼 라벨 글은 이름이다', () => {
    expect(unnamedControls(html('<input aria-label="이름">'))).toEqual([])
    expect(unnamedControls(html('<label>켜기 <input type="checkbox"></label>'))).toEqual([])
    expect(unnamedControls(html('<input type="hidden"><div hidden><input type="file"></div>'))).toEqual([])
  })
})
