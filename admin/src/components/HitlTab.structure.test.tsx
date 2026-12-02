/** 상담 카드 구조(#506): 카드별 단추 이름·단독 보기·화면 안 알림·없는 상담 주소·방문자가 본 안내. fetch 경계만 대역이다. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import HitlTab from './HitlTab'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const at = (h: number, m: number) => new Date(2026, 5, 22, h, m, 30).toISOString()
const anon = (suffix: string) => `anon-bm7xa6qpaa8-17962158${suffix}`
const esc = (over: Record<string, unknown>) => ({
  id: 'e1', session_id: 's1', status: 'pending', trigger_type: 'ai', reason: '도움 요청', created_at: at(21, 52), visitor_id: anon('53272'), ...over,
})
const session = (over: Record<string, unknown>) => ({
  session_id: 's1', visitor_id: anon('53272'), is_hitl: true, escalation_status: 'pending', active: true, created_at: at(21, 50), last_activity: at(21, 55), ...over,
})

let escalations: unknown[] = []
let sessions: unknown[] = []
let postReply: () => Response = () => json({})
beforeEach(() => {
  escalations = []
  sessions = []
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

function Where() { return <p data-testid="where">{useLocation().pathname}</p> }
const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/tenant/hitl" element={<><HitlTab /><Where /></>} />
      <Route path="/tenant/hitl/:escalationId" element={<><HitlTab /><Where /></>} />
    </Routes>
  </MemoryRouter>,
)

describe('카드별 단추 이름(#506)', () => {
  const two = () => {
    escalations = [esc({ id: 'e1', session_id: 's1', visitor_id: anon('53272') }), esc({ id: 'e2', session_id: 's2', visitor_id: anon('59999') })]
    sessions = [session({ session_id: 's1', visitor_id: anon('53272'), created_at: at(21, 50) }), session({ session_id: 's2', visitor_id: anon('59999'), created_at: at(21, 50) })]
  }

  it('카드가 둘이면 같은 단추도 손님이 이름에 든다 — 낭독으로 어느 손님 것인지 안다', async () => {
    two()
    setRole('admin')
    renderAt('/tenant/hitl')
    const first = await screen.findByRole('article', { name: /3272/ })
    const second = screen.getByRole('article', { name: /9999/ })
    expect(within(first).getByRole('button', { name: '수락하기 · 손님 · 21:50 · 3272' })).toBeInTheDocument()
    expect(within(second).getByRole('button', { name: '수락하기 · 손님 · 21:50 · 9999' })).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: '대화 끝내기 · 손님 · 21:50 · 3272' })).toBeInTheDocument()
  })

  it('내가 맡은 카드가 둘이면 답 칸 이름도 손님마다 다르다(#576)', async () => {
    escalations = [
      esc({ id: 'e1', session_id: 's1', visitor_id: anon('53272'), status: 'claimed', claimed_by_me: true }),
      esc({ id: 'e2', session_id: 's2', visitor_id: anon('59999'), status: 'claimed', claimed_by_me: true }),
    ]
    sessions = [session({ session_id: 's1', visitor_id: anon('53272') }), session({ session_id: 's2', visitor_id: anon('59999') })]
    setRole('admin')
    renderAt('/tenant/hitl')
    const first = await screen.findByRole('article', { name: /3272/ })
    const second = screen.getByRole('article', { name: /9999/ })
    expect(within(first).getByRole('textbox', { name: '손님 · 21:50 · 3272에게 보낼 답' })).toBeInTheDocument()
    expect(within(second).getByRole('textbox', { name: '손님 · 21:50 · 9999에게 보낼 답' })).toBeInTheDocument()
  })

  it('「단독 보기」는 카드 안에 있고 「손님 · 21:50 단독 보기」로 읽히며 이모지가 없다', async () => {
    escalations = [esc({})]
    sessions = [session({})]
    renderAt('/tenant/hitl')
    const card = await screen.findByRole('article')
    const btn = within(card).getByRole('button', { name: '손님 · 21:50 단독 보기' })
    expect(btn).toHaveTextContent(/^단독 보기$/)
    expect(card).not.toHaveTextContent('🔗')
    await userEvent.click(btn)
    expect(await screen.findByTestId('where')).toHaveTextContent('/tenant/hitl/e1')
  })

  it('단독 주소로 보면 「단독 보기」가 없다', async () => {
    escalations = [esc({})]
    sessions = [session({})]
    renderAt('/tenant/hitl/e1')
    await screen.findByRole('article')
    expect(screen.queryByRole('button', { name: /단독 보기/ })).toBeNull()
  })
})

describe('브라우저 창 대신 화면 안 알림(#506)', () => {
  it('이미 맡아진 상담을 수락하면(409) alert 창이 아니라 카드 안 status 다', async () => {
    escalations = [esc({})]
    postReply = () => json({}, 409)
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    renderAt('/tenant/hitl')
    await userEvent.click(await screen.findByRole('button', { name: '수락하기' }))
    const card = screen.getByRole('article')
    expect(await within(card).findByRole('status')).toHaveTextContent('다른 상담원이 맡았습니다')
    expect(alertSpy).not.toHaveBeenCalled()
  })
})

describe('없는 상담 주소(#506)', () => {
  it.each(['not-a-uuid', '00000000-0000-0000-0000-000000000000'])('%s 는 「찾을 수 없거나 이미 끝난 상담」과 「전체 보기」', async (id) => {
    escalations = [esc({})]
    renderAt(`/tenant/hitl/${id}`)
    expect(await screen.findByText('찾을 수 없거나 이미 끝난 상담입니다.')).toBeInTheDocument()
    expect(screen.queryByText('진행 중인 상담이 없습니다.')).toBeNull()
    expect(screen.getAllByRole('button', { name: /전체 보기/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: /전체 보기/ }))
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/tenant\/hitl$/)
  })
})

describe('방문자가 받은 안내(#506)', () => {
  it('카드 대화 맨 위에 위젯이 보인 안내가 회색 줄로 있다', async () => {
    escalations = [esc({ created_at: at(21, 52) })]
    renderAt('/tenant/hitl')
    const line = await screen.findByTestId('visitor-notice')
    expect(line).toHaveTextContent('잠시만 기다려 주세요. 상담원과 연결 중입니다.')
    expect(line).toHaveTextContent('21:52')
  })

  it('상담원이 먼저 시작한 상담에는 방문자가 못 본 안내를 붙이지 않는다', async () => {
    escalations = [esc({ trigger_type: 'agent' })]
    renderAt('/tenant/hitl')
    await screen.findByRole('article')
    expect(screen.queryByTestId('visitor-notice')).toBeNull()
  })
})
