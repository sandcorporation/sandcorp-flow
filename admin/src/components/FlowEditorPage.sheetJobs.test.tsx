/**
 * 폰 하단 시트를 닫았다 열어도 보낸 저장·배포·승인은 이어진다(#632): 응답이 늦는 동안 같은 작업을 다시 보내지 않고,
 * 실패하면 다시 시도할 수 있다.
 */
import { render, screen, waitFor, within, act } from '@testing-library/react'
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
const DRAFT: FlowGraph = { nodes: [node('start', 'N-01', '시작'), node('ai1', 'N-02', '답변', 260)], edges: [{ from: 'start', to: 'ai1' }] }
const V: FakeVersion[] = [
  { number: 1, note: '', created_by_name: '김', created_at: '2026-10-01T09:00:00Z' },
  { number: 2, note: '', created_by_name: '박', created_at: '2026-10-02T09:00:00Z' },
]
const REQ: FakeRequest = { id: 'r1', flow_id: 'f1', flow_name: '기본 흐름', version: 2, status: 'pending', requested_by_id: 'u-other', requested_by_name: '박', decided_by_name: null, decided_at: null, decision_note: '', created_at: '2026-10-02T11:00:00Z' }

beforeEach(() => {
  vi.mocked(api.currentAgentRole).mockReturnValue('admin')
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: /max-width/.test(q), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
})
afterEach(() => { vi.unstubAllGlobals() })

const renderEditor = () => render(
  <MemoryRouter initialEntries={['/tenant/flows/f1']}>
    <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
  </MemoryRouter>,
)
const posts = (fake: ReturnType<typeof fakeFlowsApi>, tail: string) => fake.calls.filter((c) => c.method === 'POST' && c.path.endsWith(tail))
const tab = async (name: string) => within(await screen.findByRole('navigation', { name: '하단 탭' })).getByRole('button', { name })
const openVersions = async () => {
  await userEvent.click(await tab('버전'))
  return within(await screen.findByRole('dialog', { name: '버전' }))
}
const close = () => userEvent.click(screen.getByRole('button', { name: '시트 닫기' }))

describe('시트 수명과 진행 상태(#632)', () => {
  it('버전 저장: 닫고 다시 열어도, 다른 탭을 다녀와도 처리 중이며 요청은 1건이다', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, gate: { versions: gate.promise } })
    renderEditor()
    let s = await openVersions()
    await userEvent.click(await s.findByRole('button', { name: '버전 저장' }))
    await waitFor(() => expect(posts(fake, '/versions/')).toHaveLength(1))
    await close()
    s = await openVersions()
    const again = s.getByRole('button', { name: '버전 저장' })
    expect(again.getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(again)
    await userEvent.click(await tab('단계 설정'))
    s = await openVersions()
    await userEvent.click(s.getByRole('button', { name: '버전 저장' }))
    expect(posts(fake, '/versions/')).toHaveLength(1)
    await act(async () => { gate.resolve() })
    expect(await s.findByText('버전을 저장했습니다.')).toBeTruthy()
    expect(s.getByRole('button', { name: '버전 저장' }).getAttribute('aria-disabled')).toBeNull()
  })

  it('닫혀 있는 동안 실패하면 다시 열었을 때 오류가 보이고, 다시 저장할 수 있다', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, gate: { versions: gate.promise }, failOnce: ['versions'] })
    renderEditor()
    let s = await openVersions()
    await userEvent.type(await s.findByLabelText('버전 메모'), '메모')
    await userEvent.click(s.getByRole('button', { name: '버전 저장' }))
    await waitFor(() => expect(posts(fake, '/versions/')).toHaveLength(1))
    await close()
    await act(async () => { gate.resolve() })
    s = await openVersions()
    expect(await s.findByRole('alert')).toHaveTextContent('버전을 저장하지 못했습니다.')
    expect(s.getByLabelText('버전 메모')).toHaveValue('메모')
    await userEvent.click(s.getByRole('button', { name: '버전 저장' }))
    await waitFor(() => expect(posts(fake, '/versions/')).toHaveLength(2))
    expect(await s.findByText('버전을 저장했습니다.')).toBeTruthy()
  })

  it('배포: 확인 뒤 닫고 다시 열어도 배포는 1건이고, 머리 「배포」도 잠긴 채다', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, gate: { deploy: gate.promise } })
    renderEditor()
    let s = await openVersions()
    await userEvent.click(await s.findByRole('button', { name: 'v2 배포' }))
    await userEvent.click(await s.findByRole('button', { name: '그래도 배포' }))
    await waitFor(() => expect(posts(fake, '/deploy/')).toHaveLength(1))
    await close()
    const head = screen.getByRole('button', { name: '배포' })
    expect(head.getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(head)
    s = await openVersions()
    await userEvent.click(s.getByRole('button', { name: 'v2 배포' }))
    expect(s.queryByRole('group', { name: '배포 확인' })).toBeNull()
    expect(posts(fake, '/deploy/')).toHaveLength(1)
    expect(posts(fake, '/versions/')).toHaveLength(0)
    await act(async () => { gate.resolve() })
    expect(await s.findByText('v2 배포를 마쳤습니다.')).toBeTruthy()
  })

  it('승인: 닫고 다시 열어도 승인 요청은 1건이고, 실패하면 다시 승인할 수 있다', async () => {
    const gate = deferred()
    const fake = fakeFlowsApi({ graph: DRAFT, versions: V, deployedVersion: 1, requiresApproval: true, pending: { ...REQ }, requests: [{ ...REQ }], gate: { decide: gate.promise }, failOnce: ['decide'] })
    renderEditor()
    let s = await openVersions()
    await userEvent.click(await s.findByRole('button', { name: '승인' }))
    await waitFor(() => expect(posts(fake, '/approve/')).toHaveLength(1))
    await close()
    s = await openVersions()
    await userEvent.click(s.getByRole('button', { name: '승인' }))
    await userEvent.click(s.getByRole('button', { name: '거절' }))
    expect(posts(fake, '/approve/')).toHaveLength(1)
    expect(posts(fake, '/reject/')).toHaveLength(0)
    await act(async () => { gate.resolve() })
    expect(await s.findByRole('alert')).toHaveTextContent('처리하지 못했습니다.')
    await userEvent.click(s.getByRole('button', { name: '승인' }))
    await waitFor(() => expect(posts(fake, '/approve/')).toHaveLength(2))
  })
})
