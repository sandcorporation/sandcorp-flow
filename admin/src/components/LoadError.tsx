import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** 조회 실패(#412): 낭독되는 문구 + 「다시 시도」. */
export default function LoadError({ message, onRetry, className }: { message: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-2 text-sm text-destructive', className)}>
      <span>{message}</span>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>다시 시도</Button>
    </div>
  )
}
