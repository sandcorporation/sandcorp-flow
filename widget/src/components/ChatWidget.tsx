import { useState, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react'
import type { CSSProperties } from 'react'
import Markdown from './Markdown'
import { realTransport, API_BASE, flowParam } from '../transport'
import type { ChatTransport, EventSourceLike } from '../transport'

interface ChatMessage {
  role: string
  content: string
  agentName?: string
}

type TypingActor = null | 'ai' | 'human_agent'
type Status = 'connecting' | 'ready' | 'streaming' | 'error' | 'closed' | 'ended'

export const CLOSED_NOTICE = '지금 열려 있지 않은 상담입니다.'
export const NOT_READY_NOTICE = '아직 준비 중입니다. 조금 뒤에 다시 와 주세요.'
const SEND_FAILED_NOTICE = '메시지를 보내지 못했습니다. 잠시 후 다시 보내 주세요.'
const TURN_FAILED_NOTICE = '응답 생성 중 오류가 발생했습니다. 다시 시도해 주세요.'
// 턴 오류는 서버 문장이 아니라 code 로 위젯 낱말표에서 고른다 — 모르는 code·code 없음은 일반 문구(#549).
export const TURN_ERRORS: Record<string, string> = {
  turn_failed: TURN_FAILED_NOTICE,
  llm_unavailable: 'AI 모델이 지금 답하지 못합니다. 잠시 뒤 다시 시도해 주세요.',
  rate_limited: '요청이 많습니다. 잠시 뒤 다시 시도해 주세요.',
}
const ENDED_NOTICE = '대화를 마쳤습니다.'
const JOINED_NOTICE = '상담원이 들어왔어요'
const WAITING_NOTICE = '잠시만 기다려 주세요. 상담원과 연결 중입니다.'
// 말한 사람은 화면에서는 좌우·색으로 가르지만 낭독으로는 모른다 — 말풍선마다 시각 숨김 라벨을 붙인다(#509).
const SPEAKER: Record<string, string> = { user: '나', assistant: 'AI', human_agent: '상담원', system: '안내' }
const srOnly: CSSProperties = { position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }
/** 상담원 이름 줄은 이어지는 말의 첫 말에만. 「상담원이 들어왔어요」 바로 뒤의 기본 이름은 같은 말이라 뺀다(#612). */
const showsAgentName = (messages: ChatMessage[], i: number): boolean => {
  const { role, agentName } = messages[i]
  const prev = messages[i - 1]
  if (role !== 'human_agent' || !agentName) return false
  if (prev?.role === 'human_agent' && prev.agentName === agentName) return false
  return !(agentName === SPEAKER.human_agent && prev?.content === JOINED_NOTICE)
}
/**
 * 다시 붙은 history 에 「연결 중」·「들어왔어요」 안내를 사건 자리에 끼운다(#643). 안내 줄은 이 화면에서만 만든 것이라 서버 history 에 없고,
 * 서버는 사건 시각을 주지 않으므로 말의 순서로 짐작한다 — 이번 상담은 마지막 AI 말 뒤에서 시작한다.
 * 「연결 중」은 그 뒤 첫 방문자 말 바로 아래(질문→대기), 「들어왔어요」는 첫 상담원 말 바로 위(입장→직원 답).
 * 상담원이 아직 말하지 않았으면 맨 끝이다. 환영 인사·앞선 대화는 건드리지 않는다.
 */
export const withHitlNotices = (history: ChatMessage[], joined: boolean): ChatMessage[] => {
  let start = 0
  history.forEach((m, i) => { if (m.role === 'assistant') start = i + 1 })
  const firstUser = history.findIndex((m, i) => i >= start && m.role === 'user')
  const waitAt = firstUser === -1 ? start : firstUser + 1
  const waiting: ChatMessage = { role: 'system', content: WAITING_NOTICE }
  const out = [...history.slice(0, waitAt), waiting]
  if (!joined) return [...out, ...history.slice(waitAt)]
  const rest = history.slice(waitAt)
  const firstAgent = rest.findIndex(m => m.role === 'human_agent')
  const at = firstAgent === -1 ? rest.length : firstAgent
  return [...out, ...rest.slice(0, at), { role: 'system', content: JOINED_NOTICE }, ...rest.slice(at)]
}
const Speaker = ({ role, name }: { role: string; name?: string }) => <span style={srOnly}>{(role === 'human_agent' && name) || SPEAKER[role] || role}: </span>
const DISCONNECTED_NOTICE = '연결이 끊겼습니다.'
// 처음부터 못 붙은 연결: 신원 확인을 쓰는 조직인데 주소에 hash 가 없을 때만 주소 탓이다(서버는 401). 그 밖은 손님이 할 일이 「잠시 뒤 다시」뿐이다(#549).
const NEVER_CONNECTED_ADDRESS_NOTICE = '이 주소로는 상담을 열 수 없습니다. 사이트 관리자에게 알려 주세요.'
const NEVER_CONNECTED_NOTICE = '연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'

/** 서버가 `event: error` 로 보낸 턴 실패인가. 연결 오류의 error 이벤트에는 data 가 없다. */
const isServerError = (ev: unknown): boolean =>
  typeof ev === 'object' && ev !== null && 'data' in ev && typeof ev.data === 'string'

interface ChatWidgetProps {
  slug: string
  visitorId: string
  hash?: string
  /** 흐름 키 주소(/chatbot/<slug>/<key>/)의 키. 없으면 기본 흐름(#246). */
  flowKey?: string
  /** resolve 가 준 가게 이름 — 연결 전부터 머리에 보인다(#549). */
  brandName?: string
  /** 신원 확인을 쓰는 조직인가(resolve) — 첫 연결 실패 문구를 가른다. */
  identityRequired?: boolean
  /** 주입 가능한 트랜스포트(기본=실제 백엔드). 랜딩 데모는 mock으로 토큰 스트리밍을 연출한다. */
  transport?: ChatTransport
}

/** 외부에서 메시지를 보낼 수 있는 imperative 핸들(랜딩 데모의 추천 칩 클릭용). */
export interface ChatWidgetHandle {
  send(text: string): void
}

const ChatWidget = forwardRef<ChatWidgetHandle, ChatWidgetProps>(function ChatWidget(
  { slug, visitorId, hash = '', flowKey = '', brandName: initialBrand = '', identityRequired = false, transport = realTransport }, ref
) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const [streamingText, setStreamingText] = useState('')
  const [isHitl, setIsHitl] = useState(false)
  // 상담원이 실제로 말을 건 뒤부터는 「연결 중」이 아니라 「상담 중」이다.
  const [agentJoined, setAgentJoined] = useState(false)
  const joinedRef = useRef(false)
  // 이벤트 처리기가 렌더를 기다리지 않고 읽는 사람 상담 표지 — 늦게 온 token·done 을 가르는 데 쓴다(#548).
  const hitlRef = useRef(false)
  // 연결을 다시 맺는 사건(처음 열기·다시 연결·새 대화)은 초점이 body 로 빠진다 — 입력칸이 켜지면 되돌린다(#548).
  const restoreFocusRef = useRef(true)
  const [closedNotice, setClosedNotice] = useState(CLOSED_NOTICE)
  const [inputFocused, setInputFocused] = useState(false)
  const connectedOnce = useRef(false)
  const [brandName, setBrandName] = useState(initialBrand)
  const [typingActor, setTypingActor] = useState<TypingActor>(null)
  const [errorNotice, setErrorNotice] = useState('')
  // 연결을 다시 맺는 사건(「다시 연결」·「새 대화 시작」·브라우저 online). 타이머 재시도는 쓰지 않는다(#508).
  const [connectEpoch, setConnectEpoch] = useState(0)
  const statusRef = useRef<Status>('connecting')
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  // 오류의 「다시 연결」·끝난 대화의 「새 대화 시작」 — 입력칸이 꺼지거나 사라질 때 초점이 갈 곳(#612).
  const nextActionRef = useRef<HTMLButtonElement | null>(null)
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const messagesRef = useRef<HTMLDivElement | null>(null)
  const eventSourceRef = useRef<EventSourceLike | null>(null)

  useEffect(() => {
    const es = transport.createEventSource(
      `${API_BASE}/api/chat/stream?slug=${encodeURIComponent(slug)}&visitor_id=${encodeURIComponent(visitorId)}&hash=${encodeURIComponent(hash)}${flowParam(flowKey)}`
    )
    eventSourceRef.current = es

    es.addEventListener('connected', (e) => {
      const data = JSON.parse(e.data)
      connectedOnce.current = true
      setSessionId(data.session_id)
      setStatus('ready')
      setErrorNotice('')
      if (data.brand_name) setBrandName(data.brand_name)
      if (data.history) {
        const history: ChatMessage[] = data.history
        if (data.is_hitl) {
          // 수락 여부는 서버가 안다(agent_joined, #529). 옛 서버는 상담원 말이 있었는지로 갈음한다.
          const joined = typeof data.agent_joined === 'boolean' ? data.agent_joined : history.some(m => m.role === 'human_agent')
          hitlRef.current = true
          setIsHitl(true)
          joinedRef.current = joined
          setAgentJoined(joined)
          // 안내 줄은 이 화면에서만 만든 것이라 history 에 없다 — 다시 붙으면 사건 순서 자리에 다시 만든다(#643).
          setMessages(withHitlNotices(history, joined))
        } else {
          // 끊긴 사이 상담원이 「AI에게 넘기기」를 했으면 hitl_end 를 못 받았다 — 표지를 되돌려야 뒤의 AI 답이 버려지지 않는다(#579).
          hitlRef.current = false
          setIsHitl(false)
          joinedRef.current = false
          setAgentJoined(false)
          setMessages(history)
        }
      } else if (data.welcome_message) {
        // 환영 인사만 보고 끊겼다 다시 붙으면 서버는 또 환영 인사를 준다 — 이미 있으면 붙이지 않는다.
        setMessages(msgs => msgs.some(m => m.role === 'assistant' && m.content === data.welcome_message)
          ? msgs
          : [...msgs, { role: 'assistant', content: data.welcome_message }])
      }
    })

    es.addEventListener('token', (e) => {
      const data = JSON.parse(e.data)
      setTypingActor(null)
      // 끝난 대화·사람이 맡은 대화에 늦게 온 AI 조각은 버린다(서버 쪽은 #528).
      if (statusRef.current === 'ended' || hitlRef.current) { setStreamingText(''); return }
      setStreamingText(prev => prev + data.content)
    })

    es.addEventListener('done', () => {
      setTypingActor(null)
      if (statusRef.current === 'ended' || hitlRef.current) { setStreamingText(''); return }
      setStreamingText(prev => {
        if (prev) {
          setMessages(msgs => [...msgs, { role: 'assistant', content: prev }])
        }
        return ''
      })
      setStatus('ready')
    })

    es.addEventListener('typing', (e) => {
      const data = JSON.parse(e.data)
      setTypingActor(data.actor)
      clearTimeout(typingTimerRef.current)
      typingTimerRef.current = setTimeout(() => setTypingActor(null), 3000)
    })

    es.addEventListener('hitl_start', (e) => {
      // 상담원이 먼저 넘겨받았으면(agent_joined, #529) 요청하지 않은 기다림 안내 없이 바로 「들어왔어요」다.
      const joined = !!(JSON.parse(e.data || '{}') as { agent_joined?: boolean }).agent_joined
      hitlRef.current = true
      setIsHitl(true)
      joinedRef.current = joined
      setAgentJoined(joined)
      setTypingActor(null)
      setStreamingText('')
      setStatus('ready')
      setMessages(msgs => [...msgs, { role: 'system', content: joined ? JOINED_NOTICE : WAITING_NOTICE }])
    })

    // 상담원이 수락(또는 넘겨받음)하면 첫 답장 전에도 「상담원 상담 중」으로 바뀌고 안내 줄이 붙는다(#509, #490).
    es.addEventListener('hitl_joined', () => {
      hitlRef.current = true
      setIsHitl(true)
      setAgentJoined(true)
      if (joinedRef.current) return
      joinedRef.current = true
      setMessages(msgs => [...msgs, { role: 'system', content: JOINED_NOTICE }])
    })

    es.addEventListener('hitl_message', (e) => {
      const data = JSON.parse(e.data)
      setTypingActor(null)
      clearTimeout(typingTimerRef.current)
      joinedRef.current = true
      setAgentJoined(true)
      setMessages(msgs => [...msgs, {
        role: 'human_agent',
        content: data.content,
        agentName: data.agent_display_name || '상담원',
      }])
    })

    es.addEventListener('hitl_end', () => {
      hitlRef.current = false
      joinedRef.current = false
      setIsHitl(false)
      setAgentJoined(false)
      setMessages(msgs => [...msgs, {
        role: 'system',
        content: 'AI 상담으로 전환되었습니다.',
      }])
    })

    // 사람이 대화를 마쳤다(#471): 마침 말을 남기고 입력을 막는다. 서버 세션도 끝나 새로고침하면 새 대화다.
    es.addEventListener('hitl_closed', () => {
      hitlRef.current = false
      statusRef.current = 'ended'
      joinedRef.current = false
      setIsHitl(false)
      setAgentJoined(false)
      setTypingActor(null)
      clearTimeout(typingTimerRef.current)
      setStreamingText('')
      setErrorNotice('')
      setStatus('ended') // 「대화를 마쳤습니다.」는 로그 줄이 아니라 status 로 한 번 읽힌다(#549)

    })

    // 턴 실패: 연결은 살아 있으니 반쯤 온 답을 버리고 입력만 다시 연다.
    es.addEventListener('error', (e) => {
      if (!isServerError(e)) return
      setTypingActor(null)
      setStreamingText('')
      const code = (JSON.parse(e.data) as { code?: string }).code
      setErrorNotice((code && TURN_ERRORS[code]) || TURN_FAILED_NOTICE)
      setStatus('ready')
    })

    es.onerror = (ev) => {
      if (isServerError(ev)) return
      // 사람이 끝낸 대화는 서버가 연결을 닫아도 「끝남」으로 둔다 — 「새 대화 시작」이 다음 길이다.
      if (statusRef.current === 'ended') { es.close(); return }
      setTypingActor(null)
      setStreamingText('')
      setErrorNotice(connectedOnce.current ? DISCONNECTED_NOTICE : identityRequired && !hash ? NEVER_CONNECTED_ADDRESS_NOTICE : NEVER_CONNECTED_NOTICE)
      setStatus('error')
      es.close()
    }

    return () => {
      es.close()
      clearTimeout(typingTimerRef.current)
    }
  }, [slug, visitorId, hash, flowKey, transport, connectEpoch, identityRequired])

  // 탭 제목은 가게 이름이다.
  useEffect(() => { if (brandName) document.title = brandName }, [brandName])

  useEffect(() => {
    // 위젯 내부 메시지 영역만 맨 아래로 — scrollIntoView는 임베드 시 호스트 페이지까지 스크롤해
    // 화면이 튀므로(랜딩 데모에서 입력창이 sticky처럼 보이는 문제) 컨테이너 scrollTop만 조정한다.
    const el = messagesRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, streamingText])

  statusRef.current = status

  /** 연결을 새로 맺는다. fresh 면 앞 대화를 비운다(끝난 대화 뒤 새 대화). */
  const reconnect = useCallback((fresh: boolean) => {
    clearTimeout(typingTimerRef.current)
    setTypingActor(null)
    setStreamingText('')
    setErrorNotice('')
    setSessionId(null)
    restoreFocusRef.current = true
    if (fresh) { setMessages([]); setIsHitl(false); hitlRef.current = false; joinedRef.current = false; setAgentJoined(false); setInput('') }
    setStatus('connecting')
    setConnectEpoch(n => n + 1)
  }, [])

  // 눌렀던 단추가 사라지거나 처음 열려 초점이 body 면, 입력칸이 켜지는 대로(연결 중 readOnly·연결 뒤) 입력칸으로 둔다.
  // 그 사이 사용자가 다른 곳에 초점을 뒀다면 뺏지 않는다.
  // 붙인 페이지(iframe)에서는 바깥에 초점이 있어도 안쪽 activeElement 가 body 다 — 위젯 문서가 초점을 가졌을 때만 옮긴다(#579).
  useEffect(() => {
    if (!restoreFocusRef.current) return
    if (status !== 'connecting' && status !== 'ready') return
    const active = document.activeElement
    if (active && active !== document.body && active !== document.documentElement) { if (status === 'ready') restoreFocusRef.current = false; return }
    if (window.top === window || document.hasFocus()) inputRef.current?.focus({ preventScroll: true })
    if (status === 'ready') restoreFocusRef.current = false
  }, [status])

  // 입력칸이 꺼지거나(오류) 사라지면(끝남) 초점이 body 로 떨어진다 — 다음 할 일 단추로 옮겨 Enter 한 번이면 되게 한다(#612).
  // 사용자가 다른 곳에 초점을 뒀거나 붙인 페이지 바깥에 있으면 뺏지 않는다(위와 같다).
  useEffect(() => {
    if (status !== 'error' && status !== 'ended') return
    const active = document.activeElement
    const lost = !active || active === document.body || active === document.documentElement || active.matches(':disabled')
    if (lost && (window.top === window || document.hasFocus())) nextActionRef.current?.focus({ preventScroll: true })
  }, [status])

  // 브라우저가 다시 온라인이 되면 끊긴 연결을 되살린다(#508).
  useEffect(() => {
    if (status !== 'error') return
    const onOnline = () => reconnect(false)
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [status, reconnect])

  const sendMessage = useCallback(async (explicitText?: string) => {
    const userMsg = (explicitText ?? input).trim()
    if (!userMsg || !sessionId || status === 'streaming' || status === 'closed' || status === 'ended') return

    if (explicitText === undefined) setInput('')
    const outgoing: ChatMessage = { role: 'user', content: userMsg }
    setMessages(prev => [...prev, outgoing])
    setErrorNotice('')
    // 턴 결과(SSE)가 전송 응답보다 먼저 올 수 있어, 입력 중 표시는 보내기 전에 켠다.
    if (!isHitl) {
      setStatus('streaming')
      setTypingActor('ai')
    }

    try {
      const result = await transport.postMessage(sessionId, userMsg)
      if (result === 'closed' || result === 'notready') {
        setTypingActor(null)
        setClosedNotice(result === 'notready' ? NOT_READY_NOTICE : CLOSED_NOTICE)
        setStatus('closed')
      }
    } catch {
      // 못 보낸 말풍선은 거두고 글을 입력칸에 돌려준다(그 사이 새로 쓴 글이 있으면 둔다).
      setMessages(prev => prev.filter(m => m !== outgoing))
      setInput(current => current || userMsg)
      setTypingActor(actor => actor === 'ai' ? null : actor)
      setStatus(current => current === 'streaming' ? 'ready' : current)
      setErrorNotice(SEND_FAILED_NOTICE)
    }
  }, [input, sessionId, status, isHitl, transport])

  useImperativeHandle(ref, () => ({ send: (text: string) => { sendMessage(text) } }), [sendMessage])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const headerStatus = status === 'ended' ? '대화 종료' : isHitl ? (agentJoined ? '상담원 상담 중' : '상담원 연결 중') : 'AI 상담'
  const blocked = status === 'connecting' || status === 'error' || status === 'closed' || status === 'ended'
  // 연결 중에는 disabled 가 아니라 readOnly — Tab 이 닿고 초점이 입력칸에 머문다(#548).
  const connecting = status === 'connecting'
  const placeholder = status === 'connecting' ? '연결 중…' : status === 'error' ? '연결이 끊겼습니다' : '메시지를 입력하세요...'

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={styles.headerDot(status)} />
        {brandName ? (
          <div style={styles.headerTitles}>
            <h1 style={styles.brandTitle}>{brandName}</h1>
            <span style={styles.statusSub}>{headerStatus}</span>
          </div>
        ) : (
          <h1 style={styles.brandTitle}>{headerStatus}</h1>
        )}
      </header>

      {/* 흘러오는 답은 토큰마다 읽지 않게 busy 로 둔다. */}
      <div style={styles.messages} ref={messagesRef} role="log" aria-label="대화" aria-busy={!!streamingText}>
        {messages.map((msg, i) => (
          <div key={i} style={styles.message(msg.role)}>
            {showsAgentName(messages, i) && (
              // 보이는 이름은 낭독에서 뺀다 — 같은 이름이 숨은 화자 접두어로 한 번 읽힌다(#549).
              <div style={styles.agentName} aria-hidden="true">{msg.agentName}</div>
            )}
            <div data-role={msg.role} style={styles.bubble(msg.role)}>
              <Speaker role={msg.role} name={msg.agentName} />
              {msg.role === 'assistant' ? <Markdown>{msg.content}</Markdown> : msg.content}
            </div>
          </div>
        ))}
        {streamingText && (
          <div style={styles.message('assistant')}>
            <div style={styles.bubble('assistant')}>
              <Speaker role="assistant" />
              <Markdown>{streamingText}</Markdown>
              <span style={styles.cursor}>▌</span>
            </div>
          </div>
        )}
        {!streamingText && typingActor && (
          <div style={styles.message(typingActor === 'human_agent' ? 'human_agent' : 'assistant')}>
            <div style={{ ...styles.bubble(typingActor === 'human_agent' ? 'human_agent' : 'assistant'), opacity: 0.7 }}>
              <span style={styles.typingDots}>
                {typingActor === 'human_agent' ? '상담원이 입력 중' : 'AI가 응답 중'}
                <span style={styles.dots}>···</span>
              </span>
            </div>
          </div>
        )}
        {status === 'closed' && <div role="status" style={styles.closedNotice}>{closedNotice}</div>}
        {status === 'ended' && <div role="status" style={styles.closedNotice}>{ENDED_NOTICE}</div>}
      </div>

      {errorNotice && (
        <div role="alert" style={styles.errorNotice}>
          <span>{errorNotice}</span>
          {status === 'error' && <button type="button" ref={nextActionRef} style={styles.retryBtn} onClick={() => reconnect(false)}>다시 연결</button>}
        </div>
      )}

      <div style={styles.inputArea}>
        {status === 'ended' ? (
          <button type="button" ref={nextActionRef} style={styles.newChatBtn} onClick={() => reconnect(true)}>새 대화 시작</button>
        ) : (
          <>
            <textarea
              style={{ ...styles.textarea, ...(inputFocused ? styles.textareaFocused : null) }}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              ref={inputRef}
              aria-label="메시지"
              placeholder={placeholder}
              disabled={blocked && !connecting}
              readOnly={connecting}
              aria-busy={connecting || undefined}
              rows={2}
            />
            <button
              style={styles.sendBtn(!blocked && !!input.trim())}
              // 단추로 보내면 입력이 비며 단추가 꺼진다 — 초점을 입력칸에 둬 body 로 빠지지 않게 한다(#508).
              onClick={() => { void sendMessage(); inputRef.current?.focus() }}
              disabled={blocked || !input.trim()}
            >
              전송
            </button>
          </>
        )}
      </div>
    </div>
  )
})

