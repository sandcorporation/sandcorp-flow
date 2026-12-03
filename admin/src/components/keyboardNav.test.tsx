/**
 * 키보드·aria·Tab 순서(#476): 설정 탭 화살표·roving tabindex, 폰 시트(aria-modal·초점·Esc·복귀), 캔버스는 tab stop 하나·방향키 이동,
 * 「패널로 건너뛰기」, 시험 대화 보낸 뒤 초점 유지.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import ConfigTab from './ConfigTab'
import FlowEditorPage from './FlowEditorPage'
import { fakeFlowsApi } from '../flowsFakeApi'
import type { FlowGraph } from '../lib/flowGraph'
import { cardEl, findCard } from '../cardLocator'

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), currentAgentRole: vi.fn(), getTenantConfig: vi.fn(), updateTenantConfig: vi.fn(), listSecrets: vi.fn(), listAllowedDomains: vi.fn() }))

const node = (id: string, kind: string, code: string, name: string, x: number) => ({ id, kind, code, name, position: { x, y: 0 }, config: {} })
const GRAPH: FlowGraph = {
  nodes: [node('start', 'start', 'N-01', '시작', 0), node('ai1', 'ai_answer', 'N-02', '답변', 260), node('side', 'handoff', 'N-03', '상담원', 520)],
  edges: [{ from: 'start', to: 'ai1' }, { from: 'ai1', to: 'side' }],
}
function setWidth(px: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(q)?.[1] ?? NaN)
    return { matches: px <= max, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }
  })
}
const renderEditor = () => render(
  <MemoryRouter initialEntries={['/tenant/flows/f1']}>
    <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
  </MemoryRouter>,
)

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('admin') })
afterEach(() => { vi.unstubAllGlobals() })

describe('설정 화면 탭(#476)', () => {
  beforeEach(() => {
    vi.mocked(api.getTenantConfig).mockResolvedValue({ model_id: 'm', slug: 'acme' } as never)
    vi.mocked(api.listSecrets).mockResolvedValue([])
    vi.mocked(api.listAllowedDomains).mockResolvedValue([])
  })
  const renderConfig = (section = 'general') => render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)

  it('고른 탭만 tab stop 이고 패널과 서로 가리킨다', async () => {
    renderConfig()
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.filter((t) => t.tabIndex === 0)).toHaveLength(1)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[0]).toHaveAttribute('aria-controls', screen.getByRole('tabpanel').id)
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('일반')
  })

  it('→ ← Home End 로 탭이 옮겨지고 그 탭의 내용이 열린다', async () => {
    renderConfig()
    const user = userEvent.setup()
    const first = (await screen.findAllByRole('tab'))[0]
    first.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'AI 모델' })).toHaveFocus()
    expect(screen.getByRole('tab', { name: 'AI 모델' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('AI 모델')
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: '연결 기록' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('tab', { name: '일반' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: '연결 기록' })).toHaveFocus()
  })

  it('팀원에게는 「연결 기록」 탭이 없고 끝 탭은 「요금」이다(#552)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    renderConfig()
    const user = userEvent.setup()
    const first = (await screen.findAllByRole('tab'))[0]
    expect(screen.queryByRole('tab', { name: '연결 기록' })).toBeNull()
    first.focus()
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: '요금' })).toHaveFocus()
  })

  it('모르는 section 값이어도 tab stop 이 하나 남는다', async () => {
    renderConfig('zzz')
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.filter((t) => t.tabIndex === 0)).toHaveLength(1)
  })
})

describe('편집기 폰 시트(#476)', () => {
  it('열면 시트(aria-modal)로 초점이 오고, Esc 로 닫으면 연 하단 탭으로 돌아온다', async () => {
    setWidth(390)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const user = userEvent.setup()
    const opener = await screen.findByRole('button', { name: '시험 대화' })
    await user.click(opener)
    const sheet = await screen.findByRole('dialog', { name: '시험 대화' })
    expect(sheet).toHaveAttribute('aria-modal', 'true')
    await waitFor(() => expect(sheet).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: '시험 대화' })).toHaveFocus())
  })

  it('「시트 닫기」 단추로 닫아도 초점이 body 로 빠지지 않는다', async () => {
    setWidth(390)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '단계 설정' }))
    await user.click(await screen.findByRole('button', { name: '시트 닫기' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).not.toBe(document.body)
  })

  it('Tab 은 시트 안을 돈다', async () => {
    setWidth(390)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: '시험 대화' }))
    const sheet = await screen.findByRole('dialog')
    for (let i = 0; i < 12; i++) {
      await user.tab()
      expect(sheet.contains(document.activeElement)).toBe(true)
    }
  })
})

describe('편집기 캔버스·Tab 순서(#476)', () => {
  it('캔버스 안 tab stop 은 단계 수와 무관하게 적다(단계·선은 tab stop 이 아니다)', async () => {
    setWidth(1280)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const canvas = await screen.findByTestId('flow-canvas')
    await findCard('side')
    const stops = [...canvas.querySelectorAll<HTMLElement>('[tabindex], a[href], button')].filter((el) => el.tabIndex >= 0)
    expect(canvas.querySelectorAll('.react-flow__node[tabindex]').length).toBe(0)
    expect(canvas.querySelectorAll('.react-flow__edge[tabindex]').length).toBe(0)
    expect(stops.length).toBeLessThanOrEqual(6) // 캔버스 1 + 확대·축소·맞춤 3 + 출처 표기 1
  })

  it('캔버스에 초점을 두고 방향키로 단계를 옮겨 Enter 로 고르면 그 단계의 설정이 열린다', async () => {
    setWidth(1280)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const user = userEvent.setup()
    const canvas = await screen.findByTestId('flow-canvas')
    await findCard('side')
    const group = within(canvas).getByRole('group', { name: /흐름 캔버스/ })
    group.focus()
    await user.keyboard('{ArrowRight}')
    expect(group.getAttribute('aria-activedescendant')).toBe('flow-node-start')
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(group.getAttribute('aria-activedescendant')).toBe('flow-node-side')
    await user.keyboard('{ArrowRight}') // 끝에서 멈춘다
    expect(group.getAttribute('aria-activedescendant')).toBe('flow-node-side')
    await user.keyboard('{ArrowLeft}{Enter}')
    expect(await screen.findByRole('heading', { name: '답변' })).toBeInTheDocument()
  })

  it('편집기 맨 앞의 「패널로 건너뛰기」가 오른쪽 패널로 초점을 보낸다', async () => {
    setWidth(1280)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const user = userEvent.setup()
    await screen.findByTestId('flow-canvas')
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()) // 도착하면 제목에 초점이 있고, 다음 Tab 이 건너뛰기 링크다(#606)
    await user.tab()
    const skip = screen.getByRole('link', { name: '패널로 건너뛰기' })
    expect(skip).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })).toHaveFocus()
  })

  it('오른쪽 패널 탭이 화살표로 움직이고 tabpanel 이 있다(시험 대화 포함)', async () => {
    setWidth(1280)
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const user = userEvent.setup()
    const aside = await screen.findByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })
    const config = await within(aside).findByRole('tab', { name: '단계 설정' })
    expect(config).toHaveAttribute('tabindex', '0')
    config.focus()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(within(aside).getByRole('tab', { name: '시험 대화' })).toHaveFocus()
    expect(within(aside).getByRole('tabpanel')).toHaveAccessibleName('시험 대화')
  })

  it('시험 메시지를 「보내기」로 보내도 초점이 body 로 빠지지 않고 입력칸에 남는다', async () => {
    setWidth(1280)
    fakeFlowsApi({ graph: GRAPH, testTurns: [[{ event: 'start', data: { flow_id: 'f1' } }, { event: 'reply', data: { text: '안녕하세요' } }, { event: 'done', data: { ran: true, handoff: false, note: '', errors: [], session_id: 's1' } }]] })
    renderEditor()
    const user = userEvent.setup()
    const aside = await screen.findByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })
    await user.click(await within(aside).findByRole('tab', { name: '시험 대화' }))
    await user.type(await screen.findByLabelText('시험 메시지'), '안녕')
    await user.click(screen.getByRole('button', { name: '보내기' }))
    await screen.findByText('안녕하세요')
    expect(screen.getByLabelText('시험 메시지')).toHaveFocus()
  })
})
