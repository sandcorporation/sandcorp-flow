// 눈에는 안 보이고 화면 낭독기만 읽는 알림 한 줄(#658). 목록만 바뀌는 동작(저장·역할 바꾸기·새 상담)을 말로 알린다.
import { useCallback, useState } from 'react'

/** `region` 은 화면에 늘 그려 둔다 — 알림 칸이 먼저 있어야 낭독기가 새 글을 읽는다. */
export function useAnnouncer(testId?: string) {
  const [said, setSaid] = useState({ text: '', n: 0 })
  // 같은 문장이 잇달아도 새 노드로 갈아 끼워 다시 읽게 한다.
  const announce = useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), [])
  // role="status" 는 달지 않는다 — 화면의 눈에 보이는 상태 알림과 따로 가려야 하고, 낭독에는 aria-live 면 같다.
  const region = <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid={testId}><span key={said.n}>{said.text}</span></p>
  return { region, announce }
}
