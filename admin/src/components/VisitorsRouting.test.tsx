import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import * as api from '../api'
import VisitorsTab from './VisitorsTab'
import { visitorNamer } from '../lib/visitorLabel'
import SessionDetailPage from './SessionDetailPage'

vi.mock('../api')

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.listVisitors).mockResolvedValue([] as any)
  vi.mocked(api.listVisitorSessions).mockResolvedValue([] as any)
  vi.mocked(api.listMemories).mockResolvedValue([] as any)
  vi.mocked(api.getSessionMessages).mockResolvedValue([] as any)
  vi.mocked(api.getSessionCheckpoint).mockResolvedValue(null as any)
  vi.mocked(api.getSessionRetrievals).mockResolvedValue([] as any)
})

function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} />
        <Route path="/tenant/sessions/:sessionId" element={<SessionDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('방문자 세션 — 흐름 칸·필터', () => {
  it('세션 행에 흐름 이름(옛 세션은 —)이 보이고 필터를 고르면 flow_id로 다시 부른다', async () => {
    vi.mocked(api.listFlowOptions).mockResolvedValue([{ id: 'f1', name: '봄 이벤트' }, { id: 'f2', name: '환불 안내' }])
    vi.mocked(api.listVisitorSessions).mockResolvedValue([
      { session_id: 'aaaaaaaa-1', visitor_id: 'v', is_hitl: false, created_at: '2026-06-22T00:00:00Z', flow_id: 'f1', flow_name: '봄 이벤트' },
      { session_id: 'bbbbbbbb-2', visitor_id: 'v', is_hitl: false, created_at: '2026-06-22T00:00:00Z', flow_id: null, flow_name: null },
    ] as any)
    at('/tenant/visitors/v')
    expect((await screen.findAllByTestId('flow-name')).map(e => e.textContent)).toEqual(['봄 이벤트', '—'])
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: '흐름' }), 'f2')
    await waitFor(() => expect(api.listVisitorSessions).toHaveBeenLastCalledWith('v', 'f2'))
  })
})

describe('Visitors/Session 자원 라우트(ADR-0017)', () => {
  it('/tenant/visitors/:visitorId가 그 방문자 뷰를 렌더한다(딥링크)', async () => {
    at('/tenant/visitors/visitor-abc')
    expect(await screen.findByRole('heading', { level: 2, name: '손님 visitor-abc' })).toBeInTheDocument()
  })

  it('/tenant/sessions/:sessionId가 그 세션 상세를 렌더한다(딥링크)', async () => {
    at('/tenant/sessions/sess-12345678')
    expect(await screen.findByRole('heading', { level: 1, name: '대화' })).toBeInTheDocument()
  })
})

describe('익명 손님 식별과 좁은 화면(#638)', () => {
  const TWO = [
    { visitor_id: 'anon-aaaa1111', first_seen_at: '2026-06-22T00:00:00Z', first_message: '환불 문의' },
    { visitor_id: 'anon-bbbb2222', first_seen_at: '2026-06-23T00:07:00Z', first_message: '예약 변경' },
  ]
  const nameOf = (v: (typeof TWO)[number]) => visitorNamer([{ visitorId: v.visitor_id, firstSeenAt: v.first_seen_at }])(v.visitor_id)
  const tab = () => render(
    <MemoryRouter initialEntries={['/tenant/visitors']}>
      <Routes>
        <Route path="/tenant/visitors" element={<VisitorsTab />} />
        <Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} />
      </Routes>
    </MemoryRouter>,
  )
  afterEach(() => { vi.unstubAllGlobals() })

  it('목록 줄의 이름에 첫 방문 시각과 첫 말이 들고, 상세 머리에도 보인다', async () => {
    vi.mocked(api.listVisitors).mockResolvedValue(TWO as any)
    tab()
    await userEvent.click(await screen.findByRole('button', { name: /손님 · \d\d:\d\d.*첫 방문.*첫 말 「예약 변경」/ }))
    expect(await screen.findAllByText('첫 말 「예약 변경」')).toHaveLength(2)
  })

  it('좁은 화면은 상세만 보이고 상세 제목에, 목록으로 돌아오면 그 손님 줄에 초점이 간다', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    vi.mocked(api.listVisitors).mockResolvedValue(TWO as any)
    tab()
    await userEvent.click(await screen.findByRole('button', { name: /첫 말 「예약 변경」/ }))
    expect(screen.getByRole('heading', { level: 2, name: nameOf(TWO[1]) })).toHaveFocus()
    expect(screen.queryByRole('button', { name: /첫 말 「환불 문의」/ })).toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['대화', '기억'])
    await userEvent.click(screen.getByRole('button', { name: '손님 목록' }))
    expect(screen.getByRole('button', { name: /첫 말 「예약 변경」/ })).toHaveFocus()
    expect(api.listVisitors).toHaveBeenCalledTimes(1)
  })
})
