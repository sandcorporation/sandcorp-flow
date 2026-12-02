import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import FlowEditorPage from './FlowEditorPage'
import { fakeFlowsApi, type FakeRequest } from '../flowsFakeApi'
import type { FlowGraph } from '../lib/flowGraph'

vi.mock('../api', () => ({ currentAgentRole: vi.fn() }))

const node = (id: string, code: string, name: string, x = 0) => ({ id, kind: id === 'start' ? 'start' : 'ai_answer', code, name, position: { x, y: 0 }, config: {} })
const DRAFT: FlowGraph = { nodes: [node('start', 'N-01', '시작'), node('ai1', 'N-02', '새 답변', 260)], edges: [{ from: 'start', to: 'ai1' }] }
const REQ: FakeRequest = { id: 'r1', flow_id: 'f1', flow_name: '기본 흐름', version: 2, status: 'pending', requested_by_id: 'u-other', requested_by_name: '박둘째', decided_by_name: null, decided_at: null, decision_note: '', created_at: '2026-10-02T11:00:00Z' }

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/tenant/flows/f1']}>
      <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
    </MemoryRouter>,
  )
}

/** Member 의 흐름 상세 응답 — 서버가 `pending_request` 를 비우고 `flow.has_pending_request` 만 남긴다(#462). */
function asMemberResponses() {
  const inner = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init)
    if ((init?.method ?? 'GET') !== 'GET' || !/\/flows\/[^/]+\/$/.test(new URL(String(input), 'http://x').pathname)) return res
    const body = await res.json()
    return new Response(JSON.stringify({ ...body, pending_request: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
}

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('member') })
afterEach(() => { vi.unstubAllGlobals() })

describe('편집기 — Member 가 받는 흐름 상세', () => {
  it('pending_request 가 비어 와도 편집기와 버전 이력이 그려지고 요청자·요청 카드는 없다', async () => {
    fakeFlowsApi({ graph: DRAFT, versions: [{ number: 2, note: '환불 문구 수정', created_by_name: '김관리', created_at: '2026-10-02T09:00:00Z' }], deployedVersion: null, pending: REQ })
    asMemberResponses()
    renderEditor()

    expect(await within(await screen.findByTestId('flow-canvas')).findByText('새 답변')).toBeTruthy()
    const panel = within(await screen.findByRole('region', { name: '버전 이력' }))
    expect(await panel.findByText(/환불 문구 수정/)).toBeTruthy()
    expect(screen.queryByText(/승인 대기/)).toBeNull()
    expect(screen.queryByText(/박둘째/)).toBeNull()
    expect(screen.queryByRole('button', { name: '승인' })).toBeNull()
  })
})
