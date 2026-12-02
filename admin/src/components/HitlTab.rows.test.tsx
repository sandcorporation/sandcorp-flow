/** 「다른 대화」 행(#536): 끝난 대화 표시·행 단추 이름·손님 낱말. fetch·EventSource 경계만 대역이다. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const at = (h: number, m: number) => new Date(2026, 5, 22, h, m, 30).toISOString()
const session = (id: string, visitor: string, over: Record<string, unknown> = {}) => ({
  session_id: id, visitor_id: visitor, is_hitl: false, escalation_status: '', active: false, created_at: at(21, 50), last_activity: at(21, 55), ...over,
})

let escalations: unknown[] = []
let sessions: unknown[] = []
let postReply: () => Response = () => json({})
beforeEach(() => {
  escalations = []
  sessions = [session('s1', 'anon-aaaa11111'), session('s2', 'visitor-김철수', { created_at: at(21, 40) })]
  postReply = () => json({})
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return postReply()
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations/')) return json(escalations)
    if (url.includes('/sessions/')) return json(sessions)
    return json([])
  }))
})
afterEach(() => { setRole(null); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)

describe('「다른 대화」 행(#536)', () => {
  it('행 단추 이름에 손님이 들어가 단추 목록에서 손님별로 가른다', async () => {
    renderConsole()
    expect(await screen.findByRole('button', { name: '상담 시작 · 손님 · 21:50' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '상담 시작 · 손님 visitor-김철수' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '내역 보기 · 손님 visitor-김철수' })).toBeInTheDocument()
  })

  it('끝난 대화(410)는 「끝남」 배지만 남고 상담 시작 단추가 없다', async () => {
    postReply = () => json({}, 410)
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '상담 시작 · 손님 visitor-김철수' }))
    await screen.findByText('이미 끝난 대화입니다.')

    const row = screen.getByText('손님 visitor-김철수').closest('li') as HTMLElement
    expect(within(row).getByText('끝남')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /^상담 시작/ })).toBeNull()
    expect(within(row).getByRole('button', { name: /^내역 보기/ })).toBeInTheDocument()
    // 다른 행은 그대로다
    expect(screen.getByRole('button', { name: '상담 시작 · 손님 · 21:50' })).toBeInTheDocument()
  })

  it('서버 목록이 끝났다고 알린 대화(다른 상담원이 끝냄)에는 처음부터 「끝남」만 있고 상담 시작이 없다(#576)', async () => {
    sessions = [session('s1', 'anon-aaaa11111'), session('s2', 'visitor-김철수', { ended_at: at(21, 58) })]
    renderConsole()
    const row = (await screen.findByText('손님 visitor-김철수')).closest('li') as HTMLElement
    expect(within(row).getByTestId('ended')).toHaveTextContent('끝남')
    expect(within(row).queryByRole('button', { name: /^상담 시작/ })).toBeNull()
    expect(screen.getByRole('button', { name: '상담 시작 · 손님 · 21:50' })).toBeInTheDocument()
  })

  it('같은 손님의 두 줄은 첫 말로 가려지고, 끝난 대화는 아래·새 대화가 위에 온다(#576)', async () => {
    sessions = [
      session('old', 'same-visitor', { ended_at: at(20, 10), last_activity: at(20, 10), first_message: '환불하고 싶어요' }),
      session('new', 'same-visitor', { last_activity: at(21, 59), first_message: '배송 언제 와요?' }),
      session('mid', 'other', { last_activity: at(21, 30) }),
    ]
    renderConsole()
    await screen.findAllByTestId('visitor-name')
    const firsts = screen.getAllByTestId('first-message').map(e => e.textContent)
    expect(firsts).toEqual(['“배송 언제 와요?”', '“환불하고 싶어요”'])
    const ids = screen.getAllByRole('listitem').map(li => li.getAttribute('data-visitor-id'))
    expect(ids).toEqual(['same-visitor', 'other', 'same-visitor']) // new → mid → (끝난) old
    expect(screen.getAllByTestId('ended')).toHaveLength(1)
  })

  it('이 화면에서 끝낸 대화는 「다른 대화」에 「끝남」으로 남고 상담 시작이 없다', async () => {
    setRole('admin')
    escalations = [{ id: 'e1', session_id: 's1', status: 'claimed', claimed_by_me: true, trigger_type: 'ai', reason: '도움', created_at: at(21, 52), visitor_id: 'anon-aaaa11111' }]
    sessions = [session('s1', 'anon-aaaa11111', { is_hitl: true, escalation_status: 'claimed' })]
    postReply = () => { escalations = []; return json({ status: 'closed' }) }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '대화 끝내기' }))

    const row = (await screen.findByText('진행 중인 상담이 없습니다.')) && (await screen.findByTestId('ended')).closest('li') as HTMLElement
    expect(within(row).queryByRole('button', { name: /^상담 시작/ })).toBeNull()
  })
})
