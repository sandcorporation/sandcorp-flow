import { scrollLogToBottom } from '@/lib/scroll'
import { formatDateTime } from '@/lib/dateFormat'
import { useState, useEffect, useMemo, useRef, ChangeEvent } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { listEscalations, claimEscalation, sendEscalationMessage, resolveEscalation, closeEscalation, openEscalationStream, sendTypingIndicator, getEscalationMessages, getSessionMessages, listSessions, listVisitors, takeoverSession } from '../api'
import type { StreamHandle } from '../api'
import type { EscalationOut, SessionListItemOut, VisitorOut } from '../generated/model'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { focusSettled } from '@/lib/focus'
import Markdown from './Markdown'
import LoadError from './LoadError'
import HitlCloseConfirm from './HitlCloseConfirm'
import { useLoad } from '@/lib/useLoad'
import FlowFilter from './FlowFilter'
import { useRowBusy } from '../lib/useRowBusy'
import { ACTION_FAILED } from '../lib/failure'
import { agoLabel } from '../lib/relativeTime'
import { useIsAdmin } from '../lib/useAgentRole'
import { visitorNamer } from '../lib/visitorLabel'
import { SCREEN } from '../lib/screenNames'
import { personName } from '../lib/personName'
import { useAnnouncer } from '../lib/useAnnouncer'

const STATUS_LABEL: Record<string, string> = { pending: '대기 중', claimed: '진행 중', resolved: '완료' }
const STATUS_VARIANT: Record<string, 'destructive' | 'default' | 'success'> = { pending: 'destructive', claimed: 'default', resolved: 'success' }
const ROLE_LABEL: Record<string, string> = { user: '손님', assistant: 'AI', human_agent: '상담원' }
const ROLE_BUBBLE: Record<string, string> = { user: 'self-start bg-muted', assistant: 'self-end bg-raised border border-line-soft', human_agent: 'self-end bg-ok/15 border border-ok/50' }

/** 처리 중 단추: disabled 로 끄면 초점이 body 로 빠진다(#504). 눌려도 아무 일 없게 aria-disabled 로 둔다. */
const busyProps = (busy: boolean, extra?: string) => ({
  'aria-disabled': busy || undefined,
  className: cn(extra, busy && 'aria-[disabled=true]:pointer-events-none aria-[disabled=true]:opacity-50') || undefined,
})

/**
 * 동작이 끝난 뒤 초점을 둘 곳의 요청(#504). 누른 요소(origin)를 기억해 두고, 끝났을 때 초점이 그 요소에 있거나 body 로 빠졌을 때만 옮긴다 —
 * 그 사이 사용자가 다른 곳으로 옮겼으면 빼앗지 않는다.
 * input: 새로 열린 답 입력칸. after-close: 카드가 사라진 뒤 다음 카드의 첫 단추, 없으면 제목.
 * keep: 동작이 끝나 한 번 그린 뒤에도 사건(입력칸이 그려짐·카드가 사라짐)이 올 때까지 살려 둔다(#535).
 * 동작이 성공했어도 첫 재조회가 옛 목록을 줄 수 있어, settled 로 버리면 늦게 오는 사건을 놓친다.
 */
type FocusReq = { kind: 'input' | 'after-close'; escId: string; origin: HTMLElement | null; nextId: string | null; settled: boolean; keep: boolean }

type ChatMsg = { id?: string; role: string; content: string; created_at?: string; localId?: number }

let nextLocalId = 0
const newLocalId = () => ++nextLocalId

/**
 * 서버 대화에 화면이 받아 둔 말(SSE 로 온 방문자 말·내가 보낸 말)을 합친다(#507).
 * 받아 둔 말에 메시지 id 가 있으면 id 로만 짝짓는다 — 같은 문장을 다시 보내도 새 말이다. id 가 없는 옛 이벤트만
 * 서버가 같은 말을 이미 갖고 있으면(role·내용이 같은 것 하나당 하나) 중복으로 본다.
 */
export function mergeMessages(server: ChatMsg[], local: ChatMsg[]): ChatMsg[] {
  const used = new Set<number>()
  const serverIds = new Set(server.map(s => s.id).filter(Boolean))
  const extra = local.filter(l => {
    if (l.id) return !serverIds.has(l.id)
    const i = server.findIndex((s, idx) => !used.has(idx) && s.role === l.role && s.content === l.content)
    if (i < 0) return true
    used.add(i)
    return false
  })
  return extra.length ? [...server, ...extra] : server
}

/** 위젯이 사람 넘김 때 방문자에게 보이는 안내(widget ChatWidget.tsx 와 같은 문장). 상담원은 방문자가 무엇을 들었는지 알아야 한다(#506). */
const VISITOR_HANDOFF_NOTICE = '잠시만 기다려 주세요. 상담원과 연결 중입니다.'

function Bubbles({ messages }: { messages: ChatMsg[] }) {
  return <>
    {messages.map(m => (
      <div key={m.id || `${m.role}-${m.created_at}`} className={cn('flex flex-col', m.role === 'user' ? 'items-start' : 'items-end')}>
        <span className="mb-0.5 text-[10px] text-muted-foreground">{ROLE_LABEL[m.role] || m.role}</span>
        <div className={cn('max-w-[80%] break-words rounded-lg px-2.5 py-1.5 text-sm leading-relaxed', ROLE_BUBBLE[m.role] || 'self-start bg-muted')}>{m.role === 'assistant' ? <Markdown>{m.content}</Markdown> : m.content}</div>
      </div>
    ))}
  </>
}

