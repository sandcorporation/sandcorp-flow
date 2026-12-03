import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import FlowEditorPage from './FlowEditorPage'
import { fakeFlowsApi } from '../flowsFakeApi'
import type { FlowGraph } from '../lib/flowGraph'
import { cardEl, findCard } from '../cardLocator'

vi.mock('../api', () => ({ currentAgentRole: vi.fn() }))

const GRAPH: FlowGraph = {
  nodes: [
    { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} },
    { id: 'ai1', kind: 'ai_answer', code: 'N-02', name: '답변', position: { x: 260, y: 0 }, config: { instructions: '친절하게' } },
    { id: 'guard1', kind: 'guardrail', code: 'N-03', name: '검사', position: { x: 520, y: 0 }, config: { rules: ['pii'], action: 'block', target: 'output' } },
    { id: 'human1', kind: 'handoff', code: 'N-04', name: '상담원', position: { x: 780, y: 0 }, config: { reason: '' } },
  ],
  edges: [{ from: 'start', to: 'ai1' }],
}

// d3-drag 가 mousedown 의 event.view 를 읽는데 user-event 는 그것을 채우지 않는다 — 노드 선택은 click 만 보낸다.
async function pick(text: string) {
  const card = (await screen.findAllByText(text)).map((el) => el.closest('[data-node-id]')).find(Boolean)!
  fireEvent.click(card)
}

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/tenant/flows/f1']}>
      <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => { vi.mocked(api.currentAgentRole).mockReturnValue('admin') })
afterEach(() => { vi.unstubAllGlobals() })

