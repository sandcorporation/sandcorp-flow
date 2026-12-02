import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import TryPage from './TryPage'
import TryFlowPage from './TryFlowPage'
import { fakeFlowsApi } from '../flowsFakeApi'
import { resetEmbedForTest } from '../lib/embed'
import type { FlowGraph } from '../lib/flowGraph'
import { cardEl, findCard } from '../cardLocator'

// 방문 즉시 편집기(#195, ADR-0032 초안): /try?template=… 는 카드 없이 곧바로 편집기를 열고, 세션은 첫 쓰기에 만든다.
const GRAPH: FlowGraph = {
  nodes: [
    { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} },
    { id: 'ai1', kind: 'ai_answer', code: 'N-02', name: '답변', position: { x: 260, y: 0 }, config: { instructions: '친절하게' } },
  ],
  edges: [{ from: 'start', to: 'ai1' }],
}
const TEMPLATES = [
  { id: 'sandcorp_home', name: 'Sandcorp 홈 상담', documents: ['회사 소개'] },
  { id: 'shop_support', name: '쇼핑몰 고객 지원', documents: [] },
]
const RAN = [
  { event: 'start', data: { flow_id: 'f1' } },
  { event: 'reply', data: { text: '안녕하세요' } },
  { event: 'done', data: { ran: true, handoff: false, note: '', errors: [], session_id: 's1', code: null } },
]

function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}{l.search}</p> }
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/try" element={<TryPage />} />
        <Route path="/try/flow/:id" element={<TryFlowPage />} />
      </Routes>
    </MemoryRouter>,
  )
}
const posts = (fake: ReturnType<typeof fakeFlowsApi>) => fake.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/api/try/sessions/'))
async function rename(nodeName: string, to: string) {
  fireEvent.click((await screen.findAllByText(nodeName)).map((el) => el.closest('[data-node-id]')).find(Boolean)!)
  const name = await within(await screen.findByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })).findByLabelText('이름')
  await userEvent.clear(name)
  await userEvent.type(name, to)
  fireEvent.blur(name)
}
beforeEach(() => resetEmbedForTest())
afterEach(() => { vi.unstubAllGlobals() })

describe('방문 즉시 편집기 — 진입은 아무것도 만들지 않는다', () => {
  it('?template=home 이면 카드 없이 홈 템플릿 편집기가 뜨고, 템플릿·단계 틀·세션 읽기 세 가지만 부른다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    expect(await findCard('ai1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /체험해 보기/ })).toBeNull()
    await waitFor(() => expect(fake.calls.some((c) => c.path.endsWith('/api/try/node-schema/'))).toBe(true))
    const paths = new Set(fake.calls.map((c) => `${c.method} ${c.path.replace(/^.*\/api\//, '/api/')}`))
    expect(paths).toEqual(new Set(['GET /api/try/templates/sandcorp_home/', 'GET /api/try/node-schema/', 'GET /api/try/session/']))
    expect(posts(fake)).toHaveLength(0)
    expect(screen.getByTestId('where')).toHaveTextContent('/try?template=home')
  })

  it('무세션 편집기는 4xx 응답을 받지 않는다(401 try_no_session 없음)', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    expect(await findCard('ai1')).toBeInTheDocument()
    await waitFor(() => expect(fake.calls.length).toBeGreaterThanOrEqual(3))
    expect((await fake.statuses()).filter((s) => s.status >= 400)).toEqual([])
  })

  it('세션이 있고 같은 템플릿이면 그 사본을 연다 — 주소는 그대로, 세션을 새로 만들지 않는다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: { flow_id: 'f1', template: 'sandcorp_home', turns_remaining: 17 } } })
    renderAt('/try?template=home')
    expect(await findCard('ai1')).toBeInTheDocument()
    expect(fake.calls.some((c) => c.method === 'GET' && c.path.endsWith('/api/try/flows/f1/'))).toBe(true)
    expect(await screen.findByText(/남은 대화 17번/)).toBeInTheDocument()
    expect(posts(fake)).toHaveLength(0)
    expect(screen.getByTestId('where')).toHaveTextContent('/try?template=home')
  })

  it('세션이 다른 템플릿 것이면 그 사본이 아니라 이 템플릿을 연다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: { flow_id: 'f9', template: 'shop_support', turns_remaining: 17 } } })
    renderAt('/try?template=home')
    expect(await findCard('ai1')).toBeInTheDocument()
    expect(fake.calls.some((c) => c.path.endsWith('/api/try/templates/sandcorp_home/'))).toBe(true)
    expect(fake.calls.some((c) => c.path.includes('/api/try/flows/'))).toBe(false)
  })

  it('모르는 템플릿이면 카드 고르기로 내려앉고 그렇다고 알린다', async () => {
    fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=nope')
    expect(await screen.findByText(/템플릿을 찾지 못했/)).toBeInTheDocument()
    expect(await screen.findByText('쇼핑몰 고객 지원')).toBeInTheDocument()
  })
})

