/**
 * 초점 요청은 한 번만 쓴다(#682). 브라우저처럼 act 없이 돌린다 — 요청을 지우는 낮은 우선순위 렌더가 오기 전에
 * 다음 클릭(높은 우선순위)이 먼저 그려지는 순서가 act 안에서는 생기지 않는다.
 */
import { useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { useFocusNext } from './useFocusNext'
import { useRowBusy } from './useRowBusy'

function Screen() {
  const { isRowBusy, runRow } = useRowBusy()
  const focusNext = useFocusNext(isRowBusy)
  const make = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={make}>만들기</button>
      <button data-testid="close" onClick={() => focusNext({ target: () => make.current })}>닫기</button>
      <button data-testid="revoke" disabled={isRowBusy('i1')} onClick={() => void runRow('i1', () => new Promise(() => {}))}>취소</button>
    </>
  )
}

const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
let root: Root
let box: HTMLElement
let actBefore: boolean | undefined
beforeEach(() => {
  actBefore = env.IS_REACT_ACT_ENVIRONMENT
  env.IS_REACT_ACT_ENVIRONMENT = false
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(() => {
  root.unmount()
  box.remove()
  env.IS_REACT_ACT_ENVIRONMENT = actBefore
})

/** 클릭의 렌더·effect 까지만 흘린다(마이크로태스크). 낮은 우선순위 렌더(매크로태스크)는 아직 오지 않는다. */
const clickRender = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
const find = (find: () => HTMLElement | null) => new Promise<HTMLElement>((resolve) => {
  const seen = () => { const el = find(); if (el) { observer.disconnect(); resolve(el) } }
  const observer = new MutationObserver(seen)
  observer.observe(box, { childList: true, subtree: true })
  seen()
})

describe('useFocusNext', () => {
  it('이미 쓴 초점 요청은 다음 동작의 렌더에서 다시 쓰지 않는다', async () => {
    root.render(<Screen />)
    const close = await find(() => box.querySelector('[data-testid="close"]'))
    const make = box.querySelector('button')!
    const revoke = box.querySelector<HTMLButtonElement>('[data-testid="revoke"]')!

    close.focus()
    close.click()
    close.blur() // 실제 화면의 「닫기」는 카드와 함께 사라진다
    await clickRender()
    expect(document.activeElement).toBe(make)

    revoke.focus()
    revoke.click()
    revoke.blur() // 브라우저는 비활성이 되는 단추에서 초점을 뺀다(jsdom 은 남긴다)
    await clickRender()
    expect(revoke.disabled).toBe(true)
    expect(document.activeElement).toBe(document.body)
  })
})
