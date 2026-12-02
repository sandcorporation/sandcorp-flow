import { describe, it, expect } from 'vitest'
import { entityTypeLabel } from './entityType'

describe('entityTypeLabel', () => {
  it.each([['fact', '사실'], ['feature', '특징'], ['document', '문서'], ['Feature', '특징'], ['  person ', '사람']])('%s → %s', (t, label) => {
    expect(entityTypeLabel(t)).toBe(label)
  })
  it('표에 없는 종류는 그대로, 없으면 빈 글', () => {
    expect(entityTypeLabel('widget')).toBe('widget')
    expect(entityTypeLabel(null)).toBe('')
  })
})
