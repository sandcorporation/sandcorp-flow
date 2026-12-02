/**
 * 상담 콘솔 동작 뒤 초점(#504, #466 의 남은 것). fetch·EventSource 경계만 대역이다.
 * 늦은 응답은 바깥 초점을 빼앗지 않고, 실패하면 누른 단추로 돌아오며, 끝내기 뒤에는 다음 카드·제목으로 간다.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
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

const confirmEnd = async () => userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '대화 끝내기' }))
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
    escalations = [mineEsc, second]
    postReply = () => { escalations = [second]; return json({ status: 'closed' }) }
    renderConsole()
    const ends = await screen.findAllByRole('button', { name: /^대화 끝내기/ })
    await userEvent.click(ends[0])
    await confirmEnd()

    await waitFor(() => expect(screen.getAllByRole('button', { name: /^대화 끝내기/ })).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'AI에게 넘기기' })).toHaveFocus())
  })

  it('다음 카드가 없으면 「상담 콘솔」 제목으로 간다', async () => {
    setRole('admin')
    escalations = [mineEsc]
    postReply = () => { escalations = []; return json({ status: 'closed' }) }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))
    await confirmEnd()

    await screen.findByText('진행 중인 상담이 없습니다.')
    await waitFor(() => expect(screen.getByRole('heading', { name: '상담 콘솔' })).toHaveFocus())
  })

  it('끝내기가 거절되면 누른 단추에 초점이 남는다', async () => {
    setRole('admin')
    escalations = [mineEsc]
    postReply = () => json({}, 409)
    renderConsole()
    const end = await screen.findByRole('button', { name: '대화 끝내기' })
    await userEvent.click(end)
    await confirmEnd()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(end).toHaveFocus())
  })
})

describe('답 보내기·수락 뒤에도 초점이 body 로 빠지지 않는다(#535)', () => {
  const otherEsc = { ...base, id: 'e1', session_id: 's1', status: 'claimed', claimed_by_me: false, claimed_by_name: '다른 사람' }

  it('Enter 로 보내는 동안·보낸 뒤 입력칸이 초점을 가진다(disabled 가 아니라 readOnly)', async () => {
    escalations = [mineEsc]
    let release: (r: Response) => void = () => {}
    postReply = () => new Promise<Response>((resolve) => { release = resolve })
    renderConsole()
    const input = await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    await userEvent.type(input, '안녕하세요{Enter}')

    expect(input).not.toBeDisabled()
    expect(input).toHaveAttribute('readonly')
    expect(input).toHaveAttribute('aria-busy', 'true')
    expect(input).toHaveFocus()
    release(json({ message_id: 'm9' }))
    await waitFor(() => expect(input).not.toHaveAttribute('readonly'))
    expect(input).toHaveFocus()
    expect(screen.getByText('안녕하세요')).toBeInTheDocument()
  })

  it('「전송」 단추로 보내면 보낸 뒤 입력칸으로 초점이 돌아온다', async () => {
    escalations = [mineEsc]
    renderConsole()
    const input = await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    await userEvent.type(input, '답장')
    const send = screen.getByRole('button', { name: '전송' })
    await userEvent.click(send)
    await screen.findByText('답장')
    await waitFor(() => expect(input).toHaveFocus())
  })

  it('글이 비었을 때 「전송」은 disabled 가 아니라 aria-disabled 다', async () => {
    escalations = [mineEsc]
    renderConsole()
    await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    const send = screen.getByRole('button', { name: '전송' })
    expect(send).not.toHaveAttribute('disabled')
    expect(send).toHaveAttribute('aria-disabled', 'true')
  })

  it('끝낸 카드가 아직 든 재조회가 먼저 그려져도, 카드가 사라질 때 다음 카드·제목으로 간다', async () => {
    setRole('admin')
    escalations = [mineEsc]
    const sources: { onmessage: ((e: unknown) => void) | null }[] = []
    vi.stubGlobal('EventSource', class { onmessage: ((e: unknown) => void) | null = null; onopen = null; onerror = null; constructor() { sources.push(this) } addEventListener() {}; close() {} })
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '대화 끝내기' }))
    // 끝내기 직후 재조회는 옛 목록(카드가 아직 든)을 받는다 — 그 뒤 실시간 알림으로 다시 받으면 비어 있다.
    postReply = () => json({ status: 'closed' })
    await confirmEnd()
    await waitFor(() => expect(screen.getByRole('button', { name: '대화 끝내기' })).toBeInTheDocument())
    escalations = []
    sources[0].onmessage?.({ data: JSON.stringify({ type: 'hitl_resolved' }) })

    await screen.findByText('진행 중인 상담이 없습니다.')
    await waitFor(() => expect(screen.getByRole('heading', { name: '상담 콘솔' })).toHaveFocus())
  })

  it('수락이 409(다른 상담원이 먼저 맡음)면 카드 안 안내 문구가 초점을 가진다', async () => {
    escalations = [pendingEsc]
    postReply = () => { escalations = [otherEsc]; return json({}, 409) }
    renderConsole()
    await userEvent.click(await screen.findByRole('button', { name: '수락하기' }))

    const note = await screen.findByText('다른 상담원이 맡았습니다.')
    await waitFor(() => expect(note).toHaveFocus())
    expect(document.activeElement).not.toBe(document.body)
  })

  it('수락이 성공하면 입력칸이 그려진 뒤 그 칸으로 초점이 간다(첫 재조회가 아직 대기 상태여도)', async () => {
    escalations = [pendingEsc]
    const sources: { onmessage: ((e: unknown) => void) | null }[] = []
    vi.stubGlobal('EventSource', class { onmessage: ((e: unknown) => void) | null = null; onopen = null; onerror = null; constructor() { sources.push(this) } addEventListener() {}; close() {} })
    renderConsole()
    const claim = await screen.findByRole('button', { name: '수락하기' })
    // 수락 직후 재조회는 옛 목록(아직 대기)을 받고, 실시간 알림 뒤 재조회에서 맡은 상태가 된다.
    await userEvent.click(claim)
    await waitFor(() => expect(claim).not.toHaveAttribute('aria-disabled'))
    escalations = [mineEsc]
    sources[0].onmessage?.({ data: JSON.stringify({ type: 'hitl_claimed' }) })
    const input = await screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
    await waitFor(() => expect(input).toHaveFocus())
  })
})