/** 최근 대화가 시작하는 자리(#642): 손님이 마지막에 잇달아 한 말의 첫 줄. 그 앞은 「이전 대화」로 접는다. 손님 말이 없으면 접지 않는다. */
export function recentStart(messages: { role: string }[]): number {
  let i = messages.map(m => m.role).lastIndexOf('user')
  while (i > 0 && messages[i - 1].role === 'user') i -= 1
  return Math.max(i, 0)
}

function ChatHistory({ messages, notice }: { messages: ChatMsg[]; notice?: { text: string; at: string } }) {
  const bottomRef = useRef<HTMLDivElement>(null)
  useEffect(() => { scrollLogToBottom(bottomRef.current) }, [messages])

  const noticeLine = notice && (
    <p data-testid="visitor-notice" className="self-center text-center text-[11px] text-muted-foreground">손님이 받은 안내 · {formatDateTime(notice.at)} · {notice.text}</p>
  )
  if (!messages.length) return <>{noticeLine}<p className="py-2 text-center text-xs text-muted-foreground">대화 내역 없음</p></>

  return (
    <div data-log-scroll className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
      {noticeLine}
      <Bubbles messages={messages} />
      <div ref={bottomRef} />
    </div>
  )
}

/** 진행 중 상담에서 이만큼 활동이 없으면 카드를 강조한다(떠난 방문자 카드를 찾기 쉽게, #467). */
export const STALE_ACTIVITY_MS = 30 * 60 * 1000

const CLAIM_HINT = '대기 중인 요청을 내가 맡습니다'
const TAKEOVER_HINT = '진행 중인 손님 대화에 끼어듭니다'

const SEND_FAILED = '보내지 못했습니다. 연결을 확인하고 다시 보내 주세요.'

/** 맡은 사람이 아니거나(403) 상담 상태가 어긋난(409) 거절 — 다시 시도해도 같다. */
const isStateRefusal = (status: number) => status === 403 || status === 409

const CLOSE_CONFIRM = '대화를 끝낼까요? 손님에게 「대화를 마쳤습니다」가 가고 더 보낼 수 없습니다.'

/** 상담 동작(메시지·AI에게 넘기기·끝내기)이 거절됐을 때의 문구(#370). */
export function escalationActionError(status: number): string {
  if (status === 403) return '다른 상담원이 맡은 상담입니다.'
  if (status === 409) return '이미 끝났거나 아직 수락하지 않은 상담입니다.'
  return '요청을 처리하지 못했습니다.'
}

