/**
 * 조회 재조회 실패(#473): 값은 두고 오류를 함께 보인다.
 * - 주기 재조회·다시 시도는 오류 영역을 지웠다 다시 붙이지 않는다(낭독기가 매번 다시 읽지 않게).
 * - 승인·거절·초대·역할 변경은 됐는데 목록 재조회만 실패하면 「못 했습니다」가 아니라 「처리는 됐지만 목록을 못 불러왔어요」.
 * - 체험 세션 조회 실패는 「옮길 체험이 없어요」가 아니다. 계정 정보를 못 읽으면 배포 단추 이름을 단정하지 않는다.
 * fetch 경계만 대역이다 — 화면·api.ts·생성 클라이언트·mutator 는 실제 코드가 돈다.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useLoad } from '../lib/useLoad'
import LoadError from './LoadError'
import FlowsTab from './FlowsTab'
import FlowEditorPage from './FlowEditorPage'
import { deferred } from '../deferred'
import { flushAsync } from '../flushAsync'
import { fakeFlowsApi, type FakeRequest } from '../flowsFakeApi'
import * as api from '../api'

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), currentAgentRole: vi.fn() }))

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('admin') })
afterEach(() => { vi.unstubAllGlobals() })

describe('useLoad — 값이 한 번도 없을 때의 주기 재조회', () => {
  function Probe({ load }: { load: () => Promise<string> }) {
    const l = useLoad(load, [])
    return (
      <div>
        <button type="button" onClick={() => void l.reload()}>재조회</button>
        {l.loading && <p>불러오는 중</p>}
        {l.error && <LoadError message={l.error} onRetry={l.reload} />}
        {l.data && <p>{l.data}</p>}
      </div>
    )
  }

  it('재조회가 도는 동안·실패한 뒤에도 오류 영역(role=alert)을 지우지 않고 새로 붙이지도 않는다', async () => {
    const pending = [deferred<string>(), deferred<string>()]
    let n = 0
    const load = vi.fn(() => (n++ === 0 ? Promise.reject(new Error('x')) : pending[n - 2].promise))
    const { container } = render(<Probe load={load} />)
    const alert = await screen.findByRole('alert')
    const added: Node[] = []
    const watcher = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((a) => added.push(a))))
    watcher.observe(container, { childList: true, subtree: true })

    await userEvent.click(screen.getByRole('button', { name: '재조회' }))
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('alert')).toBe(alert) // 요청이 도는 동안 그대로
    expect(screen.queryByText('불러오는 중')).toBeNull()

    pending[0].reject(new Error('again'))
    await flushAsync()
    expect(screen.getByRole('alert')).toBe(alert) // 또 실패해도 같은 노드
    expect(added.filter((a) => a instanceof Element && (a.getAttribute('role') === 'alert' || a.querySelector('[role=alert]')))).toEqual([])
    watcher.disconnect()

    await userEvent.click(screen.getByRole('button', { name: '재조회' }))
    pending[1].resolve('들어왔다')
    expect(await screen.findByText('들어왔다')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('「다시 시도」는 받는 동안 눌러도 요청을 겹치지 않고, 끝나면 다시 누를 수 있다', async () => {
    const gate = deferred<string>()
    let n = 0
    const load = vi.fn(() => (n++ === 0 ? Promise.reject(new Error('x')) : gate.promise))
    render(<Probe load={load} />)
    const retry = await screen.findByRole('button', { name: '다시 시도' })
    await userEvent.click(retry)
    expect(screen.getByRole('alert')).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(screen.getByRole('button', { name: '다시 받는 중…' }))
    expect(load).toHaveBeenCalledTimes(2) // 두 번째 클릭은 막혔다
    gate.resolve('끝')
    expect(await screen.findByText('끝')).toBeInTheDocument()
  })
})

const REQ = (o: Partial<FakeRequest> = {}): FakeRequest => ({ id: 'r1', flow_id: 'f1', flow_name: '기본 흐름', version: 2, status: 'pending', requested_by_id: 'u-other', requested_by_name: '박둘째', decided_by_name: null, decided_at: null, decision_note: '', created_at: '2026-10-02T11:00:00Z', ...o })

describe('FlowsTab — 승인은 됐는데 재조회만 실패', () => {
  it('두 버튼이 비활성으로 굳지 않고, 「처리는 됐지만 목록을 불러오지 못했어요」 + 다시 시도로 알린다', async () => {
    const fake = fakeFlowsApi({ graph: { nodes: [], edges: [] }, versions: [{ number: 2, note: '', created_by_name: '박둘째', created_at: '2026-10-02T09:00:00Z' }], requests: [REQ()], me: { name: '나', email: 'me@example.com' } })
    let approved = false
    vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/r1/approve/')) approved = true
      if (approved && u.includes('/deploy-requests/') && !u.endsWith('/approve/')) return Promise.resolve(new Response('{}', { status: 500 }))
      return fake.fetch(url, init)
    })
    render(<MemoryRouter initialEntries={['/tenant/flows']}><Routes><Route path="/tenant/flows" element={<FlowsTab />} /></Routes></MemoryRouter>)
    const region = within(await screen.findByRole('region', { name: '배포 요청' }))
    await userEvent.click(await region.findByRole('button', { name: '승인' }))
    expect(await screen.findByText('처리는 됐지만 목록을 불러오지 못했어요.')).toBeInTheDocument()
    expect(region.getByRole('button', { name: '승인' })).toBeEnabled()
    expect(region.getByRole('button', { name: '거절' })).toBeEnabled()

    approved = false // 서버가 살아났다 — 이제 목록에서 요청이 사라진다
    fake.calls.length = 0
    await userEvent.click(region.getByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(fake.calls.some((c) => c.method === 'GET' && c.path.includes('/deploy-requests/'))).toBe(true))
  })

  it('목록을 불러오지 못하면 「다시 시도」가 붙는다(주기와 무관하게 오류가 그대로)', async () => {
    const fake = fakeFlowsApi({ graph: { nodes: [], edges: [] }, requests: [REQ()] })
    vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).includes('/deploy-requests/') ? Promise.resolve(new Response('{}', { status: 500 })) : fake.fetch(url, init))
    render(<MemoryRouter initialEntries={['/tenant/flows']}><Routes><Route path="/tenant/flows" element={<FlowsTab />} /></Routes></MemoryRouter>)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('배포 요청 목록을 불러오지 못했습니다.')
    expect(within(alert).getByRole('button', { name: '다시 시도' })).toBeInTheDocument()
  })
})

describe('편집기 — 계정 정보(승인 필요 여부)를 못 읽었을 때', () => {
  const versions = [{ number: 1, note: '', created_by_name: '김관리', created_at: '2026-10-01T09:00:00Z' }]
  const renderEditor = () => render(
    <MemoryRouter initialEntries={['/tenant/flows/f1']}>
      <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
    </MemoryRouter>,
  )

  it('설정 조회가 실패하면 「배포」/「배포 요청」을 단정하지 않는다', async () => {
    const fake = fakeFlowsApi({ graph: { nodes: [{ id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} }], edges: [] }, versions, requiresApproval: true })
    vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).includes('/api/tenant/config/') ? Promise.resolve(new Response('{}', { status: 500 })) : fake.fetch(url, init))
    renderEditor()
    const panel = within(await screen.findByRole('region', { name: '버전 이력' }))
    expect(await panel.findByRole('button', { name: 'v1 배포 또는 요청' })).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'v1 배포' })).toBeNull()
    expect(panel.queryByRole('button', { name: 'v1 배포 요청' })).toBeNull()
    expect(panel.getByText(/승인이 필요한지 확인하지 못했어요/)).toBeInTheDocument()
  })

  it('설정을 읽으면 승인이 필요한 조직은 「배포 요청」, 아니면 「배포」', async () => {
    const graph = { nodes: [{ id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} }], edges: [] }
    fakeFlowsApi({ graph, versions, requiresApproval: true })
    renderEditor()
    const panel = within(await screen.findByRole('region', { name: '버전 이력' }))
    expect(await panel.findByRole('button', { name: 'v1 배포 요청' })).toBeInTheDocument()
    expect(panel.queryByText(/승인이 필요한지 확인하지 못했어요/)).toBeNull()
  })
})
