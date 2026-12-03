import { Button } from '@/components/ui/button'
import { useFocusOnRemove } from '@/lib/useFocusOnRemove'

// 조사까지 한 덩이로 둔다 — 「관리자으로」가 되지 않게(받침 없음 → 로, 있음 → 으로).
const ROLE_AS: Record<string, string> = { admin: '관리자로', member: '팀원으로' }

/** 초대 링크로 합류한 직후 한 번(#477): 「문서」 화면에 확인 문구 없이 떨어지지 않게. */
export default function JoinedNotice({ tenantName, role, onClose }: { tenantName: string; role: string; onClose: () => void }) {
  const keep = useFocusOnRemove() // 「닫기」로 사라지면 화면 제목으로(#659)
  return (
    <div ref={keep} role="status" data-testid="joined-notice" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-primary bg-primary/15 px-3 py-2 text-sm text-foreground break-keep">
      <span className="min-w-0 flex-1">{`${tenantName} 조직에 ${ROLE_AS[role] ?? '팀원으로'} 합류했어요.`}</span>
      <Button type="button" size="sm" variant="ghost" aria-label="합류 안내 닫기" onClick={onClose}>닫기</Button>
    </div>
  )
}
