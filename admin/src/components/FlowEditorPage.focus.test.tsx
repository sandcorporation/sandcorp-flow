/** 편집기: 단계를 더하고 지운 뒤·검증 오류 항목을 누른 뒤 초점과 알림, 코드 식별자·「next」 노출(#538). */
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import FlowEditorPage from './FlowEditorPage'
import { fakeFlowsApi } from '../flowsFakeApi'
import type { FlowGraph } from '../lib/flowGraph'

vi.mock('../api', () => ({ currentAgentRole: vi.fn() }))

const GRAPH: FlowGraph = {
  nodes: [
    { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} },
    { id: 'ai1', kind: 'ai_answer', code: 'N-02', name: '', position: { x: 260, y: 0 }, config: {} },
    { id: 'ai2', kind: 'ai_answer', code: 'N-03', name: '', position: { x: 520, y: 0 }, config: {} },
  ],
  edges: [{ from: 'start', to: 'ai1' }],
}

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/tenant/flows/f1']}>
      <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
    </MemoryRouter>,
  )
}
const stepButton = async (name: string) => within(await screen.findByRole('region', { name: '단계 목록' })).findByRole('button', { name })

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('admin') })
afterEach(() => { vi.unstubAllGlobals() })

describe('단계 더하기(#538)', () => {
  it('목록의 단추로 단계를 더하면 알리고, 초점이 새 단계의 설정 머리로 가서 Space 연타가 단계를 쌓지 않는다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const add = await stepButton('AI 분류·추출')
    add.focus()
    await userEvent.keyboard(' ')

    expect(await screen.findByText('‘AI 분류·추출’ 단계를 더했습니다.')).toBeInTheDocument()
    const head = await screen.findByRole('heading', { level: 2, name: 'AI 분류·추출' })
    await waitFor(() => expect(head).toHaveFocus())
    await userEvent.keyboard(' ')
    const upserts = fake.calls.filter((c) => c.method === 'PATCH' || (c.method === 'POST' && c.path.includes('draft')))
    expect(upserts).toHaveLength(1)
  })

  it('단계 설정 머리는 종류 이름이고 N-코드는 data-code 로만 있다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const add = await stepButton('지식 검색')
    await userEvent.click(add)
    const head = await screen.findByRole('heading', { level: 2, name: '지식 검색' })
    expect(head.parentElement).not.toHaveTextContent(/N-\d\d/)
    expect(head.parentElement?.querySelector('[data-code]')).not.toBeNull()
  })
})

describe('지우기·오류 이동(#538)', () => {
  it('「단계 삭제」 뒤에는 알리고 초점이 캔버스로 간다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    fireEvent.click((await screen.findAllByText('시작')).map((el) => el.closest('[data-node-id]')).find(Boolean)!)
    await userEvent.click(await screen.findByRole('button', { name: '단계 삭제' }))
    expect(await screen.findByText('‘시작’ 단계를 지웠습니다.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('group', { name: '흐름 캔버스' })).toHaveFocus())
  })

  it('검증 오류 항목을 누르면 그 단계 설정 머리로 초점이 간다 — 오류 문구에 코드 식별자가 없다', async () => {
    fakeFlowsApi({ graph: GRAPH, errors: [{ node_id: 'ai2', code: 'unreachable_node', message: '시작 단계에서 이 단계로 가는 길이 없습니다' }] })
    renderEditor()
    await userEvent.click(await screen.findByRole('tab', { name: '단계 설정' }))
    expect(screen.queryByText(/unreachable_node/)).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'AI 답변 2' }))
    const head = await screen.findByRole('heading', { level: 2, name: 'AI 답변 2' })
    await waitFor(() => expect(head).toHaveFocus())
    expect(screen.getByText('시작 단계에서 이 단계로 가는 길이 없습니다')).toBeInTheDocument()
  })
})

describe('캔버스·패널 이름(#538)', () => {
  it('캔버스 이름은 짧고 조작 설명은 aria-description 이다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    const group = await screen.findByRole('group', { name: '흐름 캔버스' })
    expect(group).toHaveAttribute('aria-description', '방향키로 단계 이동, Enter 로 선택')
  })

  it('오른쪽 패널의 랜드마크 이름은 지금 탭 이름이다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    expect(await screen.findByRole('complementary', { name: '단계 설정' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '시험 대화' }))
    expect(await screen.findByRole('complementary', { name: '시험 대화' })).toBeInTheDocument()
  })

  it('같은 이름의 단계 둘은 캔버스 카드에서도 꼬리표로 갈린다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    expect((await screen.findByText('AI 답변 1')).tagName).toBe('H5')
    expect(screen.getByText('AI 답변 2').tagName).toBe('H5')
  })
})