export default ChatWidget

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    background: '#fff',
  } as CSSProperties,
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '12px 16px',
    borderBottom: '1px solid #e2e8f0',
    fontWeight: 600,
    fontSize: '15px',
  } as CSSProperties,
  headerDot: (status: Status): CSSProperties => ({
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    background: status === 'ready' ? '#48bb78' : status === 'error' ? '#fc8181' : status === 'closed' || status === 'ended' ? '#a0aec0' : '#ed8936',
  }),
  headerTitles: {
    display: 'flex',
    flexDirection: 'column',
    lineHeight: 1.2,
  } as CSSProperties,
  brandTitle: {
    margin: 0,
    fontWeight: 600,
    fontSize: '15px',
  } as CSSProperties,
  statusSub: {
    fontWeight: 400,
    fontSize: '11px',
    color: '#718096',
  } as CSSProperties,
  messages: {
    flex: 1,
    overflowY: 'auto',
    padding: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  } as CSSProperties,
  message: (role: string): CSSProperties => ({
    display: 'flex',
    flexDirection: 'column',
    alignItems: role === 'user' ? 'flex-end'
      : role === 'system' ? 'center'
        : 'flex-start',
  }),
  agentName: {
    fontSize: 11,
    color: '#718096',
    marginBottom: 2,
    paddingLeft: 4,
  } as CSSProperties,
  bubble: (role: string): CSSProperties => ({
    position: 'relative',
    maxWidth: role === 'system' ? '90%' : '75%',
    padding: role === 'system' ? '6px 12px' : '10px 14px',
    borderRadius: role === 'user' ? '18px 18px 4px 18px'
      : role === 'system' ? '8px'
        : '18px 18px 18px 4px',
    background: role === 'user' ? '#4299e1'
      : role === 'human_agent' ? '#9f7aea'
        : role === 'system' ? '#ecc94b22'
          : '#edf2f7',
    color: role === 'user' ? '#fff'
      : role === 'human_agent' ? '#fff'
        : role === 'system' ? '#744210'
          : '#2d3748',
    fontSize: role === 'system' ? '12px' : '14px',
    lineHeight: '1.5',
    whiteSpace: 'pre-wrap',
    // 긴 URL·주문번호도 말풍선 안에서 접는다. 안쪽 Markdown 이 물려받는다(#400).
    overflowWrap: 'anywhere',
    fontStyle: role === 'system' ? 'italic' : 'normal',
  }),
  cursor: {
    animation: 'blink 1s step-end infinite',
    opacity: 0.7,
  } as CSSProperties,
  typingDots: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 13,
  } as CSSProperties,
  dots: {
    animation: 'blink 1.2s step-end infinite',
    letterSpacing: 2,
  } as CSSProperties,
  closedNotice: {
    padding: '12px',
    color: '#4a5568',
    fontSize: '13px',
    textAlign: 'center',
  } as CSSProperties,
  errorNotice: {
    padding: '8px 16px',
    color: '#c53030',
    background: '#fff5f5',
    fontSize: '13px',
    textAlign: 'center',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
  } as CSSProperties,
  // 손가락으로 누르는 크기(44px).
  retryBtn: {
    minHeight: '44px',
    padding: '0 16px',
    borderRadius: '8px',
    border: '1px solid #c53030',
    background: '#fff',
    color: '#c53030',
    fontWeight: 600,
    fontSize: '14px',
    cursor: 'pointer',
  } as CSSProperties,
  newChatBtn: {
    flexBasis: '100%',
    minHeight: '44px',
    borderRadius: '8px',
    border: '1px solid #4299e1',
    background: '#fff',
    color: '#2b6cb0',
    fontWeight: 600,
    fontSize: '14px',
    cursor: 'pointer',
  } as CSSProperties,
  inputArea: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    padding: '12px 16px',
    borderTop: '1px solid #e2e8f0',
  } as CSSProperties,
  textarea: {
    flex: 1,
    resize: 'none',
    // border 줄임 속성과 borderColor 를 섞으면 초점 링을 껐다 켤 때 React 가 경고한다 — 풀어 쓴다.
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
    borderRadius: '8px',
    padding: '8px 12px',
    fontSize: '14px',
    outline: 'none',
    fontFamily: 'inherit',
  } as CSSProperties,
  // outline 을 없앤 대신 보이는 초점 링.
  textareaFocused: {
    borderColor: '#4299e1',
    boxShadow: '0 0 0 3px rgba(66, 153, 225, 0.45)',
  } as CSSProperties,
  sendBtn: (enabled: boolean): CSSProperties => ({
    padding: '0 20px',
    borderRadius: '8px',
    border: 'none',
    background: enabled ? '#4299e1' : '#e2e8f0',
    color: enabled ? '#fff' : '#a0aec0',
    cursor: enabled ? 'pointer' : 'not-allowed',
    fontWeight: 600,
    fontSize: '14px',
    transition: 'all 0.2s',
  }),
}