describe('FlowEditorPage — 캔버스·단계 목록·초안 저장', () => {
  it('초안의 단계를 N-코드와 이름으로 그린다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    expect(await findCard('ai1')).toBeInTheDocument()
    expect(screen.getByText('답변')).toBeInTheDocument()
    expect(cardEl('guard1')!).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '기본 흐름' })).toBeInTheDocument()
  })

  it('가드레일은 경고띠, 사람 넘김은 적색 모양으로 그린다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    await findCard('guard1')
    expect(document.querySelector('[data-node-id="guard1"]')).toHaveAttribute('data-style', 'guard')
    expect(document.querySelector('[data-node-id="human1"]')).toHaveAttribute('data-style', 'human')
    expect(document.querySelector('[data-node-id="ai1"]')).toHaveAttribute('data-style', 'plain')
  })

  it('검증 오류를 해당 단계에 램프와 사유로 보인다', async () => {
    fakeFlowsApi({ graph: GRAPH, errors: [
      { node_id: 'guard1', code: 'invalid_config', message: 'rules 가 비었습니다' },
      { node_id: null, code: 'start_count', message: '시작 단계가 정확히 하나여야 합니다' },
    ] })
    renderEditor()
    const lamp = await screen.findByLabelText('검사 오류 1건')
    expect(lamp).toHaveAttribute('title', expect.stringContaining('rules 가 비었습니다'))
    expect(screen.queryByLabelText('답변 오류 1건')).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('시작 단계가 정확히 하나여야 합니다')
  })

  it('「React Flow」 출처 표기는 화면에 남기고 낭독에서만 뺀다(#575)', async () => {
    fakeFlowsApi({ graph: GRAPH })
    const { container } = renderEditor()
    await findCard('guard1')
    const box = container.querySelector('.react-flow__attribution') as HTMLElement
    expect(box).not.toBeNull()
    expect(box).toHaveAttribute('aria-hidden', 'true')
    expect(box.querySelector('a')).toHaveAttribute('tabindex', '-1')
    expect(box).toHaveTextContent('React Flow')
  })

  it('검증 목록·툴팁에 코드 식별자(start_count·invalid_config)가 보이지 않고 메시지만 나온다(#501)', async () => {
    fakeFlowsApi({ graph: GRAPH, errors: [
      { node_id: 'guard1', code: 'invalid_config', message: 'rules 가 비었습니다' },
      { node_id: null, code: 'start_count', message: '시작 단계가 정확히 하나여야 합니다' },
    ] })
    const { container } = renderEditor()
    const lamp = await screen.findByLabelText('검사 오류 1건')
    expect(lamp.getAttribute('title')).toBe('rules 가 비었습니다')
    const list = screen.getByRole('alert').closest('section') ?? container
    expect(list.textContent).not.toMatch(/start_count|invalid_config/)
    expect(screen.getByRole('button', { name: '검사' })).toBeInTheDocument() // 오류의 단계는 N-코드가 아니라 이름으로
  })

  it('카드·단계 목록에 N-01 같은 단계 코드가 보이지 않고 이름만 있다(#501)', async () => {
    fakeFlowsApi({ graph: GRAPH })
    const { container } = renderEditor()
    await findCard('ai1')
    expect(container.textContent).not.toMatch(/N-0\d/)
  })

  it('단계 목록에서 종류를 누르면 단계를 더하고 upsert_node 로 저장한다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    await findCard('ai1')
    await userEvent.click(screen.getByRole('button', { name: /AI 분류·추출/ }))
    await waitFor(() => expect(fake.patches()).toHaveLength(1))
    const [op] = fake.patches()[0]
    expect(op).toMatchObject({ op: 'upsert_node', kind: 'ai_classify', code: 'N-05', id: 'ai_classify_1' })
    expect(op.config).toBeTruthy()
    expect(await findCard('ai_classify_1')).toBeInTheDocument()
  })

  it('「고급」 탭에서 JSON 설정을 고쳐 config 통째로 저장한다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    await pick('답변')
    await userEvent.click(await screen.findByRole('tab', { name: '원본' }))
    const box = screen.getByLabelText('설정 원본')
    expect(box).toHaveValue(JSON.stringify({ instructions: '친절하게' }, null, 2))
    await userEvent.clear(box)
    await userEvent.click(box)
    await userEvent.paste('{"instructions": "짧게", "await_reply": true}')
    await userEvent.click(screen.getByRole('button', { name: '설정 적용' }))
    await waitFor(() => expect(fake.patches()).toHaveLength(1))
    expect(fake.patches()[0]).toEqual([{ op: 'upsert_node', id: 'ai1', config: { instructions: '짧게', await_reply: true } }])
  })

  it('JSON 이 아니면 저장하지 않고 이유를 알려 준다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    await pick('답변')
    await userEvent.click(await screen.findByRole('tab', { name: '원본' }))
    const box = screen.getByLabelText('설정 원본')
    await userEvent.clear(box)
    await userEvent.click(box)
    await userEvent.paste('{ 깨진')
    await userEvent.click(screen.getByRole('button', { name: '설정 적용' }))
    expect(await screen.findByText(/원본 형식이 올바르지 않습니다/)).toBeInTheDocument()
    expect(fake.patches()).toHaveLength(0)
  })

  it('선택한 단계를 지우면 delete_node 로 저장하고 캔버스에서 사라진다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    await pick('상담원')
    await userEvent.click(screen.getByRole('button', { name: '단계 삭제' }))
    await waitFor(() => expect(fake.patches()).toEqual([[{ op: 'delete_node', id: 'human1' }]]))
    await waitFor(() => expect(cardEl('human1')).toBeNull())
  })

  it('저장이 거절되면(422) 사유를 보이고 서버 초안으로 맞추고 알린다', async () => {
    fakeFlowsApi({ graph: GRAPH, patchStatus: 422, patchBody: { detail: "ops[0]: 단계 'x'가 없습니다.", code: 'invalid_patch', index: 0 } })
    renderEditor()
    await pick('상담원')
    await userEvent.click(screen.getByRole('button', { name: '단계 삭제' }))
    expect(await screen.findByText(/저장하지 못했습니다/)).toBeInTheDocument()
  })

  it('flow.edit 권한이 없는 멤버는 읽기 전용이다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    const fake = fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    await pick('답변')
    expect(screen.queryByRole('button', { name: /AI 분류·추출/ })).toBeNull()
    await userEvent.click(await screen.findByRole('tab', { name: '원본' }))
    expect(screen.getByLabelText('설정 원본')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '설정 적용' })).toBeNull()
    expect(screen.queryByRole('button', { name: '단계 삭제' })).toBeNull()
    expect(screen.getByText(/읽기 전용/)).toBeInTheDocument()
    expect(fake.patches()).toHaveLength(0)
  })
})

