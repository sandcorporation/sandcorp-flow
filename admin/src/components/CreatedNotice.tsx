import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { focusSettled } from '@/lib/focus'
import { useFocusOnRemove } from '@/lib/useFocusOnRemove'

/**
 * 조직을 만든 직후 한 번(#544): 첫 화면(흐름·팀원은 사람 상담)에 확인 문구가 있고, 초점이 body 로 빠지지 않고 그 화면의 제목(h1)으로 간다.
 * 제목은 화면이 바뀐 뒤에 그려질 수 있어 본문(main)에 h1 이 생길 때까지 기다린다.
 */
export default function CreatedNotice({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const main = document.getElementById('main-content')
    if (!main) return
    const focusHeading = () => {
      const h1 = main.querySelector<HTMLElement>('h1')
      if (!h1) return false
      if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1')
      focusSettled(h1, null)
      return true
    }
    if (focusHeading()) return
    const observer = new MutationObserver(() => { if (focusHeading()) observer.disconnect() })
    observer.observe(main, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  const keep = useFocusOnRemove() // 「닫기」로 사라지면 화면 제목으로(#659)
  return (
    <div ref={keep} role="status" data-testid="created-notice" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-primary bg-primary/15 px-3 py-2 text-sm text-foreground break-keep">
      <span className="min-w-0 flex-1">조직을 만들었어요</span>
      <Button type="button" size="sm" variant="ghost" aria-label="조직 생성 안내 닫기" onClick={onClose}>닫기</Button>
    </div>
  )
}
