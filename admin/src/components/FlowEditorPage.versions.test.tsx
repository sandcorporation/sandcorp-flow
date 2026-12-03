import { render, screen, waitFor, within, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import FlowEditorPage from './FlowEditorPage'
import { fakeFlowsApi, type FakeRequest, type FakeVersion } from '../flowsFakeApi'
import type { FlowGraph } from '../lib/flowGraph'
import { deferred } from '../deferred'

vi.mock('../api', () => ({ currentAgentRole: vi.fn() }))

const node = (id: string, code: string, name: string, x = 0) => ({ id, kind: id === 'start' ? 'start' : 'ai_answer', code, name, position: { x, y: 0 }, config: {} })
const DRAFT: FlowGraph = { nodes: [node('start', 'N-01', '시작'), node('ai1', 'N-02', '새 답변', 260)], edges: [{ from: 'start', to: 'ai1' }] }
const OLD: FlowGraph = { nodes: [node('start', 'N-01', '시작'), node('old1', 'N-02', '옛 답변', 260)], edges: [{ from: 'start', to: 'old1' }] }
const V: FakeVersion[] = [
  { number: 1, note: '첫 배포본', created_by_name: '김관리', created_at: '2026-10-01T09:00:00Z' },
  { number: 2, note: '환불 문구 수정', created_by_name: '박둘째', created_at: '2026-10-02T09:00:00Z' },
]
const REQ = (o: Partial<FakeRequest> = {}): FakeRequest => ({ id: 'r1', flow_id: 'f1', flow_name: '기본 흐름', version: 2, status: 'pending', requested_by_id: 'u-other', requested_by_name: '박둘째', decided_by_name: null, decided_at: null, decision_note: '', created_at: '2026-10-02T11:00:00Z', ...o })

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/tenant/flows/f1']}>
      <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
    </MemoryRouter>,
  )
}
const panel = async () => within(await screen.findByRole('region', { name: '버전 이력' }))
const posts = (fake: ReturnType<typeof fakeFlowsApi>, tail: string) => fake.calls.filter((c) => c.method === 'POST' && c.path.endsWith(tail))

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('admin') })
afterEach(() => { vi.unstubAllGlobals() })

