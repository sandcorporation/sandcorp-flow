// 눌린 단추가 사라지거나 비활성이 되는 동작 뒤(#677·#678): 화면이 다시 그려진 다음에 초점을 둔다.
import { useEffect, useState } from 'react'
import { focusResult } from './focus'

type Next = {
  /** 다시 그려진 화면에서 초점을 둘 곳. */
  target: () => HTMLElement | null | undefined
  /** 이 행의 잠금(useRowBusy)이 풀릴 때까지 기다린다 — 비활성 단추는 초점을 받지 못한다. */
  row?: string
  /** 누른 단추 — 초점이 아직 거기 있으면 옮긴다. 사람이 다른 곳으로 옮겼으면 둔다. */
  opener?: Element | null
}

export function useFocusNext(isRowBusy: (key: string) => boolean = () => false) {
  const [next, setNext] = useState<Next | null>(null)
  useEffect(() => {
    if (!next || (next.row !== undefined && isRowBusy(next.row))) return
    focusResult(next.target(), null, next.opener)
    setNext(null)
  }, [next, isRowBusy])
  return setNext
}
