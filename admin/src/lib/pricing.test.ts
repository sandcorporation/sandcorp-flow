import { describe, it, expect } from 'vitest'
import { PRICING_NOTICE, TRY_TURNS, TRIAL_TURNS } from './pricing'

describe('PRICING_NOTICE (#470·#510)', () => {
  it('체험·무료 대화 수와 키 안내를 값으로 말한다(widget/src/landing/pricing.ts 와 scripts/test-shared-constants.sh 가 맞춘다)', () => {
    expect(PRICING_NOTICE).toContain(`가입 전 체험 ${TRY_TURNS}번`)
    expect(PRICING_NOTICE).toContain(`플랫폼 AI 대화 ${TRIAL_TURNS}번 무료`)
    expect(PRICING_NOTICE).toContain('AI 모델 키(OpenAI 등)')
    expect(PRICING_NOTICE).toContain('사용료는 공급자에 직접')
  })
  it('숫자는 서버 설정 기본값이다', () => {
    expect([TRY_TURNS, TRIAL_TURNS]).toEqual([20, 200])
  })
})
