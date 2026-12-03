import { describe, it, expect, beforeEach } from 'vitest'
import { focusSettled } from './focus'

function mount() {
  document.body.innerHTML = '<div id="scope"><button id="btn">누름</button></div><input id="other" aria-label="다른 칸" /><p id="note" tabindex="-1">결과</p>'
  const q = (id: string) => document.getElementById(id) as HTMLElement
  return { scope: q('scope'), btn: q('btn'), other: q('other'), note: q('note') }
}
beforeEach(() => { document.body.innerHTML = '' })

describe('focusSettled — 동작 뒤 초점(#475)', () => {
  it('초점이 body 로 빠졌으면 결과 칸으로 옮긴다', () => {
    const { scope, note } = mount()
    expect(focusSettled(note, scope)).toBe(true)
    expect(document.activeElement).toBe(note)
  })
  it('초점이 아직 그 구역 안(눌린 단추)이면 옮긴다', () => {
    const { scope, btn, note } = mount()
    btn.focus()
    expect(focusSettled(note, scope)).toBe(true)
  })
  it('그 사이 사용자가 다른 곳으로 옮겼으면 빼앗지 않는다', () => {
    const { scope, other, note } = mount()
    other.focus()
    expect(focusSettled(note, scope)).toBe(false)
    expect(document.activeElement).toBe(other)
  })
  it('allowLost=false 면 body 에 빠진 초점도 건드리지 않는다', () => {
    const { scope, note } = mount()
    expect(focusSettled(note, scope, { allowLost: false })).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })
  it('대상이 없거나 문서에서 빠졌으면 아무것도 하지 않는다', () => {
    expect(focusSettled(null)).toBe(false)
    expect(focusSettled(document.createElement('p'))).toBe(false)
  })
})
