/**
 * 9바퀴 간헐 실패(App.firstScreen 의 팀원 메뉴 시험 — 「EventSource is not defined」).
 * 시험 파일의 `afterEach(() => vi.unstubAllGlobals())` 가 RTL 의 자동 cleanup 보다 먼저 돌면(vitest 기본 훅 순서 `stack` 은 afterEach 를
 * 등록의 거꾸로 돈다) 화면이 아직 마운트된 채 전역 대역이 풀린다. 시험이 첫 commit 직후 끝나면 그 뒤에 도는 passive effect
 * (HitlTab 의 `openEscalationStream`)가 풀린 EventSource 를 만나 그 시험이 실패한다 — CPU 가 바쁠 때만 보였다.
 * vite.config.js 의 `sequence.hooks: 'list'` 가 cleanup(먼저 등록)을 파일의 afterEach 앞에 둔다. 이 시험이 그 순서를 지킨다.
 */
import { render } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

const order: string[] = []
function Probe() {
  useEffect(() => () => { order.push('화면 치움') }, [])
  return <p>화면</p>
}

afterEach(() => { order.push('파일 afterEach') }) // 전역 대역을 푸는 자리와 같은 쪽

describe('afterEach 순서', () => {
  it('앞 시험: 화면을 그린다', () => {
    render(<Probe />)
  })

  it('뒤 시험: 앞 시험에서 화면이 치워진 다음에 파일의 afterEach 가 돌았다', () => {
    expect(order).toEqual(['화면 치움', '파일 afterEach'])
  })
})