describe('방문 즉시 편집기 — 첫 쓰기에 세션', () => {
  it('첫 단계 설정 변경이 세션을 한 번 만들고, 고친 지역 그래프를 그 POST 에 실어 보낸다(연산 PATCH 없음)', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    await screen.findByText(/검증 (통과|오류)/)
    expect(screen.queryByText('처음 고치면 체험이 시작돼요')).toBeNull() // 문구를 없앴다(#501)
    expect(screen.queryByText('초안 저장됨')).toBeNull() // 세션 전엔 저장 상태 자리가 비어 있다
    await rename('답변', '새 답변')
    await waitFor(() => expect(posts(fake)).toHaveLength(1))
    expect(posts(fake)).toHaveLength(1)
    const body = posts(fake)[0].body as { template: string; graph: FlowGraph }
    expect(body.template).toBe('sandcorp_home')
    expect(body.graph.nodes.find((n) => n.id === 'ai1')!.name).toBe('새 답변')
    expect(fake.patches()).toHaveLength(0)
    expect(await screen.findByText('초안 저장됨')).toBeInTheDocument()
    expect(await screen.findByText(/남은 대화 20번/)).toBeInTheDocument()
  })

  it('세션을 만드는 동안 편집이 더 들어와도 POST 는 한 번이고 두 편집 모두 순서대로 저장된다', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null, startGate: () => gate } })
    renderAt('/try?template=home')
    await rename('답변', '첫째')
    await waitFor(() => expect(posts(fake)).toHaveLength(1))
    await rename('시작', '둘째')
    expect(screen.getByText('저장 중')).toBeInTheDocument()
    release()
    await waitFor(() => expect(fake.patches()).toHaveLength(1))
    expect(posts(fake)).toHaveLength(1)
    expect((posts(fake)[0].body.graph as FlowGraph).nodes.find((n) => n.id === 'ai1')!.name).toBe('첫째')
    expect(fake.patches()).toEqual([[{ op: 'upsert_node', id: 'start', name: '둘째' }]]) // POST 가 못 실은 연산만 뒤따른다
    expect(await screen.findByText('초안 저장됨')).toBeInTheDocument()
    expect(screen.getAllByText('첫째').length).toBeGreaterThan(0)
    expect(screen.getAllByText('둘째').length).toBeGreaterThan(0)
  })

  it('세션 없이 시험 대화를 보내면 세션을 만든 뒤 그 사본으로 턴을 돈다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, testTurns: [RAN], try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    await userEvent.click(await within(await screen.findByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })).findByRole('tab', { name: '시험 대화' }))
    await userEvent.type(await screen.findByLabelText('시험 메시지'), '안녕')
    await userEvent.click(screen.getByRole('button', { name: '보내기' }))
    expect(await screen.findByText('안녕하세요')).toBeInTheDocument()
    expect(posts(fake)).toHaveLength(1)
    const iPost = fake.calls.findIndex((c) => c.method === 'POST' && c.path.endsWith('/api/try/sessions/'))
    const iTest = fake.calls.findIndex((c) => c.method === 'POST' && c.path.endsWith('/api/try/flows/f1/test/'))
    expect(iPost).toBeGreaterThanOrEqual(0)
    expect(iTest).toBeGreaterThan(iPost)
  })

  it('세션이 생긴 뒤 다시 들어오면(새로고침) 같은 사본을 연다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    const first = renderAt('/try?template=home')
    await rename('답변', '새 답변')
    await waitFor(() => expect(posts(fake)).toHaveLength(1))
    await screen.findByText('초안 저장됨')
    first.unmount()
    renderAt('/try?template=home')
    await waitFor(() => expect(fake.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/api/try/flows/f1/'))).toHaveLength(1))
    expect(posts(fake)).toHaveLength(1)
  })
})

