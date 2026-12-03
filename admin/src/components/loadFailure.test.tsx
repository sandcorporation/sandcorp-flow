/**
 * 조회 실패(#412): 화면마다 API 가 실패하면 낭독되는 오류(role="alert")와 「다시 시도」가 보이고,
 * 로딩 표시가 풀리며, 「다시 시도」로 성공하면 내용이 보인다. 실패를 「없음」으로 보이지 않는다.
 * fetch 경계만 대역이다 — api.ts·생성 클라이언트·mutator 는 실제 코드가 돈다.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactElement } from 'react'
import ConfigTab from './ConfigTab'
import TenantUsageTab from './TenantUsageTab'
import OperatorUsageTab from './OperatorUsageTab'
import HitlTab from './HitlTab'
import SessionDetail from './SessionDetail'
import KnowledgeGraphTab from './KnowledgeGraphTab'
import DocumentsTab from './DocumentsTab'
import VisitorsTab from './VisitorsTab'
import OperatorTenants from '../pages/OperatorTenants'
import { TestChat, useTestSession } from './TestPanel'

// 캔버스 그래프는 jsdom 에서 그릴 수 없다 — 노드 목록·상세(우리 코드)만 본다.
vi.mock('react-force-graph-2d', () => ({ default: () => null }))

const CONFIG = {
  slug: 'acme', model_id: 'm', system_prompt: 's', agent_display_name: 'a', webhook_url: '', webhook_type: '', welcome_message: '',
  brand_name: '', hitl_enabled: true, require_identity_verification: false,
  llm_provider_type: '', llm_base_url: '', llm_api_key: '', extraction_model: '',
  embed_provider_type: '', embed_base_url: '', embed_api_key: '', embed_model: '', embed_dim: 1024,
  ocr_provider_type: '', ocr_base_url: '', ocr_api_key: '', ocr_model: '', platform_default_providers_enabled: true,
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 경로 조각 → 응답. `failing` 에 든 조각과 맞는 요청은 500 으로 거절한다(지우면 성공). */
const failing = new Set<string>()
function serve(routes: Record<string, unknown>) {
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length)
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if ([...failing].some((f) => url.includes(f))) return json({ detail: 'boom' }, 500)
    const key = keys.find((k) => url.includes(k))
    return json(key ? routes[key] : {})
  }))
}

class SilentEventSource {
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  failing.clear()
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal('EventSource', SilentEventSource)
})
afterEach(() => vi.unstubAllGlobals())

const at = (path: string, route: string, el: ReactElement) =>
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={el} /></Routes></MemoryRouter>)

/** 실패 문구와 「다시 시도」를 보고, 실패를 풀고 누른다. */
async function retryAfterFailure(fragment: string) {
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('불러오지 못했습니다')
  failing.delete(fragment)
  await userEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
}

