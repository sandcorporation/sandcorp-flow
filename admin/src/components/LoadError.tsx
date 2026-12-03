import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useFocusOnRemove } from '@/lib/useFocusOnRemove'

/**
 * 조회 실패(#412): 낭독되는 문구 + 「다시 시도」. 다시 받는 동안(onRetry 가 Promise 면) 단추를 막고 aria-busy 로 알린다 —
 * 오류 영역은 그대로 두고 지우지 않는다(주기 재조회·다시 시도 때 낭독기가 다시 읽지 않게, #473).
 * 막는 방법은 disabled 가 아니라 aria-disabled 다 — 단추가 비활성이 되면 초점이 body 로 빠진다.
 * 다시 받아 이 영역이 사라지면 초점은 남은 구역의 제목으로 간다(#659).
 */
export default function LoadError({ message, onRetry, className }: { message: string; onRetry: () => unknown; className?: string }) {
  const [retrying, setRetrying] = useState(false)
  const keep = useFocusOnRemove()
  const retry = async () => {
    if (retrying) return
    setRetrying(true)
    try { await onRetry() } finally { setRetrying(false) }
  }
  return (
    <div ref={keep} role="alert" aria-busy={retrying || undefined} className={cn('flex flex-wrap items-center gap-2 text-sm text-destructive', className)}>
      <span>{message}</span>
      <Button type="button" size="sm" variant="outline" aria-disabled={retrying || undefined} onClick={retry}>{retrying ? '다시 받는 중…' : '다시 시도'}</Button>
    </div>
  )
}