describe('편집기 왼쪽 — 버전 이력', () => {
  it('최신이 위, 배포 중 표시·note·만든 이를 보인다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    const rows = await p.findAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('data-version'))).toEqual(['2', '1'])
    expect(rows[0].textContent).toContain('환불 문구 수정')
    expect(rows[0].textContent).toContain('박둘째')
    expect(within(rows[1]).getByText('배포 중')).toBeTruthy()
    expect(rows[0].textContent).not.toContain('배포 중')
  })

  it('버전 보기: 그 버전의 그래프를 읽기 전용으로 보이고, 초안으로 돌아올 수 있다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, graphs: { 1: OLD }, deployedVersion: 1 })
    renderEditor()
    expect(await within(await screen.findByTestId('flow-canvas')).findByText('새 답변')).toBeTruthy()
    await userEvent.click(await (await panel()).findByRole('button', { name: 'v1 보기' }))
    const canvas = within(screen.getByTestId('flow-canvas'))
    expect(await canvas.findByText('옛 답변')).toBeTruthy()
    expect(canvas.queryByText('새 답변')).toBeNull()
    expect(screen.getByText(/v1 보는 중/)).toBeTruthy()
    expect(fake.calls.some((c) => c.path.endsWith('/versions/1/'))).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: '초안으로 돌아가기' }))
    expect(await within(screen.getByTestId('flow-canvas')).findByText('새 답변')).toBeTruthy()
    expect(within(screen.getByTestId('flow-canvas')).queryByText('옛 답변')).toBeNull()
  })

  it('버전을 보는 관리자에게는 「관리자만 시험 대화」 안내가 없다(#680)', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, graphs: { 1: OLD } })
    renderEditor()
    await userEvent.click(await (await panel()).findByRole('button', { name: 'v1 보기' }))
    await userEvent.click(await screen.findByRole('tab', { name: '시험 대화' }))
    expect(screen.getByLabelText('시험 메시지')).toBeDisabled()
    expect(screen.queryByText(/관리자만 시험 대화/)).toBeNull()
  })

  it('버전 보기 중에는 초안을 고치지 않는다(저장 호출 없음)', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, graphs: { 1: OLD } })
    renderEditor()
    await userEvent.click(await (await panel()).findByRole('button', { name: 'v1 보기' }))
    await within(screen.getByTestId('flow-canvas')).findByText('옛 답변')
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull()
    expect(fake.patches()).toEqual([])
  })

  it('「버전 저장」은 처리 중에 다시 눌러도 한 번만 보낸다(#577)', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V })
    renderEditor()
    const p = await panel()
    const save = await p.findByRole('button', { name: '버전 저장' })
    fireEvent.click(save)
    fireEvent.click(save) // 첫 요청이 끝나기 전 두 번째 제출
    await p.findByText(/버전을 저장했습니다/)
    expect(posts(fake, '/versions/')).toHaveLength(1)
  })

  it('버전 저장: note 를 적어 보내면 새 버전이 맨 위에 생긴다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V })
    renderEditor()
    const p = await panel()
    await userEvent.type(await p.findByLabelText('버전 메모'), '문구 다듬음')
    await userEvent.click(p.getByRole('button', { name: '버전 저장' }))
    await waitFor(() => expect(posts(fake, '/versions/')).toHaveLength(1))
    expect(posts(fake, '/versions/')[0].body).toEqual({ note: '문구 다듬음' })
    const rows = await p.findAllByRole('listitem')
    expect(rows[0].getAttribute('data-version')).toBe('3')
    expect(rows[0].textContent).toContain('문구 다듬음')
  })

  it('중복 가드로 새 버전이 안 생기면 적은 메모를 지우지 않는다(다음 저장에 쓴다)', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, duplicateVersion: true })
    renderEditor()
    const p = await panel()
    const memo = (await p.findByLabelText('버전 메모')) as HTMLInputElement
    await userEvent.type(memo, '환불 문구 다듬음')
    await userEvent.click(p.getByRole('button', { name: '버전 저장' }))
    expect(await p.findByText(/마지막 버전과 같아/)).toBeTruthy()
    expect(memo.value).toBe('환불 문구 다듬음')
  })

  it('검증 오류로 버전 저장이 거절되면 이유를 보인다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, errors: [{ node_id: 'ai1', code: 'x', message: '지시문이 비었습니다' }] })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '버전 저장' }))
    expect((await p.findByRole('alert')).textContent).toContain('초안에 오류')
  })
})