describe('조회 실패 — 오류와 다시 시도', () => {
  it('설정: 「로딩 중」에 굳지 않는다', async () => {
    serve({ '/api/tenant/config/': CONFIG, '/api/tenant/flows/': [] })
    failing.add('/api/tenant/config/')
    at('/tenant/config', '/tenant/config', <ConfigTab />)
    await retryAfterFailure('/api/tenant/config/')
    expect(await screen.findByRole('button', { name: '저장' })).toBeInTheDocument()
    expect(screen.queryByText('로딩 중...')).not.toBeInTheDocument()
  })

  it.each([
    ['조직 사용량', <TenantUsageTab />, '/api/tenant/usage/'],
    ['운영자 사용량', <OperatorUsageTab />, '/api/operator/usage/'],
  ])('%s: 실패하면 「불러오는 중」이 풀리고, 기간을 바꾸면 옛 숫자를 보이지 않는다', async (_n, el, path) => {
    const usage = { total_tokens: 4242, cost_usd: '0', unpriced_models: [], unpriced_requests: 0, by_call_type: [], by_tenant: [], daily: [] }
    serve({ [path]: usage })
    render(el)
    expect(await screen.findByTestId('usage-total')).toHaveTextContent('4,242')
    failing.add(path)
    await userEvent.click(screen.getByRole('button', { name: '7일' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByTestId('usage-total')).not.toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
    await retryAfterFailure(path)
    expect(await screen.findByTestId('usage-total')).toHaveTextContent('4,242')
  })

  it('상담 콘솔: 목록 실패는 「로딩 중」이 아니라 오류, 다시 시도로 목록', async () => {
    serve({
      '/api/tenant/escalations/': [{ id: 'e1', session_id: 's-esc', trigger_type: 'ai', reason: '도움 요청', status: 'pending', created_at: '2026-06-22T00:00:00Z' }],
      '/api/tenant/escalations/e1/messages': [{ role: 'user', content: '환불해 주세요' }],
      '/api/tenant/sessions/': [], '/api/tenant/flows/': [],
    })
    failing.add('/api/tenant/sessions/')
    at('/tenant/hitl', '/tenant/hitl', <HitlTab />)
    await retryAfterFailure('/api/tenant/sessions/')
    expect(await screen.findByText('환불해 주세요')).toBeInTheDocument()
  })

  it('상담 카드: 앞 대화 실패를 「대화 내역 없음」으로 보이지 않는다', async () => {
    serve({
      '/api/tenant/escalations/': [{ id: 'e1', session_id: 's-esc', trigger_type: 'ai', reason: '', status: 'pending', created_at: '2026-06-22T00:00:00Z' }],
      '/api/tenant/escalations/e1/messages': [{ role: 'user', content: '환불해 주세요' }],
      '/api/tenant/sessions/': [], '/api/tenant/flows/': [],
    })
    failing.add('/messages')
    at('/tenant/hitl', '/tenant/hitl', <HitlTab />)
    await screen.findByRole('alert')
    expect(screen.queryByText('대화 내역 없음')).not.toBeInTheDocument()
    await retryAfterFailure('/messages')
    expect(await screen.findByText('환불해 주세요')).toBeInTheDocument()
  })

  it('상담 콘솔 「내역 보기」: 「불러오는 중」에 굳지 않는다', async () => {
    serve({
      '/api/tenant/escalations/': [],
      '/api/tenant/sessions/': [{ session_id: 's-1', visitor_id: 'visA', is_hitl: false, escalation_status: '', active: false, created_at: '2026-06-22T00:00:00Z', last_activity: '2026-06-22T00:00:00Z' }],
      '/api/tenant/sessions/s-1/messages/': [{ role: 'user', content: '배송 언제' }],
      '/api/tenant/flows/': [],
    })
    failing.add('/s-1/messages/')
    at('/tenant/hitl', '/tenant/hitl', <HitlTab />)
    await userEvent.click(await screen.findByRole('button', { name: /^내역 보기/ }))
    await retryAfterFailure('/s-1/messages/')
    expect(await screen.findByText('배송 언제')).toBeInTheDocument()
  })

  it('세션 상세: 대화 실패를 「대화 내역 없음」으로, 실행 기록 실패를 「불러오는 중」으로 보이지 않는다', async () => {
    serve({ '/messages/': [{ id: 'm1', role: 'user', content: '배송 언제' }], '/retrievals': { turns: [] }, '/checkpoint': { step: 3 } })
    failing.add('/messages/')
    render(<SessionDetail sessionId="s-12345678" onBack={() => {}} />)
    await screen.findByRole('alert')
    expect(screen.queryByText('대화 내역 없음')).not.toBeInTheDocument()
    await retryAfterFailure('/messages/')
    expect(await screen.findByText('배송 언제')).toBeInTheDocument()

    failing.add('/checkpoint')
    await userEvent.click(screen.getByRole('button', { name: '실행 기록' }))
    await retryAfterFailure('/checkpoint')
    expect(await screen.findByText(/"step": 3/)).toBeInTheDocument()
  })

  it('지식그래프: 검색 실패에 버튼이 「검색 중…」으로 굳지 않고, 이웃 펼치기 실패도 알린다', async () => {
    serve({
      '/graph/search': { nodes: [{ name: '환불', entity_type: 'policy', description: '' }], edges: [] },
      '/graph/neighbors': { nodes: [{ name: '배송', entity_type: 'policy', description: '' }], edges: [{ source: '환불', target: '배송', description: '' }] },
    })
    failing.add('/graph/search')
    at('/tenant/graph', '/tenant/graph', <KnowledgeGraphTab />)
    await userEvent.type(screen.getByRole('textbox', { name: '낱말 검색' }), '환불')
    await userEvent.click(screen.getByRole('button', { name: '검색' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('검색하지 못했습니다')
    expect(screen.getByRole('button', { name: '검색' })).toBeEnabled()
    expect(screen.queryByTestId('kg-no-results')).not.toBeInTheDocument()
    failing.delete('/graph/search')
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByTestId('kg-node')).toHaveTextContent('환불')

    failing.add('/graph/neighbors')
    await userEvent.click(screen.getByTestId('kg-node'))
    expect(await screen.findByRole('alert')).toHaveTextContent('이웃을 불러오지 못했습니다')
    failing.delete('/graph/neighbors')
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('배송')).toBeInTheDocument()
  })

  it('문서: 첫 목록 실패를 「문서가 없습니다」로, 청크 실패를 「청크 로딩 중」으로 보이지 않는다', async () => {
    serve({ '/documents/graph/status': { freshness: 'fresh' }, '/api/tenant/documents/d1/chunks': [{ chunk_index: 0, content: '첫 청크' }], '/api/tenant/documents/': [{ id: 'd1', name: '안내.txt', status: 'ready', error_message: '' }] })
    failing.add('/api/tenant/documents/')
    render(<DocumentsTab />)
    await screen.findByRole('alert')
    expect(screen.queryByText('문서가 없습니다')).not.toBeInTheDocument()
    await retryAfterFailure('/api/tenant/documents/')
    expect(await screen.findByText('안내.txt')).toBeInTheDocument()

    failing.add('/chunks')
    await userEvent.click(screen.getByTestId('chunks-toggle-d1'))
    await retryAfterFailure('/chunks')
    expect(await screen.findByText('첫 청크')).toBeInTheDocument()
  })

  it('방문자: 목록 실패를 「없음」으로 보이지 않는다', async () => {
    serve({
      '/api/tenant/visitors/v1/sessions/': [{ session_id: 'sess-0001-xyz', is_hitl: false, created_at: '2026-06-22T00:00:00Z', flow_name: '봄' }],
      '/api/tenant/visitors/v1/memory/': [{ id: 'm1', key: '이름', value: '홍길동' }],
      '/api/tenant/visitors/': [{ visitor_id: 'v1' }],
      '/api/tenant/flows/': [],
    })
    failing.add('/api/tenant/visitors/')
    at('/tenant/visitors', '/tenant/visitors/:visitorId?', <VisitorsTab />)
    await screen.findByRole('alert')
    expect(screen.queryByText('방문자 없음')).not.toBeInTheDocument()
    await retryAfterFailure('/api/tenant/visitors/')
    await screen.findByRole('button', { name: '손님 v1' })
  })

  it('방문자 상세: 대화·기억 실패를 「대화 없음」·「기억 없음」으로 보이지 않는다', async () => {
    serve({
      '/api/tenant/visitors/v1/sessions/': [{ session_id: 'sess-0001-xyz', is_hitl: false, created_at: '2026-06-22T00:00:00Z', flow_name: '봄' }],
      '/api/tenant/visitors/v1/memory/': [{ id: 'm1', key: '이름', value: '홍길동' }],
      '/api/tenant/visitors/': [{ visitor_id: 'v1' }],
      '/api/tenant/flows/': [],
    })
    failing.add('/v1/sessions/').add('/v1/memory/')
    at('/tenant/visitors/v1', '/tenant/visitors/:visitorId?', <VisitorsTab />)
    expect(await screen.findAllByRole('alert')).toHaveLength(2)
    expect(screen.queryByText('대화 없음')).not.toBeInTheDocument()
    expect(screen.queryByText('기억 없음')).not.toBeInTheDocument()
    failing.clear()
    for (const b of screen.getAllByRole('button', { name: '다시 시도' })) await userEvent.click(b)
    expect(await screen.findByText('홍길동')).toBeInTheDocument()
    expect(screen.getByText('봄')).toBeInTheDocument() // 대화 줄은 세션 id 가 아니라 시작 시각과 흐름 이름이다(#605)
  })

  it('운영자 조직 목록: 실패를 빈 표로 보이지 않는다', async () => {
    serve({ '/api/operator/tenants/': [{ id: 't1', name: 'Acme', slug: 'acme', is_active: true, active_admin_count: 1, created_at: '2026-06-22T00:00:00Z' }] })
    failing.add('/api/operator/tenants/')
    render(<MemoryRouter><OperatorTenants /></MemoryRouter>)
    await screen.findByRole('alert')
    expect(screen.queryByText('조직이 없습니다')).not.toBeInTheDocument()
    await retryAfterFailure('/api/operator/tenants/')
    expect(await screen.findByText('Acme')).toBeInTheDocument()
  })

  it('시험 대화 복원: 실패하면 말하고 기억을 지우지 않으며, 다시 시도로 되살린다', async () => {
    localStorage.setItem('flow-test-session:f1', 'sess-1')
    serve({ '/decision-traces': { turns: [{ turn: 1, entries: [{ node_id: 'n1', handle: 'out', record: { input: '안녕하세요 복원' }, input_tokens: 0, output_tokens: 0, duration_ms: 1 }] }] } })
    failing.add('/decision-traces')
    function Harness() {
      const s = useTestSession('f1', async () => {})
      return <TestChat {...s} readOnly={false} />
    }
    render(<Harness />)
    expect(await screen.findByRole('alert')).toHaveTextContent('지난 시험 대화를 불러오지 못했습니다')
    expect(localStorage.getItem('flow-test-session:f1')).toBe('sess-1')
    failing.delete('/decision-traces')
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByRole('button', { name: '새 대화' })).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
