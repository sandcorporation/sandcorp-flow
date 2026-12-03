import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { visitorNamer } from '../lib/visitorLabel'
import SessionDetail from './SessionDetail'

// /tenant/sessions/:sessionId 라우트 래퍼 — 세션 상세를 URL로 딥링크/공유 가능하게 한다(ADR-0017).
export default function SessionDetailPage() {
  const { sessionId } = useParams<{ sessionId: string }>()
  const navigate = useNavigate()
  // 방문자 화면이 보낸 손님 이름이 제목이다(목록·상담 콘솔과 같은 이름, #536·#660). 주소만 열면 「대화」.
  const from = useLocation().state as { visitorId?: string; startedAt?: string; name?: string } | null
  if (!sessionId) return null
  const title = from?.name ?? (from?.visitorId ? visitorNamer([{ visitorId: from.visitorId, firstSeenAt: from.startedAt }])(from.visitorId, sessionId) : '대화')
  return <SessionDetail sessionId={sessionId} onBack={() => navigate(-1)} title={title} />
}
