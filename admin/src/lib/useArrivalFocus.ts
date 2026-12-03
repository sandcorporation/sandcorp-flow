// 화면 안의 링크·단추로 넘어오면 누른 것이 사라져 초점이 body 로 빠진다 — 도착한 화면의 제목으로 둔다(#659).
// 첫 진입(새로고침·주소 입력)은 건드리지 않는다: 첫 Tab 은 「본문으로 건너뛰기」 몫이다(#545).
import { useEffect, useState } from 'react'
import { useNavigationType } from 'react-router-dom'
import { focusSettled } from './focus'

/** `ready` = 제목이 그려졌다. 사람이 그 사이 다른 곳으로 옮긴 초점은 두고, 빠졌을 때만 옮긴다. */
export function useArrivalFocus(ready: boolean, target: () => HTMLElement | null | undefined) {
  const type = useNavigationType()
  const [arrived] = useState(type === 'PUSH') // 도착한 때의 값 — 화면 안 탭 전환(replace)은 도착이 아니다
  useEffect(() => {
    if (arrived && ready) focusSettled(target(), null)
  }, [arrived, ready]) // eslint-disable-line react-hooks/exhaustive-deps
}
