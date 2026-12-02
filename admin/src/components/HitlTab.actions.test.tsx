/**
 * 상담 콘솔 동작 실패·초점·재조회·남의 상담(#466, #409·#401·#418).
 * fetch·EventSource 경계만 대역이다 — api.ts·생성 클라이언트·mutator 는 실제 코드가 돈다.
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

class FakeEventSource {
  static instances: FakeEventSource[] = []
  onmessage: ((e: unknown) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = 0
  listeners: Record<string, ((e: unknown) => void)[]> = {}
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn) }
  close() { this.readyState = 2 }
  emit(type: string, data: unknown) { for (const fn of this.listeners[type] ?? []) fn({ data: JSON.stringify(data) }) }
}

const base = { session_id: 's-esc', trigger_type: 'ai', reason: '도움 요청', created_at: '2026-06-22T00:00:00Z' }
const pendingEsc = { ...base, id: 'e1', status: 'pending' }
const mineEsc = { ...base, id: 'e1', status: 'claimed', claimed_by_me: true }
const othersEsc = { ...base, id: 'e1', status: 'claimed', claimed_by_me: false }
const idleSession = {
  session_id: 's-idle', visitor_id: 'visIdle', is_hitl: false, escalation_status: '', active: false,
  created_at: '2026-06-22T00:00:00Z', last_activity: '2026-06-22T00:00:00Z',
}

type Reply = () => Response | Promise<Response>
const reject: Reply = () => Promise.reject(new TypeError('Failed to fetch'))

let escalations: unknown[] = []
let sessions: unknown[] = []
let messagesReply: Reply = () => json([])
let postReply: Reply = () => json({})

beforeEach(() => {
  FakeEventSource.instances = []
  escalations = []
  sessions = []
  messagesReply = () => json([])
  postReply = () => json({})
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return postReply()
    if (url.includes('/messages')) return messagesReply()
    if (url.includes('/escalations/')) return json(escalations)
    if (url.includes('/sessions/')) return json(sessions)
    return json([])
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)

describe('「수락하기」·「상담 시작」 실패(#409)', () => {
  it.each<[string, Reply]>([['네트워크 거절', reject], ['5xx', () => json({}, 500)]])(
    '수락하기가 %s 이면 버튼이 풀리고 문구가 나온다', async (_, reply) => {
      escalations = [pendingEsc]
      postReply = reply
      renderConsole()
      const button = await screen.findByRole('button', { name: '수락하기' })
      await userEvent.click(button)

      expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 못했습니다')
      expect(screen.getByRole('button', { name: '수락하기' })).toBeEnabled()
    })

  it.each<[string, Reply]>([['네트워크 거절', reject], ['5xx', () => json({}, 500)]])(
    '상담 시작이 %s 이면 「연결 중…」이 풀리고 문구가 나온다', async (_, reply) => {
      sessions = [idleSession]
      postReply = reply
      renderConsole()
      await userEvent.click(await screen.findByRole('button', { name: '상담 시작' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 못했습니다')
      expect(screen.getByRole('button', { name: '상담 시작' })).toBeEnabled()
      expect(screen.queryByRole('button', { name: '연결 중…' })).toBeNull()
    })

  it('다시 눌러 성공하면 문구가 사라진다', async () => {
    escalations = [pendingEsc]
    postReply = reject
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '수락하기' }))
    await screen.findByRole('alert')

    postReply = () => { escalations = [mineEsc]; return json({}) }
    await userEvent.click(screen.getByRole('button', { name: '수락하기' }))
    expect(await screen.findByRole('button', { name: 'AI에게 넘기기' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('전송 실패 문구(#409)', () => {
  it('글을 고치기 시작하면 「보내지 못했습니다」가 사라진다', async () => {
    escalations = [mineEsc]
    postReply = () => json({}, 500)
    renderConsole()
    const input = await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    await userEvent.type(input, '안녕')
    await userEvent.click(screen.getByRole('button', { name: '전송' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('보내지 못했습니다')

    await userEvent.type(input, '!')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('수락·상담 시작 뒤 초점(#401)', () => {
  it('수락하면 그 카드의 답 입력칸에 초점이 간다', async () => {
    escalations = [pendingEsc]
    postReply = () => { escalations = [mineEsc]; return json({}) }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '수락하기' }))

    const input = await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    await waitFor(() => expect(input).toHaveFocus())
  })

  it('상담을 시작하면 새 카드의 답 입력칸에 초점이 간다', async () => {
    sessions = [idleSession]
    postReply = () => {
      escalations = [{ ...mineEsc, id: 'e-new', session_id: 's-idle' }]
      return json({ escalation_id: 'e-new' })
    }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '상담 시작' }))

    const input = await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    await waitFor(() => expect(input).toHaveFocus())
  })
})

describe('카드 대화 재조회(#418)', () => {
  const reopen = async () => {
    const es = FakeEventSource.instances[0]
    act(() => es.onopen?.())
    act(() => es.onerror?.())
    await screen.findByRole('status')
    return es
  }

  it('재조회가 실패해도 이미 받은 대화는 남고 오류가 함께 보인다', async () => {
    escalations = [mineEsc]
    messagesReply = () => json([{ id: 'm1', role: 'user', content: '처음 질문' }])
    renderConsole()
    expect(await screen.findByText('처음 질문')).toBeInTheDocument()
    const es = await reopen()

    messagesReply = reject
    act(() => es.onopen?.())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('불러오지 못했습니다')
    expect(screen.getByText('처음 질문')).toBeInTheDocument()
  })

  it('재조회가 진행 중일 때 온 방문자 말이 늦게 온 응답에 덮이지 않는다', async () => {
    escalations = [mineEsc]
    messagesReply = () => json([{ id: 'm1', role: 'user', content: '처음 질문' }])
    renderConsole()
    expect(await screen.findByText('처음 질문')).toBeInTheDocument()
    const es = await reopen()

    let release: (r: Response) => void = () => {}
    messagesReply = () => new Promise<Response>((resolve) => { release = resolve })
    act(() => es.onopen?.()) // 재조회 시작 — 응답은 아직
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('/messages')).length).toBe(2))

    act(() => es.emit('visitor_message', { session_id: 's-esc', content: '재조회 중 새 질문' }))
    expect(await screen.findByText('재조회 중 새 질문')).toBeInTheDocument()

    await act(async () => { release(json([{ id: 'm1', role: 'user', content: '처음 질문' }])) })
    expect(screen.getByText('재조회 중 새 질문')).toBeInTheDocument()
    expect(screen.getByText('처음 질문')).toBeInTheDocument()
  })

  it('받은 말이 뒤 재조회에 id 와 함께 오면 한 번만 보인다', async () => {
    escalations = [mineEsc]
    messagesReply = () => json([])
    renderConsole()
    await screen.findByText('대화 내역 없음')
    const es = await reopen()
    act(() => es.emit('visitor_message', { session_id: 's-esc', content: '새 질문' }))
    expect(await screen.findByText('새 질문')).toBeInTheDocument()

    messagesReply = () => json([{ id: 'm2', role: 'user', content: '새 질문' }])
    act(() => es.onopen?.())
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('/messages')).length).toBe(2))
    await act(async () => {})
    expect(screen.getAllByText('새 질문')).toHaveLength(1)
  })
})

describe('남이 맡은 상담(#418)', () => {
  it('「AI에게 넘기기」가 없다', async () => {
    escalations = [othersEsc]
    renderConsole()
    expect(await screen.findByText('다른 상담원이 맡은 상담')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'AI에게 넘기기' })).toBeNull()
  })
})