describe('가짜 API 를 부르는 버전의 배포 확인(#502)', () => {
  const demoNode = (id: string, name: string, url: string) => ({ id, kind: 'http_tool', code: 'N-09', name, position: { x: 0, y: 0 }, config: { url, method: 'GET' } })
  const DEMO: FlowGraph = { nodes: [node('start', 'N-01', '시작'), demoNode('lookup', '주문 조회', 'https://demo-api.flow.sandcorp.co.kr/orders/1'), demoNode('real', '재고 확인', 'https://api.example.com/stock')], edges: [] }
  const CLEAN: FlowGraph = { nodes: [node('start', 'N-01', '시작'), demoNode('real', '재고 확인', 'https://api.example.com/stock')], edges: [] }

  it('가짜 API 단계가 있는 버전은 단계 이름을 경고로 나열하고 「가짜 API 그대로 배포」를 따로 눌러야 한다 — 막지는 않는다', async () => {
    const fake = fakeFlowsApi({ graph: CLEAN, versions: V, deployedVersion: 1, graphs: { 2: DEMO } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    const group = p.getByRole('group', { name: '배포 확인' })
    expect(posts(fake, '/deploy/')).toHaveLength(0)
    expect(within(group).getByText('주문 조회(가짜 API)')).toBeTruthy()
    expect(within(group).queryByText(/재고 확인/)).toBeNull() // 실제 주소 단계는 나열하지 않는다
    expect(group).toHaveAccessibleDescription(/가짜 API/) // 경고가 대화상자 설명으로 읽힌다
    expect(within(group).queryByRole('button', { name: '그래도 배포' })).toBeNull()
    await userEvent.click(within(group).getByRole('button', { name: '가짜 API 그대로 배포' }))
    await waitFor(() => expect(posts(fake, '/deploy/')).toHaveLength(1))
    expect(posts(fake, '/deploy/')[0].body).toEqual({ version: 2 })
  })

  it('확인창이 열리면 초점이 경고에 있고, Tab 한 번에 확인 단추로 간다', async () => {
    fakeFlowsApi({ graph: CLEAN, versions: V, deployedVersion: 1, graphs: { 2: DEMO } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    const group = p.getByRole('group', { name: '배포 확인' })
    await waitFor(() => expect(group.querySelector('#deploy-confirm-warn')).toHaveFocus())
    await userEvent.tab()
    expect(within(group).getByRole('button', { name: '‘주문 조회’ 단계 열기' })).toHaveFocus() // 경고 바로 뒤에 그 단계로 가는 길(#609)
    await userEvent.tab()
    expect(within(group).getByRole('button', { name: '가짜 API 그대로 배포' })).toHaveFocus()
  })

  it('가짜 API 줄의 「‘주문 조회’ 단계 열기」는 확인을 닫고 그 단계를 골라 설정 머리로 초점을 옮긴다(#609)', async () => {
    const fake = fakeFlowsApi({ graph: DEMO, versions: V, deployedVersion: 1, graphs: { 2: DEMO } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    const group = p.getByRole('group', { name: '배포 확인' })
    expect(within(group).getByText('주문 조회(가짜 API)')).toBeTruthy()
    expect(within(group).queryByRole('button', { name: /재고 확인/ })).toBeNull() // 실제 주소 단계에는 단추가 없다
    await userEvent.click(within(group).getByRole('button', { name: '‘주문 조회’ 단계 열기' }))
    expect(p.queryByRole('group', { name: '배포 확인' })).toBeNull()
    expect(posts(fake, '/deploy/')).toHaveLength(0) // 배포하지 않았다
    const head = await screen.findByRole('heading', { name: '주문 조회' })
    await waitFor(() => expect(head).toHaveFocus())
  })

  it('가짜 API 단계가 없으면 기존 확인(시험 대화 기록 없음)만 나온다', async () => {
    fakeFlowsApi({ graph: CLEAN, versions: V, deployedVersion: 1, graphs: { 2: CLEAN } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    const group = p.getByRole('group', { name: '배포 확인' })
    expect(within(group).queryByText(/가짜 API/)).toBeNull()
    expect(within(group).getByRole('button', { name: '그래도 배포' })).toBeTruthy()
  })

  it('가짜 API 단계가 있어도 시험 대화를 했고 승인이 필요하면 「가짜 API 그대로 배포 요청」이다', async () => {
    fakeFlowsApi({ graph: CLEAN, versions: V, deployedVersion: 1, graphs: { 2: DEMO }, requiresApproval: true })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포 요청' }))
    expect(within(p.getByRole('group', { name: '배포 확인' })).getByRole('button', { name: '가짜 API 그대로 배포 요청' })).toBeTruthy()
  })
})

describe('배포·되돌리기', () => {
  it('시험 대화 없이 배포하면 한 번 확인하고, 확인하면 배포된다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    expect(posts(fake, '/deploy/')).toHaveLength(0)
    expect(p.getByText(/v2 배포 전에 확인하세요/)).toBeTruthy()
    expect(p.getByText(/이 편집기에서 시험 대화를 한 기록이 없습니다/)).toBeTruthy()
    await userEvent.click(p.getByRole('button', { name: '그래도 배포' }))
    await waitFor(() => expect(posts(fake, '/deploy/')).toHaveLength(1))
    expect(posts(fake, '/deploy/')[0].body).toEqual({ version: 2 })
    await waitFor(() => expect(within(p.getAllByRole('listitem')[0]).getByText('배포 중')).toBeTruthy())
  })

  it('머리의 「배포」는 초안을 새 버전으로 저장하고 같은 확인창을 연다 — 키보드로 확인창까지(#577)', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const head = await screen.findByRole('button', { name: '배포' })
    head.focus()
    await userEvent.keyboard('{Enter}')
    const p = await panel()
    expect(await p.findByText(/v3 배포 전에 확인하세요/)).toBeTruthy()
    expect(posts(fake, '/versions/')).toHaveLength(1)
    expect(posts(fake, '/deploy/')).toHaveLength(0)
    await userEvent.click(p.getByRole('button', { name: '그래도 배포' }))
    await waitFor(() => expect(posts(fake, '/deploy/')[0]?.body).toEqual({ version: 3 }))
  })

  it('머리 「배포」: 초안이 마지막 버전과 같으면 새 버전 없이 그 버전으로 확인한다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, duplicateVersion: true })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '배포' }))
    expect(await (await panel()).findByText(/v2 배포 전에 확인하세요/)).toBeTruthy()
    expect(posts(fake, '/versions/')).toHaveLength(1)
  })

  it('체험에서 옮겨 온 시험 대화가 서버에 있으면 배포 확인이 「시험 대화를 한 기록이 없습니다」라고 하지 않는다(#601)', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, carriedTestTurns: 3 })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    await waitFor(() => expect(p.queryByText(/시험 대화를 한 기록이 없습니다/)).toBeNull())
    expect(p.queryByRole('group', { name: '배포 확인' })).toBeNull() // 확인할 것이 없어 바로 배포된다
  })

  it('옮겨 온 시험 수는 첫 배포까지만 센다 — 배포가 끝난 뒤 다음 배포는 다시 시험 기록을 확인한다(#601)', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, carriedTestTurns: 3 })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    await waitFor(() => expect(posts(fake, '/deploy/')).toHaveLength(1))
    await waitFor(() => expect(within(p.getAllByRole('listitem')[0]).getByText('배포 중')).toBeTruthy())
    await userEvent.click(await p.findByRole('button', { name: 'v1 배포' }))
    expect(await p.findByText(/이 편집기에서 시험 대화를 한 기록이 없습니다/)).toBeTruthy()
  })

  it('버전 저장: 응답을 붙잡은 채 같은 렌더 안에서 두 번 눌러도 Enter 를 쳐도 요청은 1건이고 처리 중엔 aria-disabled 다(#602)', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, gate: { versions: gate.promise } })
    renderEditor()
    const p = await panel()
    const btn = await p.findByRole('button', { name: '버전 저장' })
    act(() => { btn.click(); btn.click() }) // 렌더가 끝나기 전의 두 이벤트 — state 가드는 둘 다 통과시킨다
    await waitFor(() => expect(posts(fake, '/versions/')).toHaveLength(1))
    expect(btn.getAttribute('aria-disabled')).toBe('true')
    await userEvent.type(p.getByLabelText('버전 메모'), '메모{Enter}')
    expect(posts(fake, '/versions/')).toHaveLength(1)
    gate.resolve()
    await waitFor(() => expect(btn.getAttribute('aria-disabled')).toBeNull())
    expect(posts(fake, '/versions/')).toHaveLength(1)
  })

  it('머리 「배포」: 처리 중에 다시 눌러도 저장·확인은 한 번이고 단추는 aria-disabled 다(#602)', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, gate: { versions: gate.promise } })
    renderEditor()
    const head = await screen.findByRole('button', { name: '배포' })
    await userEvent.click(head)
    await waitFor(() => expect(posts(fake, '/versions/')).toHaveLength(1))
    await waitFor(() => expect(head.getAttribute('aria-disabled')).toBe('true'))
    await userEvent.click(head)
    await userEvent.click(head)
    expect(posts(fake, '/versions/')).toHaveLength(1)
    gate.resolve()
    const p = await panel()
    expect(await p.findByRole('group', { name: '배포 확인' })).toBeTruthy()
    expect(posts(fake, '/versions/')).toHaveLength(1)
    expect(posts(fake, '/deploy/')).toHaveLength(0)
  })

  it('배포 확인에서 「그래도 배포」를 같은 렌더 안에서 두 번 눌러도 배포는 1건이다(#602)', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, gate: { deploy: gate.promise } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    const go = p.getByRole('button', { name: '그래도 배포' })
    act(() => { go.click(); go.click() })
    await waitFor(() => expect(posts(fake, '/deploy/')).toHaveLength(1))
    gate.resolve()
    await waitFor(() => expect(within(p.getAllByRole('listitem')[0]).getByText('배포 중')).toBeTruthy())
    expect(posts(fake, '/deploy/')).toHaveLength(1)
  })

  it('이미 배포 중인 버전 안내의 조사는 받침을 따른다 — 「v2가」·「v3이」(#602)', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 2, duplicateVersion: true })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '배포' }))
    expect(await (await panel()).findByText('v2가 이미 배포 중입니다. 고친 내용이 없습니다.')).toBeTruthy()
  })

  it('확인에서 취소하면 배포하지 않는다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    await userEvent.click(p.getByRole('button', { name: '취소' }))
    expect(posts(fake, '/deploy/')).toHaveLength(0)
    expect(p.queryByText(/시험 대화를 한 기록이 없습니다/)).toBeNull()
  })

  it('되돌리기는 한 번 눌러 바로 앞 버전으로 간다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 2 })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(posts(fake, '/rollback/')).toHaveLength(1))
    await waitFor(() => expect(within(p.getAllByRole('listitem')[1]).getByText('배포 중')).toBeTruthy())
  })

  it('앞선 버전이 없으면 되돌리기를 끄고 이유를 보인다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const b = await (await panel()).findByRole('button', { name: '되돌리기' })
    expect((b as HTMLButtonElement).disabled).toBe(true)
    expect(b.closest('[title]')?.getAttribute('title')).toContain('앞선 버전')
  })
})

