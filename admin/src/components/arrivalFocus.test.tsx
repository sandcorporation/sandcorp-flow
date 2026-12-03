/**
 * 도착 초점(#633): 폰의 「단계 열기」는 시트가 아니라 단계 제목에, 머리 「배포」의 경고는 경고에, 대화 상세는 제목에.
 * 늦게 온 결과는 사람이 옮긴 초점을 빼앗지 않고 알린다.
 */
import { render, screen, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import FlowEditorPage from './FlowEditorPage'
import SessionDetail from './SessionDetail'
import ConfigTab from './ConfigTab'
import FlowsTab from './FlowsTab'
import { fakeFlowsApi, type FakeVersion } from '../flowsFakeApi'
import type { FlowGraph } from '../lib/flowGraph'
import { deferred } from '../deferred'

vi.mock('../api', () => ({
  currentAgentRole: vi.fn(),
  getSessionMessages: vi.fn(async () => []), getSessionRetrievals: vi.fn(async () => []), getSessionCheckpoint: vi.fn(async () => null),
  getTenantConfig: vi.fn(async () => ({ model_id: '', system_prompt: '', agent_display_name: '', webhook_url: '', webhook_type: '', welcome_message: '', deploy_requires_approval: false })),
  updateTenantConfig: vi.fn(), resetTenantKey: vi.fn(), updateTenantSlug: vi.fn(), fetchProviderModels: vi.fn(), quickSetupOpenAI: vi.fn(),
}))

const node = (id: string, kind: string, name: string, config: Record<string, unknown> = {}) => ({ id, kind, code: id, name, position: { x: 0, y: 0 }, config })
const GRAPH: FlowGraph = {
  nodes: [node('start', 'start', '시작'), node('t1', 'http_tool', '주문 조회', { url: 'https://demo-api.flow.sandcorp.co.kr/orders/1', method: 'GET' })],
  edges: [{ from: 'start', to: 't1' }],
}
const V: FakeVersion[] = [{ number: 1, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z' }]

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('admin') })
afterEach(() => { vi.unstubAllGlobals() })

const phone = () => vi.stubGlobal('matchMedia', (q: string) => ({ matches: /max-width/.test(q), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
const renderEditor = () => render(
  <MemoryRouter initialEntries={['/tenant/flows/f1']}>
    <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
  </MemoryRouter>,
)

describe('머리 「배포」의 경고(#633)', () => {
  it('폭이 넓을 때: 초점이 「배포」에 있으면 확인 경고로 간다', async () => {
    fakeFlowsApi({ graph: GRAPH, versions: V })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '배포' }))
    const group = await screen.findByRole('group', { name: '배포 확인' })
    await waitFor(() => expect(document.activeElement?.id).toBe('deploy-confirm-warn'))
    expect(within(group).getByRole('alert')).toHaveTextContent('')
  })

  it('폰: 시트가 열린 뒤에 온 경고도 초점을 받는다', async () => {
    phone()
    fakeFlowsApi({ graph: GRAPH, versions: V })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '배포' }))
    await screen.findByRole('group', { name: '배포 확인' })
    await waitFor(() => expect(document.activeElement?.id).toBe('deploy-confirm-warn'))
  })

  it('늦은 응답 사이에 다른 곳으로 옮긴 초점은 두고, 경고를 알린다', async () => {
    const gate = deferred()
    fakeFlowsApi({ graph: GRAPH, versions: V, gate: { versions: gate.promise } })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '배포' }))
    const back = screen.getByRole('link', { name: /흐름/ })
    back.focus()
    await act(async () => { gate.resolve() })
    const group = await screen.findByRole('group', { name: '배포 확인' })
    await waitFor(() => expect(within(group).getByRole('alert')).toHaveTextContent('전에 확인하세요'))
    expect(document.activeElement).toBe(back)
  })

  it('폰: 「단계 열기」 뒤 초점은 시트가 아니라 그 단계 제목에 있다', async () => {
    phone()
    fakeFlowsApi({ graph: GRAPH, versions: V })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '배포' }))
    await userEvent.click(await screen.findByRole('button', { name: '‘주문 조회’ 단계 열기' }))
    const sheet = await screen.findByRole('dialog', { name: '단계 설정' })
    expect(document.activeElement).toBe(within(sheet).getByRole('heading', { name: '주문 조회' }))
  })
})

describe('대화 상세 도착(#633)', () => {
  it('초점이 body 였으면 제목(h1)으로 간다', async () => {
    render(<SessionDetail sessionId="s1" onBack={() => {}} title="손님 · 21:50" />)
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '손님 · 21:50' }))
    await screen.findByText('대화 내역 없음')
  })
})

