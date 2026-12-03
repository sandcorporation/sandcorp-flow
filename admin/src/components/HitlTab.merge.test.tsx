/** 상담 콘솔이 반복한 말을 숨기지 않는다 — 메시지 id 로 합친다(#507, 사슬 A #490 의 message_id). fetch·EventSource 경계만 대역이다. */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab, { mergeMessages, recentStart } from './HitlTab'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

class FakeEventSource {
  static instances: FakeEventSource[] = []
  onmessage: ((e: unknown) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  listeners: Record<string, ((e: unknown) => void)[]> = {}
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn) }
  close() {}
  emit(type: string, data: unknown) { for (const fn of this.listeners[type] ?? []) fn({ data: JSON.stringify(data) }) }
}

const mineEsc = { id: 'e1', session_id: 's1', trigger_type: 'ai', reason: '도움 요청', created_at: '2026-06-22T00:00:00Z', status: 'claimed', claimed_by_me: true }
let messages: unknown[] = []
let sendReply: () => Response = () => json({ status: 'sent', message_id: 'm-sent' })

beforeEach(() => {
  FakeEventSource.instances = []
  messages = []
  sendReply = () => json({ status: 'sent', message_id: 'm-sent' })
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return sendReply()
    if (url.includes('/messages')) return json(messages)
    if (url.includes('/escalations/')) return json([mineEsc])
    if (url.includes('/sessions/')) return json([])
    return json([])
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)
const reloadMessages = async (es: FakeEventSource) => {
  // 한 번 끊겼다 다시 열려야 콘솔이 대화를 다시 받는다(실시간 연결 복구).
  act(() => es.onopen?.())
  act(() => es.onerror?.())
  await screen.findByRole('status')
  const before = vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('/messages')).length
  act(() => es.onopen?.())
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes('/messages')).length).toBe(before + 1))
  await act(async () => {})
}

describe('mergeMessages — id 로 합치기(#507)', () => {
  it('서버에 옛 「네」(old)가 있어도 id 가 다른 새 「네」(new)는 따로 남는다', () => {
    const out = mergeMessages([{ id: 'old', role: 'user', content: '네' }], [{ id: 'new', role: 'user', content: '네' }])
    expect(out.map(m => m.id)).toEqual(['old', 'new'])
  })
  it('서버가 같은 id 를 이미 갖고 있으면 한 번만 보인다', () => {
    const out = mergeMessages([{ id: 'new', role: 'user', content: '네' }], [{ id: 'new', role: 'user', content: '네' }])
    expect(out).toHaveLength(1)
  })
  it('id 가 없는 옛 이벤트만 role·내용으로 짝지운다', () => {
    const out = mergeMessages([{ id: 'm1', role: 'user', content: '네' }], [{ role: 'user', content: '네' }])
    expect(out).toHaveLength(1)
  })
})

describe('상담 콘솔 — 반복한 말(#507)', () => {
  it('서버 대화에 옛 「네」가 있어도 방문자가 다시 보낸 「네」가 바로 보인다', async () => {
    messages = [{ id: 'old', role: 'user', content: '네' }]
    renderConsole()
    const log = await screen.findByText('네')
    expect(log).toBeInTheDocument()
    const es = FakeEventSource.instances[0]

    act(() => es.emit('visitor_message', { session_id: 's1', content: '네', message_id: 'new' }))

    await waitFor(() => expect(screen.getAllByText('네')).toHaveLength(2))
  })

  it('이어 오는 재조회가 새 id 와 함께 같은 말을 주면 한 줄만 늘어난다', async () => {
    messages = [{ id: 'old', role: 'user', content: '네' }]
    renderConsole()
    await screen.findByText('네')
    const es = FakeEventSource.instances[0]
    act(() => es.emit('visitor_message', { session_id: 's1', content: '네', message_id: 'new' }))
    await waitFor(() => expect(screen.getAllByText('네')).toHaveLength(2))

    messages = [{ id: 'old', role: 'user', content: '네' }, { id: 'new', role: 'user', content: '네' }]
    await reloadMessages(es)

    expect(screen.getAllByText('네')).toHaveLength(2)
  })

  it('상담원이 같은 답을 두 번 보내면 두 줄이 보인다', async () => {
    messages = []
    let n = 0
    sendReply = () => json({ status: 'sent', message_id: `m${++n}` })
    renderConsole()
    const input = await screen.findByRole('textbox', { name: '손님에게 보낼 답' })
    for (let i = 0; i < 2; i++) {
      await userEvent.type(input, '확인했습니다')
      await userEvent.click(screen.getByRole('button', { name: '전송' }))
      await waitFor(() => expect(screen.getAllByText('확인했습니다')).toHaveLength(i + 1))
    }
    expect(within(screen.getByRole('article')).getAllByText('확인했습니다')).toHaveLength(2)
  })
})

describe('최근 대화와 이전 대화(#642)', () => {
  const m = (id: string, role: string, content: string) => ({ id, role, content })

  it('recentStart 는 손님이 마지막에 잇달아 한 말의 첫 줄이다', () => {
    expect(recentStart([m('1', 'user', 'a'), m('2', 'assistant', 'b'), m('3', 'user', 'c'), m('4', 'user', 'd'), m('5', 'assistant', 'e')])).toBe(2)
    expect(recentStart([m('1', 'assistant', 'a')])).toBe(0)
    expect(recentStart([m('1', 'user', 'a')])).toBe(0)
    expect(recentStart([])).toBe(0)
  })

  it('앞 대화는 접혀 있고, 펼치면 모두 보이며 초점은 단추에 남는다', async () => {
    messages = [m('1', 'user', '영업 시간이 언제예요'), m('2', 'assistant', '아홉 시부터예요'), m('3', 'user', '환불해 주세요')]
    renderConsole()
    const toggle = await screen.findByRole('button', { name: '이전 대화 2개' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(screen.getByRole('group', { name: '최근 대화' })).getByText('환불해 주세요')).toBeInTheDocument()
    expect(screen.queryByText('영업 시간이 언제예요')).toBeNull()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveFocus()
    const earlier = screen.getByRole('group', { name: '이전 대화' })
    expect(within(earlier).getByText('영업 시간이 언제예요')).toBeInTheDocument()
    expect(within(earlier).getByText('아홉 시부터예요')).toBeInTheDocument()
    await userEvent.click(toggle)
    expect(screen.queryByText('영업 시간이 언제예요')).toBeNull()
  })
})
