/** 상담 카드 「대화 끝내기」(#471) — 권한별 노출·확인·실패. fetch 경계만 대역이다. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const base = { session_id: 's1', trigger_type: 'ai', reason: '도움 요청', created_at: new Date().toISOString(), visitor_id: 'v1' }
const pendingEsc = { ...base, id: 'e1', status: 'pending' }
const mineEsc = { ...base, id: 'e1', status: 'claimed', claimed_by_me: true }
const othersEsc = { ...base, id: 'e1', status: 'claimed', claimed_by_me: false, claimed_by_name: '김관리' }

let escalations: unknown[] = []
let sessions: unknown[] = []
let postReply: () => Response = () => json({ status: 'closed' })
let posts: string[] = []

beforeEach(() => {
  escalations = []
  sessions = []
  posts = []
  postReply = () => json({ status: 'closed' })
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push(url); return postReply() }
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations/')) return json(escalations)
    if (url.includes('/sessions/')) return json(sessions)
    if (url.includes('/members/me')) return json({ role: 'member' })
    return json([])
  }))
})
afterEach(() => { setRole(null); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)
const endButton = () => screen.queryByRole('button', { name: '대화 끝내기' })

describe('대화 끝내기(#471)', () => {
  it('맡은 사람에게 「대화 끝내기」가 있고, 확인하면 끝내기 요청을 보낸 뒤 목록을 다시 받는다', async () => {
    setRole('member')
    escalations = [mineEsc]
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))

    await waitFor(() => expect(posts.some(u => u.endsWith('/escalations/e1/close'))).toBe(true))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('대화를 끝낼까요'))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u, i]) => String(u).includes('/escalations/') && i?.method !== 'POST' && !String(u).includes('/messages') && !String(u).includes('/stream')).length).toBeGreaterThanOrEqual(2))
  })

  it('확인에서 취소하면 아무것도 보내지 않는다', async () => {
    setRole('member')
    escalations = [mineEsc]
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))
    expect(posts).toEqual([])
  })

  it('남이 맡은 상담: 팀원에게는 끝내기·넘기기가 없고, 관리자에게는 둘 다 있다', async () => {
    setRole('member')
    escalations = [othersEsc]
    const { unmount } = renderConsole()
    await screen.findByText('다른 상담원이 맡은 상담')
    expect(endButton()).toBeNull()
    expect(screen.queryByRole('button', { name: 'AI에게 넘기기' })).toBeNull()
    unmount()

    setRole('admin')
    renderConsole()
    expect(await screen.findByRole('button', { name: '대화 끝내기' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'AI에게 넘기기' })).toBeInTheDocument()
  })

  it('대기 카드는 관리자에게만 「대화 끝내기」가 있고, 수락 없이 끝내기 요청이 간다', async () => {
    escalations = [pendingEsc]
    setRole('member')
    const { unmount } = renderConsole()
    await screen.findByRole('button', { name: '수락하기' })
    expect(endButton()).toBeNull()
    unmount()

    setRole('admin')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))
    await waitFor(() => expect(posts.some(u => u.endsWith('/escalations/e1/close'))).toBe(true))
    expect(posts.some(u => u.endsWith('/claim'))).toBe(false)
  })

  it('끝내기가 403 이면 문구로 알린다', async () => {
    setRole('member')
    escalations = [mineEsc]
    postReply = () => json({ detail: 'x' }, 403)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('맡은 상담원이나 관리자만 대화를 끝낼 수 있습니다.'))
  })

  it('끝난 대화를 「상담 시작」하면(410) 문구로 알린다', async () => {
    sessions = [{ session_id: 's-idle', visitor_id: 'visIdle', is_hitl: false, escalation_status: '', active: false, created_at: new Date().toISOString(), last_activity: new Date().toISOString() }]
    postReply = () => json({ detail: 'Session ended' }, 410)
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '상담 시작' }))
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('이미 끝난 대화입니다.'))
  })
})
