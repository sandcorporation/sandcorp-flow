import { useMemo, useEffect, useState } from 'react'
import ChatWidget, { CLOSED_NOTICE, NOT_READY_NOTICE } from './components/ChatWidget'
import NoticeFrame from './components/NoticeFrame'
import { realTransport, resolveWidget as defaultResolveWidget } from './transport'
import type { ChatTransport, WidgetInfo } from './transport'

// /chatbot/{slug}/ 경로에서 Tenant Slug를 추출한다 (EmbedToken 폐지, issue 85).
// 한글 slug(issue 187): percent-encoded path를 디코딩하고 NFC로 정규화한다 — 브라우저/OS가
// NFD(자모분리)로 줄 수 있어, 백엔드의 NFC 저장·iexact 조회와 일치시키려면 NFC가 필수.
export function resolveSlug(): string {
  const m = window.location.pathname.match(/\/chatbot\/([^/?#]+)/)
  return m ? decodeURIComponent(m[1]).normalize('NFC') : ''
}

// /chatbot/{slug}/{embed_key}/ 의 흐름 키(#246, ADR-0034). 한 조각짜리 기존 주소는 '' — 기본 흐름이 답한다.
export function resolveFlowKey(): string {
  const m = window.location.pathname.match(/\/chatbot\/[^/?#]+\/([^/?#]+)/)
  return m ? decodeURIComponent(m[1]) : ''
}

// Visitor 식별: ?visitor_id= 명시값 우선, 없으면 위젯이 생성·localStorage에 지속하는
// Anonymous Visitor ID를 사용한다(세션을 넘어 이력·기억이 같은 브라우저에서 축적).
function resolveVisitorId(): string {
  const explicit = new URLSearchParams(window.location.search).get('visitor_id')
  if (explicit) return explicit

  const KEY = 'sandcorp_flow_visitor_id'
  let vid = localStorage.getItem(KEY)
  if (!vid) {
    vid = crypto.randomUUID
      ? crypto.randomUUID()
      : `anon-${Math.random().toString(36).slice(2)}-${Date.now()}`
    localStorage.setItem(KEY, vid)
  }
  return vid
}

// 안내도 위젯 머리말 틀 안에 둔다(#509·#511).
const notice = (msg: string, tone: 'info' | 'error' = 'info', title = '') => <NoticeFrame tone={tone} title={title || undefined}>{msg}</NoticeFrame>

/** 없는 주소와 정지된 조직은 같은 404 로 온다 — 정지 여부를 드러내지 않고 주소 탓으로도 들리지 않는 한 문구(#511). */
export const UNAVAILABLE_NOTICE = '지금은 상담을 받을 수 없습니다.'

function App({
  transport = realTransport,
  resolveWidget = defaultResolveWidget,
}: {
  transport?: ChatTransport
  resolveWidget?: (slug: string, flowKey: string) => Promise<WidgetInfo>
} = {}) {
  const slug = useMemo(resolveSlug, [])
  const flowKey = useMemo(resolveFlowKey, [])
  const visitorId = useMemo(resolveVisitorId, [])
  // 신원검증(opt-in)을 켠 Tenant는 ?hash=로 HMAC 검증 해시를 함께 넘긴다.
  const hash = useMemo(
    () => new URLSearchParams(window.location.search).get('hash') || '',
    []
  )
  // 렌더 전에 주소가 열려 있는지 검증한다 — 무효 slug·닫힌 흐름이면 챗 셸 대신 안내를 띄운다(입력도 없다).
  const [info, setInfo] = useState<WidgetInfo | null>(null)
  useEffect(() => {
    if (!slug) return
    let alive = true
    resolveWidget(slug, flowKey).then((i) => { if (alive) setInfo(i) })
    return () => { alive = false }
  }, [slug, flowKey, resolveWidget])
  const brandName = info?.brandName ?? ''
  // 탭 제목은 가게 이름이다(없으면 index.html 의 「AI 상담」).
  useEffect(() => { if (brandName) document.title = brandName }, [brandName])
  const state = info ? info.result : 'checking'

  if (!slug) return notice('잘못된 챗봇 주소입니다.', 'error')
  if (state === 'checking') return notice('불러오는 중…')
  // 키 주소의 404는 없는 키·임베드 꺼짐·보관·미배포를 구별하지 않는다 — 기본 흐름으로 넘기지 않는다.
  if (state === 'notfound' && flowKey) return notice(CLOSED_NOTICE)
  if (state === 'notfound') return notice(UNAVAILABLE_NOTICE)
  if (state === 'notready') return notice(NOT_READY_NOTICE, 'info', brandName)
  if (state === 'error') return notice('일시적으로 연결할 수 없습니다. 잠시 후 새로고침해 주세요.', 'error')

  return <ChatWidget slug={slug} flowKey={flowKey} visitorId={visitorId} hash={hash} brandName={brandName} identityRequired={info?.identityRequired ?? false} transport={transport} />
}

export default App
