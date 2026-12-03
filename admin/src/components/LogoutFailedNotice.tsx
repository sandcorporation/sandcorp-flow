import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useFocusOnRemove } from '@/lib/useFocusOnRemove'

// 일반 로그아웃이 서버에서 실패한 뒤 로그인 화면 위에 남는 알림(#424). refresh 쿠키가 살아 있을 수 있어 다시 시도하게 한다.
export default function LogoutFailedNotice({ message, onRetry }: { message: string; onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const keep = useFocusOnRemove()
  const retry = async () => {
    if (busy) return // disabled 면 초점이 body 로 빠진다(#659)
    setBusy(true)
    try { await onRetry() } finally { setBusy(false) }
  }
  return (
    <div ref={keep} className="flex flex-wrap items-center justify-center gap-3 border-b-2 border-destructive bg-background px-4 py-3 text-foreground">
      <p role="alert" className="text-sm text-destructive">{message}</p>
      <Button size="sm" variant="outline" onClick={retry} aria-disabled={busy || undefined}>로그아웃 다시 시도</Button>
    </div>
  )
}