describe('늦게 온 승인 거절(#633)', () => {
  const refuse = async () => {
    const { HttpError } = await import('../mutator')
    const gate = deferred()
    vi.mocked(api.updateTenantConfig).mockImplementation(async () => {
      await gate.promise
      throw new HttpError(409, '/api/tenant/config/', { detail: '승인할 다른 관리자가 없습니다.', code: 'approval_needs_second_admin' })
    })
    fakeFlowsApi({ graph: GRAPH })
    render(<MemoryRouter initialEntries={['/tenant/config?section=deploy']}><ConfigTab /></MemoryRouter>)
    await userEvent.click(await screen.findByLabelText('배포에 관리자 승인 필요'))
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    return gate
  }

  it('그 사이 다른 칸으로 옮긴 초점은 빼앗지 않고 알린다', async () => {
    const gate = await refuse()
    const other = screen.getByRole('tab', { name: '배포' })
    other.focus()
    await act(async () => { gate.resolve() })
    expect(await screen.findByRole('alert')).toHaveTextContent('승인할 다른 관리자가 없습니다.')
    expect(document.activeElement).toBe(other)
  })

  it('다른 설정 탭으로 간 뒤에 와도 알림이 보인다', async () => {
    const gate = await refuse()
    await userEvent.click(screen.getByRole('tab', { name: '일반' }))
    await act(async () => { gate.resolve() })
    expect(await screen.findByRole('alert')).toHaveTextContent('승인할 다른 관리자가 없습니다.')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '일반' }))
  })
})

describe('링크로 도착한 화면(#659)', () => {
  const from = (to: string, flows = {}) => {
    fakeFlowsApi({ graph: GRAPH, versions: V, ...flows })
    render(
      <MemoryRouter initialEntries={['/start']}>
        <Routes>
          <Route path="/start" element={<Link to={to}>가기</Link>} />
          <Route path="/tenant/flows" element={<FlowsTab />} />
          <Route path="/tenant/config" element={<ConfigTab />} />
        </Routes>
      </MemoryRouter>,
    )
    return userEvent.click(screen.getByRole('link', { name: '가기' }))
  }

  it('흐름 목록은 제목(h1)에 초점이 간다', async () => {
    await from('/tenant/flows')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '흐름' })))
  })

  it('설정의 section 으로 오면 그 섹션 제목에 초점이 간다', async () => {
    await from('/tenant/config?section=deploy')
    const head = await screen.findByRole('heading', { level: 2, name: '배포' })
    await waitFor(() => expect(document.activeElement).toBe(head))
  })

  it('section 없이 설정으로 오면 화면 제목에 초점이 간다', async () => {
    await from('/tenant/config')
    const head = await screen.findByRole('heading', { level: 1, name: '설정' })
    await waitFor(() => expect(document.activeElement).toBe(head))
  })

  it('첫 진입(새로고침)은 초점을 옮기지 않는다 — 첫 Tab 은 본문 건너뛰기 몫이다', async () => {
    fakeFlowsApi({ graph: GRAPH, versions: V })
    render(<MemoryRouter initialEntries={['/tenant/config?section=deploy']}><ConfigTab /></MemoryRouter>)
    await screen.findByLabelText('배포에 관리자 승인 필요')
    expect(document.activeElement).toBe(document.body)
  })
})

describe('흐름 보관의 확인 전환(#659)', () => {
  const FLOWS = [{ id: 'f2', name: '환불 흐름', is_public: false, embed_enabled: false, deployed_version: null, has_pending_request: false, updated_at: '2026-10-01T09:00:00Z' }]
  const open = async () => {
    fakeFlowsApi({ graph: GRAPH, versions: V, flows: FLOWS })
    render(<MemoryRouter initialEntries={['/tenant/flows']}><FlowsTab /></MemoryRouter>)
    const archive = await screen.findByRole('button', { name: '환불 흐름 보관' })
    archive.focus()
    await userEvent.keyboard('{Enter}')
  }

  it('「보관」을 누르면 초점이 「보관 확인」에 있고 경고가 설명으로 읽힌다', async () => {
    await open()
    const confirm = screen.getByRole('button', { name: '보관 확인' })
    await waitFor(() => expect(document.activeElement).toBe(confirm))
    expect(confirm).toHaveAccessibleDescription(/보관하면 목록에서 사라집니다/)
  })

  it('「취소」하면 초점이 그 행의 「보관」으로 돌아온다', async () => {
    await open()
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '환불 흐름 보관' })))
  })

  it('보관이 끝나 행이 사라지면 초점이 목록 제목에 있다', async () => {
    await open()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('button', { name: '보관 확인' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '흐름' })))
  })
})

describe('폰의 단계 설정 시트(#659)', () => {
  it('캔버스에서 단계를 골라 열면 초점이 시트가 아니라 단계 제목에 있다', async () => {
    phone()
    fakeFlowsApi({ graph: GRAPH, versions: V })
    renderEditor()
    const canvas = await screen.findByRole('group', { name: '흐름 캔버스' })
    canvas.focus()
    await userEvent.keyboard('{Home}{Enter}')
    const sheet = await screen.findByRole('dialog', { name: '단계 설정' })
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByRole('heading', { name: '시작' })))
  })
})