describe('배포 승인 옵션이 켜진 조직', () => {
  it('배포 버튼이 「배포 요청」으로 바뀌고, 누르면 대기 요청이 보인다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포 요청' }))
    await userEvent.click(p.getByRole('button', { name: '그래도 배포 요청' }))
    await waitFor(() => expect(posts(fake, '/deploy/')).toHaveLength(1))
    expect(await p.findByText(/v2 승인 대기/)).toBeTruthy()
    expect((p.getByRole('button', { name: 'v2 배포 요청' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('본인이 올린 요청은 승인 버튼이 꺼지고 이유가 보인다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ({ requested_by_id: 'u-me', requested_by_name: '나' }), requests: [REQ({ requested_by_id: 'u-me', requested_by_name: '나' })], me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    const b = (await p.findByRole('button', { name: '승인' })) as HTMLButtonElement
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(p.getByText(/다른 관리자가 승인/)).toBeTruthy()
  })

  it('본인 요청의 「승인」은 키보드 초점을 받고 이름과 이유가 함께 읽히며 눌러도 승인하지 않는다(#603)', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ({ requested_by_id: 'u-me', requested_by_name: '나' }), requests: [REQ({ requested_by_id: 'u-me', requested_by_name: '나' })], me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    const b = await p.findByRole('button', { name: '승인' })
    b.focus()
    expect(document.activeElement).toBe(b) // disabled 면 초점을 받지 못한다
    expect(b.getAttribute('aria-disabled')).toBe('true')
    const reason = document.getElementById(b.getAttribute('aria-describedby') ?? '')
    expect(reason?.textContent).toBe('본인이 올린 요청은 다른 관리자가 승인해야 합니다.')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(b)
    expect(posts(fake, '/approve/')).toHaveLength(0)
    expect(p.queryByRole('group', { name: '배포 확인' })).toBeNull()
  })

  it('표시 이름이 같은 다른 Admin 의 요청은 승인 버튼이 켜진다(#421)', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ({ requested_by_name: '나' }), requests: [REQ({ requested_by_name: '나' })], me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    expect(await p.findByRole('button', { name: '승인' })).toBeEnabled()
    expect(p.queryByText(/다른 관리자가 승인/)).toBeNull()
  })

  it('다른 Admin 의 요청은 승인하면 배포되고 대기가 사라진다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ(), requests: [REQ()], me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '승인' }))
    await waitFor(() => expect(posts(fake, '/approve/')).toHaveLength(1))
    await waitFor(() => expect(p.queryByText(/승인 대기/)).toBeNull())
    expect(within(p.getAllByRole('listitem')[0]).getByText('배포 중')).toBeTruthy()
  })

  it('거절하면 사유 없이도 요청이 닫힌다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ(), requests: [REQ()] })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '거절' }))
    await waitFor(() => expect(posts(fake, '/reject/')).toHaveLength(1))
    await waitFor(() => expect(p.queryByText(/승인 대기/)).toBeNull())
  })

  it('요청을 올린 뒤 거절돼 요청이 닫히면 「배포를 요청했습니다」 안내가 사라진다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포 요청' }))
    await userEvent.click(p.getByRole('button', { name: '그래도 배포 요청' }))
    expect(await p.findByText(/v2 배포를 요청했습니다/)).toBeTruthy()
    await p.findByText(/v2 승인 대기/)
    await userEvent.click(p.getByRole('button', { name: '거절' }))
    await waitFor(() => expect(p.queryByText(/승인 대기/)).toBeNull())
    expect(p.queryByText(/배포를 요청했습니다/)).toBeNull()
  })
})

