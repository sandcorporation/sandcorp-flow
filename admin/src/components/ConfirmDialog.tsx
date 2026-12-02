import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'

/**
 * 화면 안 확인 대화상자(alertdialog) — 브라우저 기본 confirm() 대신(#506, #542).
 * 열리면 초점은 안전한 쪽(취소)에 들어가고, Tab 은 상자 안에서만 돈다. Esc·취소는 onCancel — 부른 쪽이 연 단추로 초점을 돌려놓는다
 * (useConfirm 이 그 일까지 맡는다).
 */
export default function ConfirmDialog({ title, message, body, confirmLabel, cancelLabel = '취소', danger = true, onConfirm, onCancel }: {
  title: string; message: ReactNode; /** 설명 아래 칸(사유 입력 등). 자기 상태를 스스로 들고 값은 바깥에 알린다. */ body?: ReactNode; confirmLabel: string; cancelLabel?: string; danger?: boolean; onConfirm: () => void; onCancel: () => void
}) {
  const titleId = useId()
  const descId = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => { cancelRef.current?.focus() }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onCancel(); return }
    if (e.key !== 'Tab') return
    const items = Array.from(boxRef.current?.querySelectorAll<HTMLElement>('button, input, textarea') ?? [])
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
        <h4 id={titleId} className="break-all text-sm font-semibold">{title}</h4>
        <p id={descId} className="break-words text-sm text-muted-foreground">{message}</p>
        {body}
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancelRef} type="button" variant="outline" onClick={onCancel}>{cancelLabel}</Button>
          <Button type="button" variant={danger ? 'destructive' : 'default'} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

type ConfirmSpec = { title: string; message: ReactNode; body?: ReactNode; confirmLabel: string; cancelLabel?: string; danger?: boolean }

/**
 * `if (!(await confirm(단추, {…}))) return` 꼴로 쓴다. 누른 단추(opener)를 기억해 취소·Esc·확인 뒤 초점을 그 단추로 돌려놓는다 —
 * 확인한 동작이 단추를 없애면 그 동작의 결과 알림 규칙(focusSettled)이 이어받는다. `dialog` 를 화면에 한 번 그린다.
 */
export function useConfirm() {
  const [req, setReq] = useState<{ opener: HTMLElement | null; spec: ConfirmSpec; done: (ok: boolean) => void } | null>(null)
  const confirm = useCallback((opener: HTMLElement | null, spec: ConfirmSpec) => new Promise<boolean>((done) => setReq({ opener, spec, done })), [])
  const finish = (ok: boolean) => {
    if (!req) return
    const { opener, done } = req
    setReq(null)
    if (opener?.isConnected) opener.focus({ preventScroll: true })
    done(ok)
  }
  const dialog = req ? <ConfirmDialog {...req.spec} onConfirm={() => finish(true)} onCancel={() => finish(false)} /> : null
  return { confirm, dialog }
}
