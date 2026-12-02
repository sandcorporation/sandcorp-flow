import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { focusSettled } from '@/lib/focus'
import { SCREEN } from '@/lib/screenNames'

/** 팀원이 메뉴에 없는 관리자 전용 화면(설정·팀원)을 주소로 열었을 때(#611) — 서버도 같은 일을 403 으로 막는다. 도착하면 초점은 제목으로. */
export default function ForbiddenScreen() {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { focusSettled(ref.current, null) }, [])
  return (
    <div className="space-y-3" data-testid="forbidden">
      <h1 ref={ref} tabIndex={-1} className="font-cond text-lg font-semibold text-ink outline-none">권한이 없습니다</h1>
      <p className="text-sm text-muted-foreground">이 화면은 관리자만 열 수 있습니다.</p>
      <Link to="/tenant/hitl" className="inline-block text-sm text-primary underline underline-offset-4">{SCREEN.hitl}으로 가기</Link>
    </div>
  )
}