describe('권한 없는 멤버', () => {
  it('저장·배포·되돌리기는 꺼지고 이유가 보인다, 보기는 된다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, graphs: { 1: OLD } })
    renderEditor()
    const p = await panel()
    expect(p.queryByLabelText('버전 메모')).toBeNull()
    const d = (await p.findByRole('button', { name: 'v2 배포' })) as HTMLButtonElement
    expect(d.disabled).toBe(true)
    expect(d.closest('[title]')?.getAttribute('title')).toContain('관리자')
    expect((p.getByRole('button', { name: '되돌리기' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(p.getByRole('button', { name: 'v1 보기' }))
    expect(await within(screen.getByTestId('flow-canvas')).findByText('옛 답변')).toBeTruthy()
  })
})

describe('동작 뒤 초점·꺼짐 이유(#475)', () => {
  it('배포하면 「배포」 단추가 사라져도 초점이 body 로 빠지지 않고 결과 알림으로 간다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: 'v2 배포' }))
    await userEvent.click(p.getByRole('button', { name: '그래도 배포' }))
    const status = await p.findByRole('status')
    await waitFor(() => expect(status).toHaveFocus())
    expect(status).toHaveTextContent('v2 배포를 마쳤습니다')
    expect(document.activeElement).not.toBe(document.body)
  })

  it('버전 저장이 끝나면 초점이 결과 알림에 있다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '버전 저장' }))
    const status = await p.findByRole('status')
    await waitFor(() => expect(status).toHaveFocus())
    expect(status).toHaveTextContent('버전을 저장했습니다')
  })

  it('더 새 버전(v2)이 있으면 「앞선 버전이 없습니다」는 보이는 글에서 빠진다 — 툴팁에만 남는다(#574)', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    const b = await p.findByRole('button', { name: '되돌리기' })
    expect(b).toBeDisabled()
    expect(p.queryByText(/보다 앞선 버전이 없습니다/)).toBeNull()
  })

  it('되돌리기 꺼짐 이유가 title 에만 있지 않고 보이는 글이며 단추의 설명이다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V.slice(0, 1), deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    const b = await p.findByRole('button', { name: '되돌리기' })
    expect(b).toBeDisabled()
    expect(b).toHaveAccessibleDescription(/보다 앞선 버전이 없습니다/)
    expect(p.getByText(/보다 앞선 버전이 없습니다/)).toBeVisible()
  })
})