describe('방문 즉시 편집기 — 세션을 만드는 동안·직후 이어 친 입력은 유실되지 않는다(#196, 운영 관찰)', () => {
  it('이름 칸: 첫 글자로 생성이 시작된 뒤 이어 친 글자가 입력칸·단계 제목·저장값에 모두 남는다', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null, startGate: () => gate } })
    renderAt('/try?template=home')
    fireEvent.click((await screen.findAllByText('답변')).map((el) => el.closest('[data-node-id]')).find(Boolean)!)
    const name = await within(await screen.findByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })).findByLabelText('이름')
    await userEvent.clear(name)
    await userEvent.type(name, '가')
    fireEvent.blur(name) // 첫 쓰기 — 세션 생성 시작(응답은 붙잡힌 상태)
    await waitFor(() => expect(posts(fake)).toHaveLength(1))
    await userEvent.type(name, '나다') // 생성 중 계속 타이핑
    release()
    await waitFor(() => expect(screen.getByText('저장 중')).toBeInTheDocument())
    await userEvent.type(name, '라') // 생성 직후에도
    fireEvent.blur(name)
    await waitFor(() => expect(screen.getByText('초안 저장됨')).toBeInTheDocument())
    expect(name).toHaveValue('가나다라')
    expect(screen.getAllByText('가나다라').length).toBeGreaterThan(1) // 입력칸 밖 — 노드 카드·패널 제목
    const patches = fake.patches(); const last = patches[patches.length - 1] ?? []
    const sent = (posts(fake)[0].body.graph as FlowGraph).nodes.find((n) => n.id === 'ai1')!.name
    expect(sent === '가나다라' || JSON.stringify(last).includes('가나다라')).toBe(true)
  })
})

describe('방문 즉시 편집기 — 첫 저장 거절(#196)', () => {
  it('첫 쓰기가 429 면 사유를 보이고 고친 화면은 되돌아가지 않는다 — 다음 쓰기는 지금까지의 그래프로 다시 만든다', async () => {
    let status = 429
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null, get startStatus() { return status } } })
    renderAt('/try?template=home')
    await rename('답변', '새 답변')
    const alert = await screen.findByText(/저장하지 못했습니다: 오늘 이 네트워크에서/)
    expect(alert.textContent).not.toContain('서버의 초안으로 다시 맞췄습니다')
    expect(screen.getAllByText('새 답변').length).toBeGreaterThan(0) // 화면은 되돌아가지 않았다
    expect(fake.patches()).toHaveLength(0)

    status = 201
    await rename('시작', '둘째')
    await waitFor(() => expect(posts(fake)).toHaveLength(2))
    const sent = posts(fake)[1].body.graph as FlowGraph
    expect(sent.nodes.map((n) => n.name)).toEqual(['둘째', '새 답변']) // 첫째 편집도 같이 — 연산 재생이 아니다
    expect(fake.patches()).toHaveLength(0)
    expect(await screen.findByText('초안 저장됨')).toBeInTheDocument()
    expect(screen.queryByText(/저장하지 못했습니다/)).toBeNull()
  })

  it('시험 대화가 429 로 거절되면 사유와 보낸 말이 남고 입력창에 글이 돌아온다', async () => {
    fakeFlowsApi({ graph: GRAPH, testTurns: [RAN], try: { templates: TEMPLATES, session: null, startStatus: 429 } })
    renderAt('/try?template=home')
    await userEvent.click(await within(await screen.findByRole('complementary', { name: /^(단계 설정|시험 대화|판단 기록)$/ })).findByRole('tab', { name: '시험 대화' }))
    await userEvent.type(await screen.findByLabelText('시험 메시지'), '안녕하세요 질문')
    await userEvent.click(screen.getByRole('button', { name: '보내기' }))
    expect(await screen.findByText(/저장하지 못했습니다: 오늘 이 네트워크에서/)).toBeInTheDocument()
    expect(screen.getAllByText('안녕하세요 질문').length).toBeGreaterThan(0) // 보낸 말풍선
    await waitFor(() => expect(screen.getByLabelText('시험 메시지')).toHaveValue('안녕하세요 질문'))
  })
})

