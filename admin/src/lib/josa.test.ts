// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { euro, iga } from './josa'

describe('euro — 「로/으로」', () => {
  it.each([
    ['시작', '으로'], ['의도 분류', '로'], ['AI 답변', '으로'], ['지식 검색', '으로'], ['주문', '으로'], ['사람 넘김', '으로'],
    ['문의 접수', '로'], ['설정 칼', '로'], ['단계 2', '로'], ['단계 3', '으로'], ['단계 1', '로'], ['HTTP', '로'], ['조건 6', '으로'],
  ])('%s → %s', (name, josa) => { expect(euro(name)).toBe(josa) })
})

describe('iga — 「이/가」', () => {
  it.each([['v1', '이'], ['v2', '가'], ['v3', '이'], ['v4', '가'], ['시작', '이'], ['배포', '가'], ['AI', '가']])('%s → %s', (name, josa) => { expect(iga(name)).toBe(josa) })
})
