// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { agoLabel } from './relativeTime'

const now = Date.parse('2026-06-22T12:00:00Z')
const ago = (ms: number) => new Date(now - ms).toISOString()

describe('agoLabel', () => {
  it.each([
    [0, '방금'], [59_000, '방금'], [60_000, '1분 전'], [59 * 60_000, '59분 전'],
    [60 * 60_000, '1시간 전'], [23 * 3_600_000, '23시간 전'], [24 * 3_600_000, '1일 전'], [3 * 86_400_000, '3일 전'],
    [-5_000, '방금'],
  ])('%i ms 전이면 %s', (ms, label) => expect(agoLabel(ago(ms), now)).toBe(label))
})
