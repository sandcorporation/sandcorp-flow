// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { personName } from './personName'

describe('personName', () => {
  it('앞의 「회원 」 머리말만 걷는다', () => {
    expect(personName('회원 nu10b')).toBe('nu10b')
    expect(personName('회원   김상담')).toBe('김상담')
    expect(personName('김회원')).toBe('김회원')
    expect(personName('회원')).toBe('회원')
  })
})
