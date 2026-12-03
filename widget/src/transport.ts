// 챗 트랜스포트 경계 — ChatWidget이 SSE 생성·메시지 전송을 주입받아, 실제 백엔드 또는 mock으로
// 구동될 수 있게 한다(랜딩 데모는 mock으로 토큰 스트리밍을 연출). 기본 구현은 현재 동작 그대로.

export const API_BASE: string = import.meta.env.VITE_API_BASE || ''

export type ResolveResult = 'valid' | 'notfound' | 'notready' | 'error'

/** 흐름 키 주소면 `&flow=<key>`, 기존 주소(기본 흐름)면 빈 문자열(#246). */
export const flowParam = (flowKey: string): string => (flowKey ? `&flow=${encodeURIComponent(flowKey)}` : '')

/** resolve 결과 + 손님 화면에 쓰는 공개 값(가게 이름·신원 확인 필요 여부, #549). */
export interface WidgetInfo {
  result: ResolveResult
  brandName: string
  /** 신원 확인을 쓰는 조직인가 — 첫 연결 실패 문구를 가르는 데 쓴다. */
  identityRequired: boolean
}

/** 공개 위젯 진입 가드 — 위젯 주소(slug·흐름 키)가 열려 있는지 확인(렌더 전 호출).
 *  200=valid, 404=notfound(없는 챗봇 또는 닫힌 흐름), 그 외/네트워크 오류=error(일시적). */
export async function resolveWidget(slug: string, flowKey = ''): Promise<WidgetInfo> {
  const info = (result: ResolveResult, brandName = '', identityRequired = false): WidgetInfo => ({ result, brandName, identityRequired })
  try {
    const res = await fetch(`${API_BASE}/api/chat/resolve?slug=${encodeURIComponent(slug)}${flowParam(flowKey)}`)
    if (res.ok) {
      // 배포한 버전이 없는 흐름이면 ready=false(#463) — 플랫폼 기본 흐름으로 답하지 않고 「아직 준비 중」으로 닫는다.
      const body = await res.json().catch(() => null) as { ready?: boolean; brand_name?: string; identity_required?: boolean } | null
      return info(body?.ready === false ? 'notready' : 'valid', body?.brand_name ?? '', body?.identity_required === true)
    }
    if (res.status === 404) return info('notfound')
    return info('error')
  } catch {
    return info('error')
  }
}

export async function resolveTenant(slug: string, flowKey = ''): Promise<ResolveResult> {
  return (await resolveWidget(slug, flowKey)).result
}

/** ChatWidget이 쓰는 최소 EventSource 표면(실제 EventSource·mock 둘 다 만족). */
export interface EventSourceLike {
  /** `error` 는 두 가지다 — 서버가 보낸 턴 실패(data 있음)와 연결 오류(data 없음). 둘 다 onerror 도 부른다. */
  addEventListener(type: string, listener: (e: { data: string }) => void): void
  close(): void
  onerror: ((ev: unknown) => void) | null
}

/** 'closed' = 세션의 흐름이 닫혀(임베드 꺼짐·보관) 메시지가 막혔다(백엔드 403, #246). 'notready' = 아직 배포한 버전이 없다(403 code=flow_not_ready, #463·#529). */
export type PostResult = void | 'closed' | 'notready'

export interface ChatTransport {
  createEventSource(url: string): EventSourceLike
  /** 보내지 못하면(403 밖의 4xx·5xx·네트워크) reject 한다. */
  postMessage(sessionId: string, content: string): Promise<PostResult>
}

/** 실제 백엔드 트랜스포트(기본값) — SSE 연결 + 메시지 POST. */
export const realTransport: ChatTransport = {
  createEventSource: (url) => new EventSource(url) as unknown as EventSourceLike,
  postMessage: async (sessionId, content) => {
    const res = await fetch(`${API_BASE}/api/chat/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionId, content }),
    })
    if (res.status === 403) {
      const body = await res.json().catch(() => null) as { detail?: string; code?: string } | null
      // 사유는 code 로 가른다(#529). 옛 서버·캐시가 영어 detail 만 줄 때를 위해 한 판은 detail 도 본다.
      return body?.code === 'flow_not_ready' || body?.detail === 'Flow not ready' ? 'notready' : 'closed'
    }
    if (!res.ok) throw new Error(`message post failed: ${res.status}`)

  },
}
