import { useState } from 'react'
import { Button } from '@/components/ui/button'

// 일반 로그아웃이 서버에서 실패한 뒤 로그인 화면 위에 남는 알림(#424). refresh 쿠키가 살아 있을 수 있어 다시 시도하게 한다.
export default function LogoutFailedNotice({ message, onRetry }: { message: string; onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const retry = async () => {
    setBusy(true)
    try { await onRetry() } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-b-2 border-destructive bg-background px-4 py-3 text-foreground">
      <p role="alert" className="text-sm text-destructive">{message}</p>
      <Button size="sm" variant="outline" onClick={retry} disabled={busy}>로그아웃 다시 시도</Button>
    </div>
  )
}