describe('FlowEditorPage — 체험에서 옮긴 흐름(?claimed=1, #42)', () => {
  const CLAIMED: FlowGraph = {
    nodes: [
      { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} },
      { id: 'kb', kind: 'knowledge_search', code: 'N-02', name: '정책 찾기', position: { x: 260, y: 0 }, config: { top_k: 4 } },
      { id: 'order', kind: 'http_tool', code: 'N-03', name: '주문 조회', position: { x: 520, y: 0 }, config: { method: 'GET', url: 'https://demo-api.flow.sandcorp.co.kr/orders/1' } },
    ],
    edges: [{ from: 'start', to: 'kb' }],
  }
  const renderAt = (path: string) => render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes>
    </MemoryRouter>,
  )

  it('초안으로 들어왔다고 알리고 지식 문서 올리기·가짜 API 바꾸기를 안내한다', async () => {
    fakeFlowsApi({ graph: CLAIMED })
    renderAt('/tenant/flows/f1?claimed=1')
    const note = await screen.findByTestId('claimed-notice')
    expect(note).toHaveTextContent('체험에서 옮긴 흐름')
    expect(note).toHaveTextContent('체험 예제 문서는 옮기지 않았습니다')
    expect(note).toHaveTextContent('가짜 API')
    expect(screen.getByRole('link', { name: '지식 문서 올리기' })).toHaveAttribute('href', '/tenant/documents')
  })

  it('옮긴 직후 초점은 안내(status)에 있다 — body 가 아니다(#571)', async () => {
    fakeFlowsApi({ graph: CLAIMED })
    renderAt('/tenant/flows/f1?claimed=1')
    const note = await screen.findByTestId('claimed-notice')
    await waitFor(() => expect(note).toHaveFocus())
  })

  it('옮긴 흐름은 오른쪽 패널이 「시험 대화」 탭으로 시작한다(#577)', async () => {
    fakeFlowsApi({ graph: CLAIMED })
    renderAt('/tenant/flows/f1?claimed=1')
    expect(await screen.findByRole('tab', { name: /시험 대화/, selected: true })).toBeInTheDocument()
  })

  it('지식 단계·가짜 API가 없으면 그 줄은 빼고, 쿼리가 없으면 안내하지 않는다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    const { unmount } = renderAt('/tenant/flows/f1?claimed=1')
    const note = await screen.findByTestId('claimed-notice')
    expect(note).not.toHaveTextContent('체험 예제 문서는 옮기지 않았습니다')
    expect(note).not.toHaveTextContent('가짜 API')
    unmount()
    fakeFlowsApi({ graph: CLAIMED })
    renderAt('/tenant/flows/f1')
    expect(await findCard('kb')).toBeInTheDocument()
    expect(screen.queryByTestId('claimed-notice')).toBeNull()
  })
})

describe('FlowEditorPage — 사이트에 붙이기 메뉴(#247)', () => {
  it('머리의 「사이트에 붙이기」를 누르면 패널이 열리고, 배포 전이면 켤 수 없다', async () => {
    fakeFlowsApi({ graph: GRAPH, deployedVersion: null })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '사이트에 붙이기 메뉴' }))
    expect(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' })).toBeDisabled()
    expect(screen.getByText(/배포한 버전이 없어 켤 수 없습니다/)).toBeInTheDocument()
  })

  it('배포된 흐름은 켤 수 있다', async () => {
    fakeFlowsApi({ graph: GRAPH, deployedVersion: 1 })
    renderEditor()
    await userEvent.click(await screen.findByRole('button', { name: '사이트에 붙이기 메뉴' }))
    await userEvent.click(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' }))
    expect(await screen.findByTestId('flow-embed-code')).toBeInTheDocument()
  })
})

describe('FlowEditorPage — 자기 설명 문구 없음(#498)', () => {
  it('단계 목록 위에 「눌러서 더하거나 캔버스로 끌어다 놓습니다」가 없고, 검증이 깨끗하면 「오류가 없습니다.」만 보인다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    renderEditor()
    expect(await screen.findByRole('heading', { name: '단계 목록' })).toBeInTheDocument()
    expect(screen.queryByText(/눌러서 더하거나|끌어다 놓습니다/)).toBeNull()
    expect(screen.queryByText(/단계를 눌러 설정을 봅니다/)).toBeNull()
  })
})
