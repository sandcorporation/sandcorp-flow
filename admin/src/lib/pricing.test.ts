// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { PRICING_ROWS, SERVICE_FEE, TEST_CHAT_DEDUCT_TIP, TRY_TURNS, TRIAL_TURNS } from './pricing'

describe('PRICING_ROWS (#470·#510·#551)', () => {
  it('이용료·체험·무료 대화(가입 때 한 번)·키 안내를 라벨·값으로 말한다(widget 쪽 pricing.ts 와는 scripts/test-shared-constants.sh 가 맞춘다)', () => {
    const values = Object.fromEntries(PRICING_ROWS.map((r) => [r.label, r.value]))
    expect(SERVICE_FEE).toBe('출시 때 안내')
    expect(values['서비스 이용료']).toBe(SERVICE_FEE)
    expect(values['가입 전 체험']).toBe(`${TRY_TURNS}번`)
    expect(values['무료 AI 대화']).toBe(`${TRIAL_TURNS}번(가입 때 한 번)`)
    expect(values['무료 대화 뒤']).toContain('AI 모델 키(OpenAI 등)')
    expect(values['무료 대화 뒤']).toContain('사용료는 공급자에 직접')
    expect(PRICING_ROWS.find((r) => r.label === '무료 AI 대화')?.tip).toBe(TEST_CHAT_DEDUCT_TIP)
  })
  it('숫자는 서버 설정 기본값이다', () => {
    expect([TRY_TURNS, TRIAL_TURNS]).toEqual([20, 200])
  })
})
