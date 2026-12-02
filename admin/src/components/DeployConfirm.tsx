import { useEffect, useRef, useState } from 'react'
import { focusResult } from '@/lib/focus'
import { Button } from './ui/button'
import type { DemoStep } from '@/lib/deployDemo'

/**
 * 배포·승인 확인(#502, #537). 머리는 한 번, 경고는 목록으로. 열리면 초점은 경고에 들어가고(낭독기가 경고를 읽은 뒤 Tab 으로 단추),
 * Esc·취소는 onCancel — 부른 쪽이 연 단추로 초점을 돌려놓는다. scope 밖으로 초점을 옮겨 둔 사람의 초점은 빼앗지 않는다.
 */
export default function DeployConfirm({ version, mode, demo, steps, onOpenStep, untested, busy, confirmLabel, onConfirm, onCancel, scope, opener }: {
  version: number
  /** 「배포」·「배포 요청」·「승인」 등 이 확인이 누르려는 동작 이름. */
  mode: string
  demo: string[]
  /** 가짜 API 단계의 id·이름. 있고 `onOpenStep` 이 있으면 단계마다 「‘이름’ 단계 열기」 단추가 붙는다(#609). */
  steps?: DemoStep[]
  onOpenStep?: (id: string) => void
  untested: boolean
  busy: boolean
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  scope?: Element | null
  /** 이 확인을 연 단추 — scope 밖(편집기 머리의 「배포」)이어도 초점이 아직 거기 있으면 경고로 옮긴다(#633). */
  opener?: Element | null
}) {
  const warnRef = useRef<HTMLDivElement>(null)
  const [announce, setAnnounce] = useState('') // 사람이 초점을 다른 곳으로 옮겼으면 빼앗지 않고 알리기만 한다(#633)
  useEffect(() => { if (!focusResult(warnRef.current, scope, opener)) setAnnounce(`v${version} ${mode} 전에 확인하세요`) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div role="group" aria-label="배포 확인" aria-describedby="deploy-confirm-warn" className="space-y-1.5 border border-alarm bg-raised p-2 text-sm"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <p role="alert" className="sr-only">{announce}</p>
      <div id="deploy-confirm-warn" ref={warnRef} tabIndex={-1} className="space-y-1.5 outline-none">
        <p className="font-medium">v{version} {mode} 전에 확인하세요</p>
        <ul className="list-disc space-y-1 pl-5">
          {demo.length > 0 && (
            <li>
              예제용 가짜 API를 부르는 단계가 있습니다. 손님에게 가짜 정보가 나갈 수 있습니다.
              <ul className="list-[circle] space-y-1 pl-5">{demo.map((name, i) => (
                <li key={i}>
                  <span>{name}(가짜 API)</span>
                  {steps?.[i] && onOpenStep && (
                    <Button type="button" size="sm" variant="outline" className="ml-2 h-7" onClick={() => onOpenStep(steps[i].id)}>‘{name}’ 단계 열기</Button>
                  )}
                </li>
              ))}</ul>
            </li>
          )}
          {untested && <li>이 편집기에서 시험 대화를 한 기록이 없습니다. 시험해 보지 않은 흐름이 손님 대화에 적용될 수 있습니다.</li>}
        </ul>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" aria-disabled={busy || undefined} onClick={() => { if (!busy) onConfirm() }}>{confirmLabel}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>취소</Button>
      </div>
    </div>
  )
}
