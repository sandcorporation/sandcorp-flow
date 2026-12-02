/**
 * 9바퀴 간헐 실패(App.firstScreen 의 팀원 메뉴 시험 — 「EventSource is not defined」).
 * 시험 파일의 `afterEach(() => vi.unstubAllGlobals())` 가 RTL 의 자동 cleanup 보다 먼저 돌면(vitest 기본 훅 순서 `stack` 은 afterEach 를
 * 등록의 거꾸로 돈다) 화면이 아직 마운트된 채 전역 대역이 풀린다. 시험이 첫 commit 직후 끝나면 그 뒤에 도는 passive effect
 * (HitlTab 의 `openEscalationStream`)가 풀린 EventSource 를 만나 그 시험이 실패한다 — CPU 가 바쁠 때만 보였다.
 * vite.config.js 의 `sequence.hooks: 'list'` 가 cleanup(먼저 등록)을 파일의 afterEach 앞에 둔다. 이 시험이 그 순서를 지킨다.
 */
import { render } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'

let order: string[] = []
function Probe() {
  useEffect(() => () => { order.push('화면 치움') }, [])
  return <p>화면</p>
}

beforeEach(() => { order = [] })
afterEach(() => { order.push('파일 afterEach') }) // 전역 대역을 푸는 자리와 같은 쪽

describe('afterEach 순서', () => {
  it('화면 치움이 파일의 afterEach 보다 먼저 돈다', () => {
    // onTestFinished 는 afterEach 훅이 다 돈 뒤에 불린다 — 한 시험 안에서 순서를 단언한다(다른 시험에 기대지 않는다).
    onTestFinished(() => { expect(order).toEqual(['화면 치움', '파일 afterEach']) })
    render(<Probe />)
  })
})