describe('방문 즉시 편집기 — 「이 흐름으로 가입」(세션 없이, #198)', () => {
  it('일반 화면: 세션이 없으면 가입 링크는 중간 페이지로 가고(nofollow), 보기만 해서는 세션을 만들지 않는다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    const link = await screen.findByRole('link', { name: '이 흐름으로 가입' })
    expect(link.getAttribute('href')).toBe('/try/signup?template=home')
    expect(link).not.toHaveAttribute('target')
    expect(link.getAttribute('rel')).toBe('nofollow')
    expect(posts(fake)).toHaveLength(0)
  })

  it('사이트에 붙이기: 세션이 없어도 가입 링크가 새 탭 중간 페이지로 열린다(noopener nofollow)', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?embed=1&template=home')
    const link = await screen.findByRole('link', { name: '이 흐름으로 가입' })
    expect(link.getAttribute('href')).toBe('/try/signup?template=home')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toBe('noopener nofollow')
    expect(screen.queryByText(/고치면 가입/)).toBeNull()
    expect(posts(fake)).toHaveLength(0)
  })

  it('사이트에 붙이기: 첫 저장으로 세션이 생기면 가입 링크가 옮기기 로그인으로 바로 열린다(nofollow)', async () => {
    fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?embed=1&template=home')
    await rename('답변', '새 답변')
    await waitFor(async () => expect((await screen.findByRole('link', { name: '이 흐름으로 가입' })).getAttribute('href')).toContain('then=try_claim'))
    const link = screen.getByRole('link', { name: '이 흐름으로 가입' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toBe('noopener nofollow')
  })
})

describe('방문 즉시 편집기 — 「이 흐름으로 가입」은 눌린 자리에서 세션을 만든다(#544)', () => {
  it('열기만 한 템플릿도: 누르면 세션을 만든 뒤 옮기기 로그인으로 간다(중간 페이지를 거치지 않는다)', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const fake = fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    const link = await screen.findByRole('link', { name: '이 흐름으로 가입' })
    expect(posts(fake)).toHaveLength(0)
    await userEvent.click(link)
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
    expect(posts(fake)).toHaveLength(1)
    expect(String(assign.mock.calls[0][0])).toContain('then=try_claim')
    expect(screen.getByTestId('where')).toHaveTextContent('/try?template=home') // 편집기 화면을 떠나지 않고 로그인으로 직접 이동
  })

  it('세션을 만들지 못하면(IP 한도) 이동하지 않고 이유를 알린다', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null, startStatus: 429 } })
    renderAt('/try?template=home')
    await userEvent.click(await screen.findByRole('link', { name: '이 흐름으로 가입' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('체험을 모두 만들었어요')
    expect(assign).not.toHaveBeenCalled()
  })

  it('체험 편집기 머리에 「24시간 뒤 사라짐」 값이 있다', async () => {
    fakeFlowsApi({ graph: GRAPH, try: { templates: TEMPLATES, session: null } })
    renderAt('/try?template=home')
    expect(await screen.findByText('24시간 뒤 사라짐')).toBeInTheDocument()
  })
})
