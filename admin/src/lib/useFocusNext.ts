// 눌린 단추가 사라지거나 비활성이 되는 동작 뒤(#677·#678): 화면이 다시 그려진 다음에 초점을 둔다.
import { useEffect, useRef, useState } from 'react'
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
  // 쓴 요청은 ref 로 그 자리에서 표시한다. state 를 비우는 것으로는 늦다 — effect 의 갱신은 낮은 우선순위라, 그 전에 다음 클릭이
  // 먼저 그려지면서 `isRowBusy` 가 바뀌면 effect 가 같은 요청을 다시 써 초점을 빼앗는다(#682).
  const used = useRef<Next | null>(null)
  useEffect(() => {
    if (!next || used.current === next || (next.row !== undefined && isRowBusy(next.row))) return
    used.current = next
    focusResult(next.target(), null, next.opener)
  }, [next, isRowBusy])
  return setNext
}
