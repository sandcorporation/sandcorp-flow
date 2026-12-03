import { useCallback, useRef } from 'react'
import { focusNearestHeading } from './focus'

/**
 * 초점을 품은 채 사라지는 블록(「다시 시도」가 든 오류, 「닫기」가 든 안내)에 다는 ref(#659) — 남아 있는 가장 가까운 구역의 제목으로 초점을 둔다.
 * 초점이 그 블록 밖이면 아무것도 하지 않는다. 안의 단추는 disabled 가 아니라 aria-disabled 여야 한다(비활성이 되면 먼저 초점이 빠진다).
 */
export function useFocusOnRemove() {
  const node = useRef<HTMLElement | null>(null)
  return useCallback((el: HTMLElement | null) => {
    if (el) { node.current = el; return }
    const gone = node.current
    node.current = null
    if (!gone || !gone.contains(document.activeElement)) return
    const ancestors: Element[] = []
    for (let p = gone.parentElement; p; p = p.parentElement) ancestors.push(p)
    queueMicrotask(() => focusNearestHeading(ancestors))
  }, [])
}
