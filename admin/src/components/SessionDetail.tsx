import { scrollLogToBottom } from '@/lib/scroll'
import { formatDateTime } from '@/lib/dateFormat'
import { useState, useEffect, useRef, useMemo, Fragment } from 'react'
import { getSessionMessages, getSessionCheckpoint, getSessionRetrievals, type RetrievalTurn } from '../api'
import type { SessionMessageOut } from '../generated/model'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import Markdown from './Markdown'
import LoadError from './LoadError'
import { focusSettled } from '@/lib/focus'
import { useLoad } from '@/lib/useLoad'
import { kindLabel } from '@/lib/flowGraph'

const ROLE_LABEL: Record<string, string> = { user: '손님', assistant: 'AI', human_agent: '상담원' }
/** 실행 기록의 단계 이름(옛 대화 엔진의 코드 이름 → 한국어, #536). 흐름 단계 종류 이름이면 그 이름을, 모르면 그대로 둔다. */
const STEP_LABEL: Record<string, string> = {
  local_search: '지식 검색', source_search: '원문 검색', call_llm: 'AI 답변', save_messages: '대화 저장',
  search: '지식 검색', answer: 'AI 답변',
}
export const stepLabel = (name: string) => STEP_LABEL[name] ?? kindLabel(name)

const ROLE_BUBBLE: Record<string, string> = {
  user: 'self-end bg-primary text-primary-foreground',
  assistant: 'self-start bg-muted text-foreground',
  human_agent: 'self-start bg-alarm text-destructive-foreground',
}

// 한 턴의 실행 추적 — 질문과 답변 사이에 끼워 인과를 보여준다(원인→결과). 실행 노드 흐름은 항상
// 보이는 압축 경로로, 검색 근거(청크)는 접이식으로(기본 접힘).
function TurnTrace({ turn }: { turn: RetrievalTurn }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="self-stretch py-0.5">
      {turn.nodes?.length > 0 && (
        <div className="mb-0.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
          <span>실행 단계</span>
          {turn.nodes.map((n, i) => (
            <Fragment key={i}>
              {i > 0 && <span className="opacity-40">→</span>}
              <span className="rounded bg-muted px-1.5 py-0.5" data-step={n}>{stepLabel(n)}</span>
            </Fragment>
          ))}
        </div>
      )}
      <button
        onClick={() => setOpen(o => !o)}
        className="text-[11px] text-muted-foreground hover:text-foreground"
      >
        {open ? '▾' : '▸'} 🔍 검색된 근거 {turn.chunk_count}개
      </button>
      {open && (
        turn.chunks.length ? (
          <ul className="mt-1 flex flex-col gap-1">
            {turn.chunks.map((c, j) => (
              <li key={j} className="break-all rounded bg-muted/40 px-2 py-1 text-[11px] leading-relaxed">{c}</li>
            ))}
          </ul>
        ) : <p className="mt-1 text-[11px] text-muted-foreground">검색 결과 없음</p>
      )}
    </div>
  )
}

