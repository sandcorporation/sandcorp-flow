/**
 * 편집기 안내 문구와 조직 구분 표시(#478): 배포 길 안내는 「버전 저장」 곁, 시험 대화 경고는 정직한 문구(조사 없음),
 * 같은 이름 조직을 가르는 표시, 폰 머리띠는 한 줄.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DashboardLayout from './DashboardLayout'
import VersionsPanel from './VersionsPanel'
import { fakeFlowsApi } from '../flowsFakeApi'
import { tenantMark } from '../lib/tenantMark'

afterEach(() => vi.unstubAllGlobals())

function setWidth(px: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const max = Number(/max-width:\s*(\d+)px/.exec(q)?.[1] ?? NaN)
    return { matches: px <= max, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }
  })
}

describe('버전 패널 안내(#478)', () => {
  const panel = (over: Partial<React.ComponentProps<typeof VersionsPanel>> = {}) => render(
    <VersionsPanel flowId="f1" versions={[]} deployedVersion={null} pending={null} requiresApproval={false} canDeploy me={null} testedTurns={0} viewing={null} onView={() => {}} onChanged={() => {}} {...over} />,
  )

  it('저장한 버전이 없으면 배포 길(「버전 저장」)을 저장 단추 곁에서 알리고 단추의 설명이 된다', () => {
    panel()
    const save = screen.getByRole('button', { name: '버전 저장' })
    expect(save).toHaveAccessibleDescription(/버전 저장.*배포할 수 있습니다/)
    expect(save.closest('form')).toHaveTextContent('그 버전을 배포할 수 있습니다')
  })

  it('버전이 생기면 그 안내는 사라진다', () => {
    panel({ versions: [{ number: 1, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z', hash: 'h', deployed: false } as never] })
    expect(screen.queryByText(/그 버전을 배포할 수 있습니다/)).toBeNull()
  })

  it('시험 대화 경고는 「v2 배포 — 이 편집기에서 시험 대화를 한 기록이 없습니다」 꼴이고 조사(을(를))를 쓰지 않는다', async () => {
    const v = (n: number) => ({ number: n, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z', hash: `h${n}`, deployed: false } as never)
    fakeFlowsApi({ graph: { nodes: [], edges: [] }, versions: [{ number: 2, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z' }] })
    panel({ versions: [v(2)], requiresApproval: false })
    await userEvent.click(screen.getByRole('button', { name: 'v2 배포' }))
    const group = screen.getByRole('group', { name: '배포 확인' })
    expect(group).toHaveTextContent('v2 배포 — 이 편집기에서 시험 대화를 한 기록이 없습니다.')
    expect(group.textContent).not.toMatch(/을\(를\)|시험 대화 없이/)
  })

  it('승인이 필요하면 「v2 배포 요청 — …」', async () => {
    const v = { number: 2, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z', hash: 'h2', deployed: false } as never
    fakeFlowsApi({ graph: { nodes: [], edges: [] }, versions: [{ number: 2, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z' }] })
    panel({ versions: [v], requiresApproval: true })
    await userEvent.click(screen.getByRole('button', { name: 'v2 배포 요청' }))
    expect(screen.getByRole('group', { name: '배포 확인' })).toHaveTextContent('v2 배포 요청 — 이 편집기에서 시험 대화를 한 기록이 없습니다.')
  })
})

describe('같은 이름 조직 구분(#478)', () => {
  it('머리말 브랜드 곁에 조직 표시가 붙는다', () => {
    render(<MemoryRouter><DashboardLayout brand="모래상회" brandMark={tenantMark('abcdef0123456789')} navItems={[]} onLogout={() => {}} onLogoutAll={() => {}} /></MemoryRouter>)
    expect(screen.getByText('모래상회')).toBeInTheDocument()
    expect(screen.getByText('#abcdef01')).toBeInTheDocument()
  })

  it('표식에 짧은 툴팁과 낭독 이름이 있다(설명 문장은 화면에 더하지 않는다)', () => {
    render(<MemoryRouter><DashboardLayout brand="모래상회" brandMark={tenantMark('abcdef0123456789')} navItems={[]} onLogout={() => {}} onLogoutAll={() => {}} /></MemoryRouter>)
    const mark = screen.getByTitle('같은 이름 조직 구분 표시')
    expect(mark).toHaveTextContent('#abcdef01')
    expect(mark).toHaveAccessibleName('같은 이름 조직 구분 표시 #abcdef01')
  })
})

describe('운영자 사용량 표(#478)', () => {
  it('이름이 같은 조직 둘이 서로 다른 표시로 구분된다', async () => {
    vi.resetModules()
    vi.doMock('../api', () => ({
      operatorUsage: vi.fn().mockResolvedValue({
        total_tokens: 3, cost_usd: '0', unpriced_models: [], unpriced_requests: 0,
        by_tenant: [
          { tenant_id: 'aaaaaaaa-1111', tenant_name: '모래상회', total_tokens: 1, request_count: 1, cost_usd: '0', unpriced_models: [], unpriced_requests: 0 },
          { tenant_id: 'bbbbbbbb-2222', tenant_name: '모래상회', total_tokens: 2, request_count: 1, cost_usd: '0', unpriced_models: [], unpriced_requests: 0 },
        ],
        daily: [],
      }),
    }))
    const { default: OperatorUsageTab } = await import('./OperatorUsageTab')
    render(<OperatorUsageTab />)
    const rows = await screen.findAllByTestId('tenant-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('#aaaaaaaa')
    expect(rows[1]).toHaveTextContent('#bbbbbbbb')
    vi.doUnmock('../api')
  })
})

describe('폰 머리띠는 한 줄(#478)', () => {
  const renderLayout = () => render(
    <MemoryRouter initialEntries={['/tenant']}>
      <Routes>
        <Route path="/tenant" element={<DashboardLayout brand="모래상회" user="홍길동" accountHref="https://auth.example/account" onSwitch={() => {}} navItems={[{ to: '/tenant', label: '문서' }]} onLogout={() => {}} onLogoutAll={() => {}} />}>
          <Route index element={<p>본문</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  beforeEach(() => setWidth(1280))

  it('넓은 폭: 머리띠에는 이름·계정 메뉴·테마·로그아웃, 내 계정·조직 바꾸기·모든 기기에서 로그아웃은 계정 메뉴 안의 항목이다', async () => {
    renderLayout()
    const header = screen.getByRole('banner')
    expect(within(header).getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '모든 기기에서 로그아웃' })).toBeNull() // 닫혀 있으면 큰 단추로 늘 떠 있지 않다
    const menu = within(header).getByRole('button', { name: '계정' })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(menu)
    const group = within(header).getByRole('group', { name: '계정' })
    expect(within(group).getByRole('link', { name: '내 계정' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '조직 바꾸기' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '모든 기기에서 로그아웃' })).toBeInTheDocument()
  })

  it('넓은 폭: 계정 메뉴는 Tab 으로 항목에 닿고, Esc 로 닫으며 초점이 「계정」 단추로 돌아온다', async () => {
    renderLayout()
    const menu = screen.getByRole('button', { name: '계정' })
    await userEvent.click(menu)
    await userEvent.tab()
    expect(screen.getByRole('link', { name: '내 계정' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: '조직 바꾸기' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: '모든 기기에서 로그아웃' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: '계정' })).toBeNull()
    expect(menu).toHaveFocus()
  })

  it('폰 폭: 머리띠(banner)가 없고 조직 이름·☰ 한 줄 — 이름·테마·로그아웃·계정 단추는 메뉴 안에 한 번씩만 있다', () => {
    setWidth(390)
    renderLayout()
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.getByRole('button', { name: '메뉴' })).toBeInTheDocument()
    const group = within(screen.getByRole('navigation', { name: '주 메뉴' })).getByRole('group', { name: '계정' })
    expect(within(group).getByText('홍길동')).toBeInTheDocument()
    expect(within(group).getByRole('link', { name: '내 계정' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '조직 바꾸기' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '모든 기기에서 로그아웃' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '테마 전환' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '로그아웃' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: '모든 기기에서 로그아웃' })).toHaveLength(1)
  })

  it('이름 앞의 「회원 」 머리말은 보이지 않는다', () => {
    render(<MemoryRouter><DashboardLayout brand="모래상회" user="회원 홍길동" navItems={[]} onLogout={() => {}} onLogoutAll={() => {}} /></MemoryRouter>)
    expect(screen.getByText('홍길동')).toBeInTheDocument()
    expect(screen.queryByText(/회원/)).toBeNull()
  })
})
