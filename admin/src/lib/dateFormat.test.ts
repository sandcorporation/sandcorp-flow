// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { formatDate, formatDateTime } from './dateFormat'

describe('날짜 표기 한 곳(#480)', () => {
  it('로컬 시각으로 「YYYY.MM.DD HH:mm」·「YYYY.MM.DD」', () => {
    const d = new Date(2026, 9, 2, 9, 5)
    expect(formatDateTime(d.toISOString())).toBe('2026.10.02 09:05')
    expect(formatDate(d.toISOString())).toBe('2026.10.02')
  })
  it('비었거나 읽을 수 없으면 빈 글(「Invalid Date」가 화면에 나오지 않는다)', () => {
    expect(formatDateTime(null)).toBe('')
    expect(formatDateTime('')).toBe('')
    expect(formatDateTime('not-a-date')).toBe('')
    expect(formatDate(undefined)).toBe('')
  })
})
