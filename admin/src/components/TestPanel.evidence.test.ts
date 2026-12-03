// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { evidenceSummary, rankLine } from './TestPanel'

describe('근거 줄(#608)', () => {
  it('의미 검색 하나로 찾은 근거는 「1위 · 의미 검색 · 유사도 0.32」 — 같은 말을 되풀이하지 않는다', () => {
    expect(rankLine({ rank: 1, sources: ['vector'], vector_rank: 1, similarity: 0.32 })).toBe('1위 · 의미 검색 · 유사도 0.32')
  })
  it('지식 연결과 함께 찾았으면 의미 검색 순위가 따로 읽힌다', () => {
    expect(rankLine({ rank: 1, sources: ['graph', 'vector'], vector_rank: 2, similarity: 0.81 })).toBe('1위 · 지식 연결·의미 검색 · 의미 검색 2위 · 유사도 0.81')
    expect(rankLine({ rank: 2, sources: ['graph'] })).toBe('2위 · 지식 연결')
  })
  it('요약은 펼침에 보이는 건수와 같은 수 — 일부만 보이면 「보인 것/전체」', () => {
    expect(evidenceSummary({ chunks: 12 }, 5)).toBe('근거 조각 5/12개')
    expect(evidenceSummary({ chunks: 3, entities: 2, relations: 1 }, 3)).toBe('근거 조각 3개 · 지식 2건 · 관계 1건')
    expect(evidenceSummary({ chunks: 4 }, 0)).toBe('근거 조각 4개')
    expect(evidenceSummary({}, 0)).toBeNull()
  })
})
