import { describe, it, expect } from 'vitest'
import { PRICING_NOTICE } from './pricing'

describe('PRICING_NOTICE (#470)', () => {
  it('랜딩·이용약관과 같은 한 줄이다(widget/src/landing/pricing.ts 와 scripts/test-shared-constants.sh 가 맞춘다)', () => {
    expect(PRICING_NOTICE).toBe('현재 무료 베타 — 요금제는 준비 중')
  })
})