export function ChatHistory({ messages, retrievals }: { messages: SessionMessageOut[]; retrievals?: RetrievalTurn[] }) {
  const bottomRef = useRef<HTMLDivElement>(null)
  useEffect(() => { scrollLogToBottom(bottomRef.current) }, [messages])

  // 검색 근거를 유저 메시지에 순서대로 매칭(턴=유저 메시지). 내용 일치로 소비 — HITL 등 비-AI 턴은
  // 매칭이 건너뛰어져 정렬이 어긋나지 않는다.
  const turnByIdx = useMemo(() => {
    const map: Record<number, RetrievalTurn> = {}
    if (retrievals?.length) {
      let ri = 0
      messages.forEach((m, i) => {
        if (m.role === 'user' && ri < retrievals.length && retrievals[ri].user_message?.trim() === m.content?.trim()) {
          map[i] = retrievals[ri++]
        }
      })
    }
    return map
  }, [messages, retrievals])

  if (!messages.length) return <p className="py-5 text-center text-xs text-muted-foreground">대화 내역 없음</p>

  return (
    <div className="flex flex-col gap-2">
      {messages.map((m, i) => (
        <Fragment key={m.id || i}>
          <div className={cn('flex flex-col', m.role === 'user' ? 'items-end' : 'items-start')}>
            <span className="mb-0.5 text-[10px] text-muted-foreground">{ROLE_LABEL[m.role] || m.role}</span>
            <div className={cn('max-w-[75%] break-words rounded-lg px-3 py-2 text-sm leading-relaxed', m.role === 'assistant' ? '' : 'whitespace-pre-wrap', ROLE_BUBBLE[m.role] || 'self-start bg-muted')}>
              {m.role === 'assistant' ? <Markdown>{m.content}</Markdown> : m.content}
            </div>
            {m.created_at && <span className="mt-0.5 text-[10px] text-muted-foreground">{formatDateTime(m.created_at)}</span>}
          </div>
          {turnByIdx[i] && <TurnTrace turn={turnByIdx[i]} />}
        </Fragment>
      ))}
      <div ref={bottomRef} />
    </div>
  )
}

function CheckpointView({ sessionId }: { sessionId: string }) {
  // 404 는 api 가 null(AI 호출 내역 없음)로 바꾼다. 그 밖의 실패는 오류와 「다시 시도」(#412).
  const { data, error, reload } = useLoad<unknown>(() => getSessionCheckpoint(sessionId), [sessionId])

  if (error) return <LoadError message={error} onRetry={reload} />
  if (data === undefined) return <p className="text-sm text-muted-foreground">불러오는 중...</p>
  if (data === null) return <p className="text-sm text-muted-foreground">이 세션은 AI 호출 내역이 없습니다.</p>

  return (
    <pre className="max-h-[400px] overflow-y-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 p-3 text-[11px] leading-relaxed">
      {JSON.stringify(data, null, 2)}
    </pre>
  )
}

export default function SessionDetail({ sessionId, onBack, title = '대화' }: { sessionId: string; onBack: () => void; title?: string }) {
  const [subTab, setSubTab] = useState('history')
  // 메시지·검색 내역을 함께 받는다. 실패를 「대화 내역 없음」으로 보이지 않는다(#412).
  const history = useLoad(async () => {
    const [messages, retrievals] = await Promise.all([getSessionMessages(sessionId), getSessionRetrievals(sessionId)])
    return { messages: Array.isArray(messages) ? (messages as SessionMessageOut[]) : [], retrievals: retrievals ?? [] }
  }, [sessionId])

  // 목록의 행을 눌러 도착하면 누른 칸이 사라져 초점이 body 로 빠진다 — 제목(h1)으로 둔다(#633).
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { focusSettled(titleRef.current, null) }, [sessionId])

  return (
    <div>
      <Button size="sm" variant="outline" className="mb-4" onClick={onBack}>← 뒤로</Button>
      <h1 ref={titleRef} tabIndex={-1} className="mb-3 break-all text-sm font-semibold outline-none">{title}</h1>

      <div className="mb-4 flex gap-2 border-b border-border pb-2">
        {(['history', 'checkpoint'] as const).map(t => (
          <Button key={t} size="sm" variant={subTab === t ? 'default' : 'outline'} onClick={() => setSubTab(t)}>
            {{ history: '대화 내역', checkpoint: '실행 기록' }[t]}
          </Button>
        ))}
      </div>

      <div data-log-scroll className="max-h-[480px] overflow-y-auto">
        {subTab === 'history' && (history.error
          ? <LoadError message={history.error} onRetry={history.reload} />
          : !history.data
            ? <p className="text-sm text-muted-foreground">불러오는 중...</p>
            : <ChatHistory messages={history.data.messages} retrievals={history.data.retrievals} />)}
        {subTab === 'checkpoint' && <CheckpointView sessionId={sessionId} />}
      </div>
    </div>
  )
}
