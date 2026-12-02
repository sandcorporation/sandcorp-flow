import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'

/**
 * 「대화 끝내기」 확인(#506) — 브라우저 기본 확인 창 대신 화면 안 대화상자.
 * 열리면 초점은 안전한 쪽(취소)에 들어가고, Tab 은 상자 안에서만 돈다. Esc·취소는 onCancel — 부른 쪽이 눌렀던 단추로 초점을 돌려놓는다.
 */
export default function HitlCloseConfirm({ visitorName, message, onConfirm, onCancel }: {
  visitorName: string; message: string; onConfirm: () => void; onCancel: () => void
}) {
  const titleId = useId()
  const descId = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => { cancelRef.current?.focus() }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCancel(); return }
    if (e.key !== 'Tab') return
    const items = Array.from(boxRef.current?.querySelectorAll<HTMLElement>('button') ?? [])
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onKeyDown={onKeyDown}>
      <div ref={boxRef} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descId}
        className="w-full max-w-sm space-y-3 rounded-lg border border-border bg-card p-5 text-card-foreground shadow-lg">
        <h4 id={titleId} className="break-all text-sm font-semibold">{visitorName} 대화 끝내기</h4>
        <p id={descId} className="text-sm text-muted-foreground">{message}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancelRef} type="button" variant="outline" onClick={onCancel}>취소</Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>대화 끝내기</Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