function EscalationCard({ esc, visitorName, active, many = false, standalone = false, lastActivity, onUpdate, incomingMessage, syncKey = 0, focusReq = null, onFocusRequest, onFocusSettled, onFocusUsed, onEnded, onAnnounce }: {
  esc: EscalationOut; visitorName: string; active: boolean | null; many?: boolean; standalone?: boolean; lastActivity: string; onUpdate: () => Promise<void>; incomingMessage: ChatMsg | null; syncKey?: number
  focusReq?: FocusReq | null; onFocusRequest?: (kind: FocusReq['kind'], escId: string, origin: HTMLElement | null, keep?: boolean) => void
  onFocusSettled?: () => void; onFocusUsed?: () => void; onEnded?: () => void
  /** 화면의 낭독 줄(#658). */
  onAnnounce?: (text: string) => void
}) {
  const isPending = esc.status === 'pending'
  const isClaimed = esc.status === 'claimed'
  const canSend = isClaimed && !!esc.claimed_by_me
  const isAdmin = useIsAdmin()
  // 넘기기·끝내기: 맡은 사람, 또는 Admin(서버 규칙, #370·#471). 대기 카드는 Admin 만 수락 없이 끝낸다.
  const canResolve = canSend || (isClaimed && isAdmin)
  const [msg, setMsg] = useState('')
  const { isRowBusy, runRow } = useRowBusy()
  const [sending, setSending] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)
  // 카드 안 알림: status(상태가 바뀜 — 남이 맡음) 또는 alert(실패). 브라우저 alert() 는 쓰지 않는다(#506).
  const [notice, setNotice] = useState<{ tone: 'status' | 'alert'; text: string; focus?: boolean } | null>(null)
  const [closing, setClosing] = useState<HTMLElement | null>(null)
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  // 앞 대화를 못 받으면 「대화 내역 없음」이 아니라 오류와 「다시 시도」를 보인다(#412).
  const history = useLoad<ChatMsg[]>(async () => {
    const data = await getEscalationMessages(esc.id)
    return Array.isArray(data) ? data : []
  }, [esc.id])
  // 서버에서 받은 대화 + 화면이 따로 받아 둔 말. 재조회 응답이 늦게 와도 받아 둔 말이 사라지지 않는다(#418).
  const [local, setLocal] = useState<ChatMsg[]>([])
  const addLocal = (m: ChatMsg) => setLocal(prev => (prev.some(p => (m.localId !== undefined && p.localId === m.localId) || (!!m.id && p.id === m.id)) ? prev : [...prev, m]))
  const messages = useMemo(() => mergeMessages(history.data ?? [], local), [history.data, local])
  // 답할 말이 먼저 보이게 최근 대화만 펴 두고 그 앞은 펼쳐 읽는다(#642).
  const start = recentStart(messages)
  const recent = useMemo(() => messages.slice(start), [messages, start])
  const [earlierOpen, setEarlierOpen] = useState(false)
  // 재연결·15초 재조회 때 서버의 대화로 다시 채운다(#414). 처음 그릴 때는 위 useLoad 가 받는다.
  const reloadHistory = history.reload
  useEffect(() => { if (syncKey > 0) void reloadHistory() }, [syncKey, reloadHistory])
  const typingDebounceRef = useRef<number | undefined>(undefined)
  const [typingDenied, setTypingDenied] = useState(false)
  useEffect(() => { setTypingDenied(false) }, [esc.status, esc.claimed_by_me])

  useEffect(() => {
    if (incomingMessage) addLocal(incomingMessage)
  }, [incomingMessage])

  // 손님 말이 늘 때만 알린다(#658) — 실시간 사건이든 끊긴 사이를 메우는 재조회든. 처음 받은 대화는 새 말이 아니다.
  const customerWords = history.data ? messages.filter(m => m.role === 'user').length : null
  const heardWords = useRef<number | null>(null)
  useEffect(() => {
    if (customerWords === null) return
    if (heardWords.current !== null && customerWords > heardWords.current) onAnnounce?.(`${visitorName} 새 말`)
    heardWords.current = customerWords
  }, [customerWords]) // eslint-disable-line react-hooks/exhaustive-deps

  // 수락·상담 시작 뒤에는 새로 열린 답 입력칸으로 초점을 옮긴다(#401). 누른 곳에 있거나 body 로 빠졌을 때만(#504).
  useEffect(() => {
    if (focusReq?.kind === 'input' && canSend && inputRef.current) {
      focusSettled(inputRef.current, focusReq.origin)
      onFocusUsed?.()
    }
  })

  // 남이 먼저 맡았다는 안내가 그려지면 거기로 초점을 옮긴다 — 재조회 뒤 「수락하기」가 사라져 돌아갈 단추가 없다(#535).
  useEffect(() => {
    if (notice?.focus) focusSettled(noticeRef.current, cardRef.current)
  }, [notice])

  const handleClaim = async (btn: HTMLElement) => {
    setNotice(null)
    const res = await claimEscalation(esc.id)
    if (res.ok) { onAnnounce?.(`${visitorName} 상담을 맡았습니다.`); onFocusRequest?.('input', esc.id, btn); await onUpdate() }
    else {
      if (res.status === 409) {
        // 카드가 목록에서 사라지는 경우(이미 끝남)는 다음 카드·제목으로, 남아 있으면 안내 문구로.
        onFocusRequest?.('after-close', esc.id, btn, false)
        setNotice({ tone: 'status', text: '다른 상담원이 맡았습니다.', focus: true })
        await onUpdate()
      } else { setNotice({ tone: 'alert', text: ACTION_FAILED }); focusSettled(btn, btn) }
    }
    onFocusSettled?.()
  }

  const handleMsgChange = (e: ChangeEvent<HTMLInputElement>) => {
    setMsg(e.target.value)
    setSendFailed(false)
    clearTimeout(typingDebounceRef.current)
    if (!canSend || typingDenied) return
    typingDebounceRef.current = window.setTimeout(async () => {
      const res = await sendTypingIndicator(esc.id)
      // 403·409 는 상태가 바뀐 것(남이 맡음·끝남) — 목록 갱신 전까지 더 보내지 않는다. 일시 오류는 다음 입력에서 다시 보낸다(#398).
      if (isStateRefusal(res.status)) setTypingDenied(true)
    }, 500)
  }

  const handleSend = async () => {
    if (sending || !msg.trim()) return
    clearTimeout(typingDebounceRef.current)
    setSending(true)
    setSendFailed(false)
    const content = msg.trim()
    setMsg('')
    const res = await sendEscalationMessage(esc.id, content)
    setSending(false)
    // 보내는 동안 입력칸·단추는 disabled 가 아니라 readOnly·aria-disabled 라 초점이 남는다. 단추로 보냈다면 입력칸으로 돌아온다(#535).
    if (!res.ok) {
      setMsg(content)
      if (!isStateRefusal(res.status)) { setSendFailed(true); focusSettled(inputRef.current, cardRef.current); return }
      setNotice({ tone: 'alert', text: escalationActionError(res.status) })
      onUpdate()
      return
    }
    addLocal({ id: res.messageId, role: 'human_agent', content, created_at: new Date().toISOString(), localId: newLocalId() })
    onAnnounce?.('보냈습니다')
    focusSettled(inputRef.current, cardRef.current)
  }

  // 끝내기·넘기기로 카드가 사라지면 초점이 갈 곳이 없다 — 부모가 다음 카드·제목으로 옮긴다(#504). 실패하면 누른 단추로.
  // 끝내기는 화면 안 확인을 거친다. 확인·취소 모두 누른 단추로 초점을 돌려놓고 시작한다(#506).
  const askClose = (btn: HTMLElement) => { setNotice(null); setClosing(btn) }
  const cancelClose = () => { const btn = closing; setClosing(null); btn?.focus() }
  const confirmClose = () => {
    const btn = closing
    setClosing(null)
    if (!btn) return
    btn.focus()
    void runRow(esc.id, () => handleClose(btn))
  }
  const handleClose = async (btn: HTMLElement) => {
    onFocusRequest?.('after-close', esc.id, btn)
    const res = await closeEscalation(esc.id)
    if (res.ok) { onAnnounce?.(`${visitorName} 대화를 끝냈습니다.`); onEnded?.() } // 카드가 사라진다 — 말로 알린다(#684)
    if (!res.ok) { onFocusUsed?.(); setNotice({ tone: 'alert', text: res.status === 403 ? '맡은 상담원이나 관리자만 대화를 끝낼 수 있습니다.' : escalationActionError(res.status) }); focusSettled(btn, btn) }
    await onUpdate()
    onFocusSettled?.()
  }

  const handleResolve = async (btn: HTMLElement) => {
    setNotice(null)
    onFocusRequest?.('after-close', esc.id, btn)
    const res = await resolveEscalation(esc.id)
    if (res.ok) onAnnounce?.(`${visitorName} 대화를 AI에게 넘겼습니다.`)
    if (!res.ok) { onFocusUsed?.(); setNotice({ tone: 'alert', text: escalationActionError(res.status) }); focusSettled(btn, btn) }
    await onUpdate()
    onFocusSettled?.()
  }
  const who = (text: string) => (many ? { 'aria-label': `${text} · ${visitorName}` } : {})
  const row = (act: (btn: HTMLElement) => Promise<void>) => (e: { currentTarget: HTMLElement }) => {
    const btn = e.currentTarget
    void runRow(esc.id, () => act(btn))
  }

  const idleMs = Date.now() - new Date(lastActivity).getTime()
  const isStale = isClaimed && idleMs >= STALE_ACTIVITY_MS
  // 카드를 가르는 것은 손님의 마지막 말이다(#660) — 넘김 사유는 카드마다 같아 접어 둔다.
  const lastWords = [...messages].reverse().find(m => m.role === 'user')?.content ?? ''
  const wordsHead = lastWords && `“${lastWords.length > 20 ? `${lastWords.slice(0, 20)}…` : lastWords}”`
  const whoWithWords = [visitorName, wordsHead].filter(Boolean).join(' · ')
  const wordsId = `esc-words-${esc.id}`

  return (
    <Card ref={cardRef} role="article" aria-labelledby={`esc-head-${esc.id}`} aria-describedby={lastWords ? wordsId : undefined} data-esc-id={esc.id} data-stale={isStale || undefined} className={cn('mb-3', isPending && 'border-destructive/60 bg-destructive/5', isStale && 'border-amber-500/60 bg-amber-500/5')}>
      <CardContent className="space-y-2 pt-5">
        {/* 낭독: 「손님 · 21:50 대기 중 자리 비움」 — 이름·상태·접속이 한 줄에 읽힌다(#505). 쉼표는 글로 넣지 않는다(#605). */}
        <div id={`esc-head-${esc.id}`} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="min-w-0 break-all text-sm font-semibold" data-testid="visitor-name">{visitorName}</span>
          <span className="flex shrink-0 items-center gap-1">
            {' '}
            <Badge variant={STATUS_VARIANT[esc.status] || 'secondary'}>{STATUS_LABEL[esc.status]}</Badge>
            {active !== null && <>{' '}<Badge variant={active ? 'success' : 'secondary'} data-testid="presence">{active ? '접속 중' : '자리 비움'}</Badge></>}
          </span>
        </div>
        {lastWords && <p id={wordsId} data-testid="last-words" className="line-clamp-2 break-words text-sm text-ink">“{lastWords}”</p>}
        <p className={cn('text-xs', isStale ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>마지막 활동 {agoLabel(lastActivity)}</p>
        {isClaimed && esc.claimed_by_name && <p className="break-words text-xs text-muted-foreground">담당 · <span data-testid="claimed-by">{personName(esc.claimed_by_name)}{esc.claimed_by_me ? ' (나)' : ''}</span></p>}
        {esc.flow_name && <p className="break-words text-xs text-muted-foreground">흐름 · <span data-testid="flow-name">{esc.flow_name}</span></p>}
        {esc.reason && (
          <details className="text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer py-1">넘긴 이유</summary>
            <p className="break-words">{esc.reason}</p>
          </details>
        )}

        {start > 0 && (
          <>
            <Button size="sm" variant="ghost" aria-expanded={earlierOpen} aria-controls={`esc-earlier-${esc.id}`} {...who(`이전 대화 ${start}개`)} onClick={() => setEarlierOpen(o => !o)}>
              <span aria-hidden="true" className="mr-1">{earlierOpen ? '▾' : '▸'}</span>이전 대화 {start}개
            </Button>
            <div id={`esc-earlier-${esc.id}`} role="group" aria-label="이전 대화" tabIndex={0} hidden={!earlierOpen} className={cn('max-h-60 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-2.5', earlierOpen && 'flex')}>
              {earlierOpen && <Bubbles messages={messages.slice(0, start)} />}
            </div>
          </>
        )}
        <div data-log-scroll role="group" aria-label="최근 대화" className="max-h-60 overflow-y-auto rounded-md bg-muted/40 p-2.5">
          {history.error && <LoadError className="mb-2" message={history.error} onRetry={history.reload} />}
          {history.data || (history.error && local.length > 0)
            ? <ChatHistory messages={recent} notice={esc.trigger_type === 'agent' ? undefined : { text: VISITOR_HANDOFF_NOTICE, at: esc.created_at }} />
            : !history.error && <p className="py-2 text-center text-xs text-muted-foreground">불러오는 중...</p>}
        </div>

        {isClaimed && !canSend && <p className="text-xs text-muted-foreground">다른 상담원이 맡은 상담</p>}
        {canSend && <div className="flex gap-2">
          <Input ref={inputRef} aria-label={many ? `${visitorName}에게 보낼 답` : '손님에게 보낼 답'} className="flex-1" value={msg} onChange={handleMsgChange}
            placeholder="손님에게 메시지 전송..." onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && handleSend()} readOnly={sending} aria-busy={sending || undefined} />
          <Button onClick={handleSend} {...busyProps(sending || !msg.trim())}>전송</Button>
        </div>}
        {canSend && sendFailed && <p role="alert" className="text-sm text-destructive">{SEND_FAILED}</p>}

        {/* 같은 이름의 단추가 카드마다 되풀이된다 — 카드가 둘 이상이면 이름에 손님을 넣어 낭독으로 가른다(#506). */}
        <div className="flex flex-wrap items-center gap-2">
          {isPending && <>
            <Button size="sm" title={CLAIM_HINT} aria-describedby={`claim-hint-${esc.id}`} {...(many ? { 'aria-label': `수락하기 · ${whoWithWords}` } : {})} {...busyProps(isRowBusy(esc.id))} onClick={row(handleClaim)}>수락하기</Button>
            <span id={`claim-hint-${esc.id}`} hidden>{CLAIM_HINT}</span>
          </>}
          {isClaimed && canResolve && <Button size="sm" variant="outline" {...who('AI에게 넘기기')} {...busyProps(isRowBusy(esc.id))} onClick={row(handleResolve)}>AI에게 넘기기</Button>}
          {((isPending && isAdmin) || (isClaimed && canResolve)) && <Button size="sm" variant="outline" {...who('대화 끝내기')} {...busyProps(isRowBusy(esc.id))} onClick={e => askClose(e.currentTarget)}>대화 끝내기</Button>}
          {!standalone && <Button size="sm" variant="ghost" aria-label={`${visitorName} 단독 보기`} onClick={() => navigate(`/tenant/hitl/${esc.id}`)}>단독 보기</Button>}
        </div>
        {notice && <p ref={noticeRef} tabIndex={-1} role={notice.tone} className={cn('text-sm focus:outline-none', notice.tone === 'alert' ? 'text-destructive' : 'text-muted-foreground')}>{notice.text}</p>}
        {closing && <HitlCloseConfirm visitorName={[visitorName, wordsHead].filter(Boolean).join(' ')} message={CLOSE_CONFIRM} onConfirm={confirmClose} onCancel={cancelClose} />}
      </CardContent>
    </Card>
  )
}

