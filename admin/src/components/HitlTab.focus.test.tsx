/**
 * 상담 콘솔 동작 뒤 초점(#504, #466 의 남은 것). fetch·EventSource 경계만 대역이다.
 * 늦은 응답은 바깥 초점을 빼앗지 않고, 실패하면 누른 단추로 돌아오며, 끝내기 뒤에는 다음 카드·제목으로 간다.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const base = { trigger_type: 'ai', reason: '도움 요청', created_at: '2026-06-22T00:00:00Z' }
const pendingEsc = { ...base, id: 'e1', session_id: 's1', status: 'pending' }
const mineEsc = { ...base, id: 'e1', session_id: 's1', status: 'claimed', claimed_by_me: true }
const idleSession = {
  session_id: 's-idle', visitor_id: 'visIdle', is_hitl: false, escalation_status: '', active: false,
  created_at: '2026-06-22T00:00:00Z', last_activity: '2026-06-22T00:00:00Z',
}

type Reply = () => Response | Promise<Response>
const reject: Reply = () => Promise.reject(new TypeError('Failed to fetch'))

let escalations: unknown[] = []
let sessions: unknown[] = []
let escalationsReply: Reply | null = null
let postReply: Reply = () => json({})

beforeEach(() => {
  escalations = []
  sessions = []
  escalationsReply = null
  postReply = () => json({})
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return postReply()
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations/')) return escalationsReply ? escalationsReply() : json(escalations)
    if (url.includes('/sessions/')) return json(sessions)
    return json([])
  }))
})
afterEach(() => { setRole(null); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)

describe('늦은 응답이 바깥 초점을 빼앗지 않는다(#504)', () => {
  it('수락 응답을 기다리는 사이 「새로고침」으로 초점을 옮기면 응답이 와도 그대로다', async () => {
    escalations = [pendingEsc]
    let release: (r: Response) => void = () => {}
    postReply = () => new Promise<Response>((resolve) => { release = resolve })
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '수락하기' }))
    const refresh = screen.getByRole('button', { name: '새로고침' })
    refresh.focus()

    escalations = [mineEsc]
    release(json({}))
    await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    expect(refresh).toHaveFocus()
  })

  it('수락 뒤 목록 재조회가 실패했다면 뒤의 재조회가 초점을 빼앗지 않는다', async () => {
    escalations = [pendingEsc]
    postReply = () => { escalationsReply = reject; return json({}) }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '수락하기' }))
    await screen.findByRole('alert') // 재조회 실패 알림

    const refresh = screen.getByRole('button', { name: '새로고침' })
    escalationsReply = null
    escalations = [mineEsc]
    await userEvent.click(refresh)
    await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    expect(refresh).toHaveFocus()
  })
})

describe('수락·상담 시작이 실패하면 누른 단추에 초점이 남는다(#504)', () => {
  it.each<[string, Reply]>([['네트워크 거절', reject], ['503', () => json({}, 503)]])(
    '수락하기가 %s 이면 「수락하기」가 초점을 가진다', async (_, reply) => {
      escalations = [pendingEsc]
      postReply = reply
      renderConsole()
      const button = await screen.findByRole('button', { name: '수락하기' })
      await userEvent.click(button)

      expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 못했습니다')
      expect(button).toHaveFocus()
      expect(button).not.toHaveAttribute('disabled')
    })

  it.each<[string, Reply]>([['네트워크 거절', reject], ['503', () => json({}, 503)]])(
    '상담 시작이 %s 이면 「상담 시작」이 초점을 가진다', async (_, reply) => {
      sessions = [idleSession]
      postReply = reply
      renderConsole()
      await userEvent.click(await screen.findByRole('button', { name: '상담 시작' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 못했습니다')
      expect(screen.getByRole('button', { name: '상담 시작' })).toHaveFocus()
    })

  it('처리 중에는 단추가 disabled 가 아니라 aria-disabled 다', async () => {
    escalations = [pendingEsc]
    let release: (r: Response) => void = () => {}
    postReply = () => new Promise<Response>((resolve) => { release = resolve })
    renderConsole()
    const button = await screen.findByRole('button', { name: '수락하기' })
    await userEvent.click(button)
    expect(button).not.toHaveAttribute('disabled')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveFocus()
    release(json({}, 503))
    await screen.findByRole('alert')
  })
})

describe('대화 끝내기 뒤 초점(#504)', () => {
  const second = { ...mineEsc, id: 'e2', session_id: 's2' }

  it('다음 카드가 있으면 그 카드의 첫 단추로 간다', async () => {
    setRole('admin')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    escalations = [mineEsc, second]
    postReply = () => { escalations = [second]; return json({ status: 'closed' }) }
    renderConsole()
    const ends = await screen.findAllByRole('button', { name: '대화 끝내기' })
    await userEvent.click(ends[0])

    await waitFor(() => expect(screen.getAllByRole('button', { name: '대화 끝내기' })).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'AI에게 넘기기' })).toHaveFocus())
  })

  it('다음 카드가 없으면 「상담 콘솔」 제목으로 간다', async () => {
    setRole('admin')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    escalations = [mineEsc]
    postReply = () => { escalations = []; return json({ status: 'closed' }) }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))

    await screen.findByText('진행 중인 상담이 없습니다.')
    await waitFor(() => expect(screen.getByRole('heading', { name: '상담 콘솔' })).toHaveFocus())
  })

  it('끝내기가 거절되면 누른 단추에 초점이 남는다', async () => {
    setRole('admin')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.spyOn(window, 'alert').mockImplementation(() => {})
    escalations = [mineEsc]
    postReply = () => json({}, 409)
    renderConsole()
    const end = await screen.findByRole('button', { name: '대화 끝내기' })
    await userEvent.click(end)

    await waitFor(() => expect(window.alert).toHaveBeenCalled())
    await waitFor(() => expect(end).toHaveFocus())
  })
})
