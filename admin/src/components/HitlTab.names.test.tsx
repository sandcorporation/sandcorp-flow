/** 상담 카드의 방문자·맡은 사람 이름(#472). fetch 경계만 대역이다. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'
import { setRole } from '../roleStore'

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const base = { session_id: '3f9c2a10-aaaa-bbbb-cccc-123456789012', trigger_type: 'ai', reason: '도움 요청', created_at: new Date().toISOString() }

let escalations: unknown[] = []
beforeEach(() => {
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations/')) return json(escalations)
    return json([])
  }))
})
afterEach(() => vi.unstubAllGlobals())

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)

describe('상담 카드 이름(#472)', () => {
  it('카드 이름이 세션 id 조각이 아니라 손님이다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'pending', visitor_id: 'visitor-김철수' }]
    renderConsole()
    expect(await screen.findByTestId('visitor-name')).toHaveTextContent('손님 visitor-김철수')
    expect(screen.queryByText(/3f9c2a10/)).toBeNull()
  })

  it('방문자 칸이 없는 옛 응답이면 세션 조각으로 보인다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'pending' }]
    renderConsole()
    expect(await screen.findByTestId('visitor-name')).toHaveTextContent('세션 3f9c2a10…')
  })

  it('남이 맡은 상담에는 맡은 사람 이름이, 내가 맡은 상담에는 「(나)」가 붙는다', async () => {
    escalations = [
      { ...base, id: 'e1', status: 'claimed', visitor_id: 'v1', claimed_by_name: '김관리', claimed_by_me: false },
      { ...base, id: 'e2', session_id: 's2', status: 'claimed', visitor_id: 'v2', claimed_by_name: '이상담', claimed_by_me: true },
    ]
    renderConsole()
    const names = await screen.findAllByTestId('claimed-by')
    expect(names.map(n => n.textContent).sort()).toEqual(['김관리', '이상담 (나)'])
  })

  it('대기 중인 카드에는 맡은 사람 줄이 없다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'pending', visitor_id: 'v1', claimed_by_name: null }]
    renderConsole()
    await screen.findByTestId('visitor-name')
    expect(screen.queryByTestId('claimed-by')).toBeNull()
  })
})

describe('방문자 이름·접속 상태·낱말(#505)', () => {
  const at = (h: number, m: number) => new Date(2026, 5, 22, h, m, 30).toISOString()
  const anon = (suffix: string) => `anon-bm7xa6qpaa8-17962158${suffix}`
  const session = (over: Record<string, unknown>) => ({
    session_id: 's1', visitor_id: 'v1', is_hitl: false, escalation_status: '', active: false,
    created_at: at(21, 50), last_activity: at(21, 55), ...over,
  })
  let sessions: unknown[] = []
  beforeEach(() => {
    sessions = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/messages')) return json([])
      if (url.includes('/escalations/')) return json(escalations)
      if (url.includes('/sessions/')) return json(sessions)
      return json([])
    }))
  })

  it('익명 손님 카드는 기계 id 가 아니라 「손님 · 시각」이고, 카드 이름이 이름·상태·접속으로 읽힌다', async () => {
    escalations = [{ ...base, id: 'e1', session_id: 's1', status: 'pending', visitor_id: anon('53272') }]
    sessions = [session({ session_id: 's1', visitor_id: anon('53272'), active: false })]
    renderConsole()
    const card = await screen.findByRole('article', { name: /^손님 · 21:50\s+대기 중\s+자리 비움$/ })
    expect(card).toHaveTextContent('손님 · 21:50')
    expect(screen.queryByText(/anon-/)).toBeNull()
  })

  it('접속 중인 방문자 카드에는 「접속 중」 배지가 붙는다', async () => {
    escalations = [{ ...base, id: 'e1', session_id: 's1', status: 'claimed', visitor_id: anon('53272') }]
    sessions = [session({ session_id: 's1', visitor_id: anon('53272'), active: true })]
    renderConsole()
    expect(await screen.findByTestId('presence')).toHaveTextContent('접속 중')
  })

  it('「다른 대화」 목록도 같은 규칙이고, 같은 분의 손님은 꼬리표로 갈린다', async () => {
    escalations = []
    sessions = [
      session({ session_id: 's1', visitor_id: anon('53272') }),
      session({ session_id: 's2', visitor_id: anon('59999'), active: true }),
      session({ session_id: 's3', visitor_id: 'visitor-김철수', created_at: at(9, 5) }),
    ]
    renderConsole()
    await screen.findByRole('heading', { name: '다른 대화' })
    const names = (await screen.findAllByTestId('visitor-name')).map(n => n.textContent)
    expect(names.sort()).toEqual(['손님 visitor-김철수', '손님 · 21:50 · 3272', '손님 · 21:50 · 9999'].sort())
    expect(screen.getByText('접속 중')).toBeInTheDocument()
    expect(screen.getAllByText('자리 비움')).toHaveLength(2)
    expect(screen.queryByText('접속중')).toBeNull()
    expect(screen.queryByText('유휴')).toBeNull()
    expect(screen.queryByText('다른 세션')).toBeNull()
  })

  it('대화 라벨이 영어 Visitor 가 아니라 「손님」이다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'claimed', visitor_id: 'v1' }]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/messages')) return json([{ id: 'm1', role: 'user', content: '안녕' }])
      if (url.includes('/escalations/')) return json(escalations)
      return json([])
    }))
    renderConsole()
    expect(await screen.findByText('안녕')).toBeInTheDocument()
    expect(screen.queryByText('Visitor')).toBeNull()
    expect(screen.getAllByText('손님').length).toBeGreaterThan(0)
  })
})

describe('카드에서 손님 알아보기(#660)', () => {
  const at = (h: number, m: number) => new Date(2026, 5, 22, h, m, 30).toISOString()
  const A = 'anon-bm7xa6qpaa8-1796215853272'
  const B = 'anon-bm7xa6qpaa8-1796215859999'
  const WORDS: Record<string, string> = { e1: '배송이 언제 와요?', e2: '환불을 받고 싶은데 어디에서 신청해야 하는지 모르겠어요' }

  beforeEach(() => {
    escalations = [
      { ...base, id: 'e1', session_id: 's1', status: 'pending', visitor_id: A },
      { ...base, id: 'e2', session_id: 's2', status: 'pending', visitor_id: B },
    ]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const asked = url.match(/escalations\/(e\d)\/messages/)
      if (asked) return json([{ id: `m-${asked[1]}`, role: 'user', content: WORDS[asked[1]], created_at: at(21, 52) }])
      if (url.includes('/escalations/')) return json(escalations)
      if (url.includes('/visitors/')) return json([{ visitor_id: A, first_seen_at: at(9, 34), first_message: '' }, { visitor_id: B, first_seen_at: at(9, 41), first_message: '' }])
      if (url.includes('/sessions/')) return json([{ session_id: 's1', visitor_id: A, created_at: at(21, 50), last_activity: at(21, 55) }, { session_id: 's2', visitor_id: B, created_at: at(21, 50), last_activity: at(21, 56) }])
      return json([])
    }))
  })

  it('이름은 「손님 · 첫 방문 시각」이고 카드 첫 줄은 손님의 마지막 말, 사유는 접혀 있다', async () => {
    renderConsole()
    const card = await screen.findByRole('article', { name: /^손님 · 09:34/ })
    const words = await within(card).findByTestId('last-words')
    expect(words).toHaveTextContent('“배송이 언제 와요?”')
    expect(card.querySelector('[id^="esc-head-"]')?.nextElementSibling).toBe(words)
    expect(card).toHaveAccessibleDescription('“배송이 언제 와요?”')
    expect(within(card).getByText('도움 요청').closest('details')).not.toHaveAttribute('open')
  })

  it('「수락하기」 이름과 끝내기 확인 제목에 손님과 마지막 말 앞부분이 든다', async () => {
    setRole('admin')
    renderConsole()
    expect(await screen.findByRole('button', { name: '수락하기 · 손님 · 09:34 · “배송이 언제 와요?”' })).toBeInTheDocument()
    const claim = await screen.findByRole('button', { name: '수락하기 · 손님 · 09:41 · “환불을 받고 싶은데 어디에서 신청해야…”' })
    const card = claim.closest('[role="article"]') as HTMLElement
    await userEvent.click(within(card).getByRole('button', { name: /^대화 끝내기/ }))
    expect(screen.getByRole('alertdialog', { name: '손님 · 09:41 “환불을 받고 싶은데 어디에서 신청해야…” 대화 끝내기' })).toBeInTheDocument()
  })
})