// 다른 대화의 채팅 내역을 takeover 없이 읽기 전용으로 펼친다(getSessionMessages는 테넌트 스코프).
function SessionHistoryInline({ sessionId }: { sessionId: string }) {
  const { data: messages, error, reload } = useLoad<ChatMsg[]>(async () => {
    const d = await getSessionMessages(sessionId)
    return Array.isArray(d) ? (d as ChatMsg[]) : []
  }, [sessionId])
  return (
    <div data-log-scroll className="mt-2 max-h-60 overflow-y-auto rounded-md bg-muted/40 p-2.5">
      {error
        ? <LoadError message={error} onRetry={reload} />
        : messages === undefined
          ? <p className="py-2 text-center text-xs text-muted-foreground">불러오는 중...</p>
          : <ChatHistory messages={messages} />}
    </div>
  )
}

// 세션 콘솔(ADR-0017): 상단 = 진행 중 상담(escalation 카드, claim/message/resolve 보존),
// 하단 = 다른 대화 목록(활성 먼저) + 임의 takeover. /tenant/hitl/:escalationId는 단독 딥링크.
export default function HitlTab() {
  const { escalationId } = useParams<{ escalationId?: string }>()
  const navigate = useNavigate()
  const [flowId, setFlowId] = useState('')
  const [incomingBySession, setIncomingBySession] = useState<Record<string, ChatMsg>>({})
  const [takingOver, setTakingOver] = useState<string | null>(null)
  // 끝난 대화: 서버 목록의 `ended_at`(다른 상담원이 끝낸 것 포함, #576)에 더해, 이 화면에서 방금 끝냈거나 상담 시작이 「끝난 대화」(410)로 거절된 세션.
  // 「다른 대화」에서 「끝남」 배지만 달고 상담 시작 단추는 없앤다(#536).
  const [endedSessions, setEndedSessions] = useState<Set<string>>(new Set())
  const markEnded = (sessionId: string) => setEndedSessions(prev => (prev.has(sessionId) ? prev : new Set(prev).add(sessionId)))
  const [takeoverError, setTakeoverError] = useState<{ sessionId: string; message: string } | null>(null)
  const [focusReq, setFocusReq] = useState<FocusReq | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const visibleIdsRef = useRef<string[]>([])
  const takingOverRef = useRef(false)
  // 상담 시작이 남에게 앞질러졌을 때 같은 상태 알림(브라우저 alert() 대신, #506).
  const [consoleNotice, setConsoleNotice] = useState('')
  // 상담 시작이 409·410 으로 끝나면 누른 단추가 그대로이거나(409) 사라진다(410) — 초점은 알림 칸으로(#571). 알림이 그려진 뒤에 옮긴다.
  const consoleNoticeRef = useRef<HTMLParagraphElement>(null)
  const noticeFocusBtn = useRef<HTMLElement | null>(null)
  const [noticeFocusTick, setNoticeFocusTick] = useState(0)
  const notifyConsole = (text: string, btn: HTMLElement) => { setConsoleNotice(text); noticeFocusBtn.current = btn; setNoticeFocusTick(n => n + 1) }
  useEffect(() => {
    const btn = noticeFocusBtn.current
    if (!btn) return
    noticeFocusBtn.current = null
    focusSettled(consoleNoticeRef.current, btn)
  }, [noticeFocusTick])
  const [historyOpen, setHistoryOpen] = useState<Set<string>>(new Set())
  const esRef = useRef<StreamHandle | null>(null)
  const [streamDown, setStreamDown] = useState(false)
  const [syncKey, setSyncKey] = useState(0)

  const toggleHistory = (sessionId: string) => {
    setHistoryOpen(prev => {
      const n = new Set(prev)
      if (n.has(sessionId)) n.delete(sessionId); else n.add(sessionId)
      return n
    })
  }

  // 흐름을 바꾸면 앞 흐름의 목록을 비우고 새로 받는다. 실패하면 「로딩 중」에 굳지 않고 오류와 「다시 시도」(#412).
  // 손님 이름은 첫 방문 시각이다(#660) — 모르는 손님이 목록에 나타날 때만 손님 목록을 다시 받는다.
  const visitorsRef = useRef<VisitorOut[]>([])
  const lists = useLoad<{ escalations: EscalationOut[]; sessions: SessionListItemOut[] }>(async () => {
    const f = flowId || undefined
    const [es, ss] = await Promise.all([listEscalations(f), listSessions(50, 0, f)])
    const escalations = Array.isArray(es) ? es : []
    const sessions = Array.isArray(ss) ? ss : []
    const known = new Set(visitorsRef.current.map(v => v.visitor_id))
    if ([...escalations, ...sessions].some(x => x.visitor_id && !known.has(x.visitor_id))) {
      try {
        const all = await listVisitors()
        if (Array.isArray(all)) visitorsRef.current = all
      } catch { /* failure-ok: 이름의 시각만 이 대화의 시작 시각으로 돌아간다 */ }
    }
    return { escalations, sessions }
  }, [flowId])
  const refresh = lists.reload
  const { region: liveRegion, announce } = useAnnouncer('hitl-live')
  // 처음 받은 목록 뒤에 새로 나타난 대기 요청만 알린다(#658). 흐름을 바꾸면 목록이 비므로 다시 처음이다.
  const heardPending = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!lists.data) { heardPending.current = null; return }
    const pendingIds = lists.data.escalations.filter(e => e.status === 'pending').map(e => e.id)
    const heard = heardPending.current
    if (!heard) { heardPending.current = new Set(pendingIds); return }
    const fresh = pendingIds.filter(id => !heard.has(id))
    fresh.forEach(id => heard.add(id))
    if (fresh.length > 0) announce(`새 상담 요청 ${fresh.length}건`)
  }, [lists.data, announce])
  // presence 델타는 받아 둔 목록의 active 를 바로 고친다 — 다음 재조회가 진실원천으로 다시 덮는다.
  const setActive = (sessionId: string, active: boolean) => lists.setData(d => d && {
    ...d, sessions: d.sessions.map(s => (s.session_id === sessionId ? { ...s, active } : s)),
  })

  useEffect(() => {
    // presence 델타(ephemeral pub/sub)는 콘솔 미구독 순간(탭 전환·재연결·배포)에 놓칠 수 있다.
    // 자가치유 진실원천(active_sessions, TTL 20s)을 주기적으로 재조정해 stale "접속 중"을 자동 보정한다.
    // 같은 때 열린 카드의 대화도 다시 받는다 — 실시간 연결이 끊긴 사이에 온 방문자 말을 채운다(#414).
    const resync = () => { void refresh(); setSyncKey(n => n + 1) }
    const reconcile = setInterval(resync, 15000)
    esRef.current = openEscalationStream((event) => {
      if (event.type === 'visitor_message') {
        const msg: ChatMsg = { id: event.message_id || undefined, role: 'user', content: event.content, created_at: new Date().toISOString(), localId: newLocalId() }
        setIncomingBySession(prev => ({ ...prev, [event.session_id]: msg }))
      } else if (event.type === 'session_connected') {
        setActive(event.session_id, true)
      } else if (event.type === 'session_disconnected') {
        setActive(event.session_id, false)
      } else {
        refresh() // hitl_new/claimed/resolved 등 → 목록 갱신
      }
    }, (status) => {
      setStreamDown(status === 'reconnecting')
      if (status === 'open') resync()
    })
    return () => { clearInterval(reconcile); esRef.current?.close() }
  }, [])

  const changeFlow = (id: string) => setFlowId(id)

  const requestFocus = (kind: FocusReq['kind'], escId: string, origin: HTMLElement | null, keep = true) => {
    const ids = visibleIdsRef.current
    const nextId = kind === 'after-close' ? (ids[ids.indexOf(escId) + 1] ?? null) : null
    setFocusReq({ kind, escId, origin, nextId, settled: false, keep })
  }
  const settleFocus = () => setFocusReq(r => r && { ...r, settled: true })

  // 카드가 사라진 뒤(끝내기·넘기기) 다음 카드의 첫 단추, 없으면 제목으로(#504). 끝낸 카드가 아직 든 옛 재조회가 먼저 그려져도
  // 카드가 사라지는 때까지 요청을 살려 둔다(#535). 자식 카드의 effect 가 먼저 돈 뒤에 도는 부모 effect 라서, 카드가 입력칸으로 초점을 옮길 기회를 먼저 갖는다.
  useEffect(() => {
    if (!focusReq) return
    const esc = lists.data?.escalations.find(e => e.id === focusReq.escId)
    if (focusReq.kind === 'after-close' && lists.data && !esc) {
      const next = Array.from(document.querySelectorAll<HTMLElement>('[data-esc-id]')).find(el => el.dataset.escId === focusReq.nextId)
      const target = next?.querySelector<HTMLElement>('button:not([disabled]):not([aria-disabled="true"])') ?? headingRef.current
      focusSettled(target, focusReq.origin)
      setFocusReq(null)
    } else if (focusReq.settled) {
      // 입력칸 요청은 수락 뒤 첫 재조회가 아직 「대기」를 줘도 입력칸이 그려질 때까지 산다. 카드가 없거나 남이 맡았으면 끝난 것이다.
      const over = focusReq.kind === 'input' ? !esc || esc.status === 'resolved' || (esc.status === 'claimed' && !esc.claimed_by_me) : !focusReq.keep
      if (over) setFocusReq(null)
    }
  })

  const header = (
    <div className="mb-4">
    <div className="flex items-center justify-between">
      <h1 ref={headingRef} tabIndex={-1} className="text-lg font-semibold focus:outline-none">{SCREEN.hitl}</h1>
      <div className="flex gap-2">
        {escalationId && <Button size="sm" variant="ghost" onClick={() => navigate('/tenant/hitl')}>← 전체 보기</Button>}
        <FlowFilter value={flowId} onChange={changeFlow} />
        <Button size="sm" variant="outline" onClick={() => void refresh()}>새로고침</Button>
      </div>
    </div>
    {streamDown && <p role="status" className="mt-2 text-sm text-destructive">실시간 연결이 끊겼습니다 — 다시 연결 중</p>}
    {liveRegion}
    </div>
  )

  if (!lists.data) {
    return (
      <div className="max-w-3xl">
        {header}
        {lists.error
          ? <LoadError message={lists.error} onRetry={refresh} />
          : <p className="text-sm text-muted-foreground">로딩 중...</p>}
      </div>
    )
  }
  const { escalations, sessions } = lists.data
  const activeIds = new Set(sessions.filter(s => s.active).map(s => s.session_id))
  const knownIds = new Set(sessions.map(s => s.session_id))

  const escSessionIds = new Set(escalations.map(e => e.session_id))
  // 카드의 마지막 활동은 그 세션의 last_activity(없으면 상담이 생긴 때). 오래 조용한 카드가 위로 온다(#467).
  const activityBySession = new Map(sessions.map(s => [s.session_id, s.last_activity]))
  const lastActivityOf = (e: EscalationOut) => activityBySession.get(e.session_id) ?? e.created_at
  const visibleEsc = (escalationId ? escalations.filter(e => e.id === escalationId) : [...escalations])
    .sort((a, b) => Date.parse(lastActivityOf(a)) - Date.parse(lastActivityOf(b)))
  visibleIdsRef.current = visibleEsc.map(e => e.id)
  // 다른 대화 = 진행 중 상담이 없는 세션. 활성(SSE) 먼저, 그다음 최근순.
  // 끝난 대화는 아래로, 나머지는 새 대화가 위로(오래 쌓인 줄에 새 대화가 묻히지 않게, #576).
  const isEnded = (s: { session_id: string; ended_at?: string | null }) => !!s.ended_at || endedSessions.has(s.session_id)
  const otherSessions = escalationId ? [] : sessions
    .filter(s => !escSessionIds.has(s.session_id))
    .sort((a, b) =>
      (Number(isEnded(a)) - Number(isEnded(b))) ||
      (Number(activeIds.has(b.session_id)) - Number(activeIds.has(a.session_id))) ||
      b.last_activity.localeCompare(a.last_activity))

  // 카드와 「다른 대화」가 같은 규칙으로 방문자를 부른다 — 같은 분에 시작한 손님은 꼬리표로 가른다(#505).
  const startedAt = new Map(sessions.map(s => [s.session_id, s.created_at]))
  const nameOf = visitorNamer([
    ...visitorsRef.current.map(v => ({ visitorId: v.visitor_id, firstSeenAt: v.first_seen_at as string | null | undefined })),
    ...escalations.map(e => ({ visitorId: e.visitor_id, firstSeenAt: startedAt.get(e.session_id) ?? e.created_at })),
    ...otherSessions.map(s => ({ visitorId: s.visitor_id, firstSeenAt: s.created_at })),
  ])

  const handleTakeover = async (sessionId: string, btn: HTMLElement) => {
    if (takingOverRef.current) return
    takingOverRef.current = true
    setTakingOver(sessionId)
    setTakeoverError(null)
    setConsoleNotice('')
    try {
      const r = await takeoverSession(sessionId)
      setTakingOver(null)
      if (r.status === 409) { notifyConsole('이미 다른 상담원이 상담 중인 대화입니다.', btn); return }
      if (r.status === 410) { markEnded(sessionId); await refresh(); notifyConsole('이미 끝난 대화입니다.', btn); return }
      if (!r.ok) { setTakeoverError({ sessionId, message: ACTION_FAILED }); focusSettled(btn, btn); return }
      announce(`${nameOf(sessions.find(s => s.session_id === sessionId)?.visitor_id, sessionId)} 상담을 시작했습니다.`)
      if (r.escalation_id) requestFocus('input', r.escalation_id, btn)
      await refresh()
      settleFocus()
    } finally {
      takingOverRef.current = false
    }
  }

  return (
    <div className="max-w-3xl">
      {header}
      {/* 목록을 받은 뒤 다시 받기(새로고침·15초 재조회)가 실패하면 지금 목록이 낡았음을 알린다. */}
      {lists.error && <LoadError className="mb-3" message={lists.error} onRetry={refresh} />}
      {consoleNotice && <p ref={consoleNoticeRef} tabIndex={-1} role="status" className="mb-3 text-sm text-muted-foreground focus:outline-none">{consoleNotice}</p>}

      {/* ── 진행 중 상담(escalation) ── */}
      {visibleEsc.length === 0 ? (
        escalationId ? (
          // 주소의 상담이 목록에 없다 — 잘못된 주소이거나 이미 끝난 상담이다(#506).
          <p role="status" className="text-sm text-muted-foreground">찾을 수 없거나 이미 끝난 상담입니다.</p>
        ) : <p className="text-sm text-muted-foreground">진행 중인 상담이 없습니다.</p>
      ) : (
        visibleEsc.map(esc => (
          <EscalationCard key={esc.id} esc={esc} visitorName={nameOf(esc.visitor_id, esc.session_id)} active={knownIds.has(esc.session_id) ? activeIds.has(esc.session_id) : null}
            many={visibleEsc.length > 1} standalone={!!escalationId}
            lastActivity={lastActivityOf(esc)} onUpdate={refresh} syncKey={syncKey} incomingMessage={incomingBySession[esc.session_id] ?? null}
            focusReq={focusReq?.escId === esc.id ? focusReq : null} onFocusRequest={requestFocus} onFocusSettled={settleFocus} onFocusUsed={() => setFocusReq(null)} onEnded={() => markEnded(esc.session_id)} onAnnounce={announce} />
        ))
      )}

      {/* ── 다른 대화(임의 takeover) ── */}
      {!escalationId && (
        <div className="mt-8 border-t border-border pt-4">
          <h4 className="mb-2 text-sm font-semibold">다른 대화</h4>
          {otherSessions.length === 0 ? (
            <p className="text-xs text-muted-foreground">표시할 다른 대화가 없습니다.</p>
          ) : (
            <ul className="space-y-1.5">
              {otherSessions.map(s => {
                const isActive = activeIds.has(s.session_id)
                const open = historyOpen.has(s.session_id)
                const ended = isEnded(s)
                const name = nameOf(s.visitor_id, s.session_id)
                return (
                  <li key={s.session_id} data-visitor-id={s.visitor_id}
                    className="rounded-md border border-border bg-card px-3 py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 max-w-full break-all font-medium" data-testid="visitor-name">{name}</span>
                      {ended
                        ? <Badge variant="secondary" data-testid="ended">끝남</Badge>
                        : <Badge variant={isActive ? 'success' : 'secondary'}>{isActive ? '접속 중' : '자리 비움'}</Badge>}
                      <span className="min-w-0 max-w-full break-words text-xs text-muted-foreground" data-testid="flow-name">{s.flow_name ?? '—'}</span>
                      <span className="text-xs text-muted-foreground sm:ml-auto">{formatDateTime(s.last_activity)}</span>
                    </div>
                    {s.first_message && <p className="mt-1 break-words text-xs text-ink" data-testid="first-message">“{s.first_message}”</p>}
                    {/* 단추는 행 끝에 같은 폭으로 모인다 — 390 에서도 행마다 같은 자리다. 이름에 손님이 들어가 단추 목록에서 가른다. */}
                    <div className="mt-1.5 flex justify-end gap-2">
                      <Button size="sm" variant="ghost" className="min-w-24" aria-label={`${open ? '내역 닫기' : '내역 보기'} · ${name}`} onClick={() => toggleHistory(s.session_id)}>
                        {open ? '내역 닫기' : '내역 보기'}
                      </Button>
                      {!ended && isActive && <>
                        <Button size="sm" variant="outline" title={TAKEOVER_HINT} aria-label={`${takingOver === s.session_id ? '연결 중…' : '상담 시작'} · ${name}`} aria-describedby={`takeover-hint-${s.session_id}`} {...busyProps(takingOver === s.session_id, 'min-w-24')}
                          onClick={e => void handleTakeover(s.session_id, e.currentTarget)}>
                          {takingOver === s.session_id ? '연결 중…' : '상담 시작'}
                        </Button>
                        <span id={`takeover-hint-${s.session_id}`} hidden>{TAKEOVER_HINT}</span>
                      </>}
                    </div>
                    {takeoverError?.sessionId === s.session_id && <p role="alert" className="mt-1 text-sm text-destructive">{takeoverError.message}</p>}
                    {open && <SessionHistoryInline sessionId={s.session_id} />}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
