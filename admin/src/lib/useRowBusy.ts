import { useCallback, useRef, useState } from 'react'

/**
 * 행(조직·팀원·문서…)마다 「요청이 아직 안 끝났다」를 든다(#417). 목록의 행에 쓰기 버튼이 있으면 이것을 쓴다 —
 * 그 행의 버튼에 `disabled={isRowBusy(id)}`, 동작은 `runRow(id, …)`. action 은 목록을 다시 읽는 것까지 담는다
 * (응답이 와도 목록을 읽기 전에는 버튼 글이 옛 상태다). 그 사이 같은 행의 다음 동작은 버려서, 두 요청의 순서가 뒤바뀌지 않는다.
 * 실패 문구는 action 안에서 `runAction`(lib/failure) 이 맡는다 — `runRow(id, () => handleX())`, handleX 는 `runAction(…)` 후 성공이면 목록을 다시 읽는다(#413).
 */
export function useRowBusy() {
  // 렌더 전에 겹쳐 오는 입력(Enter 연타)도 막아야 해서 판정은 ref, 화면은 state.
  const held = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set<string>())
  const runRow = useCallback(async (key: string, action: () => Promise<unknown>) => {
    if (held.current.has(key)) return
    held.current.add(key)
    setBusy(new Set(held.current))
    try {
      await action()
    } finally {
      held.current.delete(key)
      setBusy(new Set(held.current))
    }
  }, [])
  const isRowBusy = useCallback((key: string) => busy.has(key), [busy])
  return { isRowBusy, runRow }
}
