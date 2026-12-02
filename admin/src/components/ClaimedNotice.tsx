import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import type { FlowGraph } from '@/lib/flowGraph'
import { focusSettled } from '@/lib/focus'
import { isDemoApiUrl } from '@/lib/httpToolWarn'

/** 「이 흐름으로 가입」(#42)으로 체험에서 옮겨 온 흐름(?claimed=1)에 한 번 보이는 안내 — 초안이고, 지식은 비어 있고,
 *  가짜 API는 그대로라는 것. 지식·가짜 API 줄은 그 노드가 있을 때만 보인다. */
export default function ClaimedNotice({ graph }: { graph: FlowGraph }) {
  const ref = useRef<HTMLDivElement>(null)
  // 옮기기 화면이 사라지며 초점이 body 로 빠졌다(#571) — 안내로 옮긴다. 그 사이 사용자가 옮긴 초점은 두고.
  useEffect(() => { focusSettled(ref.current, null) }, [])
  const knowledge = graph.nodes.some((n) => n.kind === 'knowledge_search')
  const demoApi = graph.nodes.some((n) => n.kind === 'http_tool' && typeof n.config?.url === 'string' && isDemoApiUrl(n.config.url))
  return (
    <div ref={ref} tabIndex={-1} role="status" data-testid="claimed-notice" className="space-y-1 border-l-4 border-run bg-run/10 px-3 py-2 text-sm leading-relaxed text-ink break-keep focus:outline-none">
      <p><b>체험에서 옮긴 흐름</b> · 초안</p>
      {knowledge && (
        <p>
          체험 예제 문서는 옮기지 않았습니다.{' '}
          <Link to="/tenant/documents" className="underline decoration-primary decoration-2 underline-offset-4">지식 문서 올리기</Link>
        </p>
      )}
      {demoApi && <p>외부 연결 단계가 예제용 <b>가짜 API</b>를 부릅니다. 배포 전 실제 주소로 바꾸세요.</p>}
    </div>
  )
}