describe('배포 확인·승인 뒤 초점과 결과(#537)', () => {
  const demoNode = (id: string, name: string, url: string) => ({ id, kind: 'http_tool', code: 'N-09', name, position: { x: 0, y: 0 }, config: { url, method: 'GET' } })
  const DEMO: FlowGraph = { nodes: [node('start', 'N-01', '시작'), demoNode('lookup', '주문 조회', 'https://demo-api.flow.sandcorp.co.kr/orders/1')], edges: [] }

  it('확인창에서 「취소」하면 누른 「배포」 단추로 초점이 돌아온다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    const open = await p.findByRole('button', { name: 'v2 배포' })
    await userEvent.click(open)
    await userEvent.click(p.getByRole('button', { name: '취소' }))
    expect(p.queryByRole('group', { name: '배포 확인' })).toBeNull()
    expect(open).toHaveFocus()
  })

  it('확인창에서 Esc 를 눌러도 누른 단추로 돌아온다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    const open = await p.findByRole('button', { name: 'v2 배포' })
    await userEvent.click(open)
    await waitFor(() => expect(document.getElementById('deploy-confirm-warn')).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    expect(p.queryByRole('group', { name: '배포 확인' })).toBeNull()
    expect(open).toHaveFocus()
  })

  it('버전을 읽는 동안 배포 단추는 disabled 가 아니라 aria-disabled 라 초점을 잃지 않고, 확인창이 그 사이 옮긴 초점을 빼앗지 않는다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1 })
    renderEditor()
    const p = await panel()
    const open = await p.findByRole('button', { name: 'v2 배포' })
    await userEvent.click(open)
    expect(open).not.toBeDisabled()
    // 확인창이 열린 뒤 사용자가 바깥으로 초점을 옮기면 다음 갱신이 빼앗지 않는다
    const note = p.getByRole('textbox', { name: '버전 메모' })
    note.focus()
    expect(note).toHaveFocus()
  })

  it('두 번째 관리자가 「승인」하면 결과가 알림으로 읽히고 초점이 거기로 간다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ(), requests: [REQ()], me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '승인' }))
    await waitFor(() => expect(posts(fake, '/approve/')).toHaveLength(1))
    const status = await p.findByRole('status')
    expect(status).toHaveTextContent('v2 배포를 승인했습니다.')
    await waitFor(() => expect(status).toHaveFocus())
  })

  it('거절해도 결과가 알림으로 읽히고 초점이 거기로 간다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: REQ(), requests: [REQ()] })
    renderEditor()
    const p = await panel()
    await userEvent.click(await p.findByRole('button', { name: '거절' }))
    const status = await p.findByRole('status')
    expect(status).toHaveTextContent('v2 배포 요청을 거절했습니다.')
    await waitFor(() => expect(status).toHaveFocus())
  })

  it('승인자에게도 가짜 API 경고가 나오고, 「가짜 API 그대로 승인」을 눌러야 승인된다', async () => {
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, graphs: { 2: DEMO }, requiresApproval: true, pending: REQ(), requests: [REQ()], me: { name: '나', email: 'me@x.kr' } })
    renderEditor()
    const p = await panel()
    const approve = await p.findByRole('button', { name: '승인' })
    await userEvent.click(approve)
    const group = await p.findByRole('group', { name: '배포 확인' })
    expect(posts(fake, '/approve/')).toHaveLength(0)
    expect(within(group).getByText('주문 조회(가짜 API)')).toBeTruthy()
    await userEvent.click(within(group).getByRole('button', { name: '취소' }))
    expect(approve).toHaveFocus()
    await userEvent.click(approve)
    await userEvent.click(within(await p.findByRole('group', { name: '배포 확인' })).getByRole('button', { name: '가짜 API 그대로 승인' }))
    await waitFor(() => expect(posts(fake, '/approve/')).toHaveLength(1))
  })
})

describe('편집기 — 초안으로 돌아간 뒤 초점(#659)', () => {
  it('보던 버전의 「보기」 단추에 있다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: V, graphs: { 1: OLD }, deployedVersion: 1 })
    renderEditor()
    await userEvent.click(await (await panel()).findByRole('button', { name: 'v1 보기' }))
    const back = await screen.findByRole('button', { name: '초안으로 돌아가기' })
    back.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'v1 보기' })))
  })
})
