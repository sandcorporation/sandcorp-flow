/**
 * 성공해도 화면만 바뀌는 동작은 결과를 낭독 영역(aria-live)으로 알린다(#682, #684). 실패하면 성공 문구 없이 alert 만 나온다.
 * fetch 경계만 대역이다 — 화면·api.ts·생성 클라이언트는 실제 코드가 돈다.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import SecretsSection from './components/SecretsSection'
import DocumentsTab from './components/DocumentsTab'
import VisitorsTab from './components/VisitorsTab'
import AgentsTab from './components/AgentsTab'
import FlowsTab from './components/FlowsTab'
import OperatorTenants from './pages/OperatorTenants'
import HitlTab from './components/HitlTab'
import ConfigTab from './components/ConfigTab'
import EmbedOriginsField from './components/EmbedOriginsField'
import KnowledgeGraphTab from './components/KnowledgeGraphTab'
import AuditSection from './components/AuditSection'
import { setRole } from './roleStore'

// jsdom 에는 canvas 가 없다 — 그래프 그림만 비운다.
vi.mock('react-force-graph-2d', () => ({ default: () => null }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 읽기는 `reads`(경로 끝 → 본문), 쓰기는 `fail` 이면 500, 아니면 성공(`created` 는 POST·PUT·PATCH 의 응답). 지우기 뒤 다시 읽어도 같은 목록이어도 된다.
 *  읽기가 곧 동작인 것(검색·더 보기)은 `failRead` 에 걸리는 주소가 실패한다. */
function serve(reads: Record<string, unknown>, { fail = false, created, failRead }: { fail?: boolean; created?: unknown; failRead?: string } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split('?')[0]
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      if (fail) return json({}, 500)
      return created && method !== 'DELETE' ? json(created, method === 'POST' ? 201 : 200) : new Response(null, { status: 204 })
    }
    if (fail && failRead && String(input).includes(failRead)) return json({}, 500)
    const key = Object.keys(reads).sort((a, b) => b.length - a.length).find((k) => path.endsWith(k))
    return json(key ? reads[key] : [])
  }))
}

/** 낭독 영역에 `text` 를 담은 곳의 수 — 성공은 한 번, 실패는 0. */
const spoken = (text: string) => [...document.querySelectorAll('[aria-live="polite"], [role="status"]')].filter((e) => e.textContent?.includes(text)).length
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
const confirmIn = async (name: string) => userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }))

type Case = { name: string; said: string; reads: Record<string, unknown>; created?: unknown; failRead?: string; show: () => void; act: () => Promise<void> }

const at = (path: string, route: string, element: React.ReactElement) => () => {
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={element} /></Routes></MemoryRouter>)
}

// 상담 카드 한 장(#684). 손님 이름은 첫 방문 시각이 없으면 상담이 생긴 때다.
const escalation = (over: object = {}) => ({ id: 'e1', session_id: 's1', visitor_id: '김손님', trigger_type: 'ai', reason: '도움 요청', status: 'claimed', claimed_by_me: true, created_at: '2026-06-22T00:00:00Z', ...over })
const session = { session_id: 's1', visitor_id: '김손님', active: true, created_at: '2026-06-22T00:00:00Z', last_activity: '2026-06-22T00:00:00Z' }
const hitlReads = (esc: object[]) => ({ '/escalations/': esc, '/sessions/': [session], '/messages': [] })
const showHitl = () => { setRole('admin'); at('/tenant/hitl', '/tenant/hitl', <HitlTab />)() }
const org = { id: 't1', name: 'Acme', slug: 'acme', is_active: true, active_admin_count: 1, created_at: '2026-10-01T09:00:00Z' }
const showOrgs = () => { render(<MemoryRouter><OperatorTenants /></MemoryRouter>) }
const config = { model_id: '', system_prompt: '', agent_display_name: '상담원', webhook_url: '', webhook_type: '', welcome_message: '', llm_provider_type: '', embed_provider_type: '', ocr_provider_type: '' }
const showConfig = (section: string) => () => { setRole('admin'); at(`/tenant/config?section=${section}`, '/tenant/config', <ConfigTab />)() }
const typeEnter = async (label: string, text: string) => userEvent.type(await screen.findByLabelText(label), `${text}{Enter}`)

const cases: Case[] = [
  {
    name: '상담 끝내기', said: '대화를 끝냈습니다.', reads: hitlReads([escalation()]), show: showHitl,
    act: async () => { await click('대화 끝내기'); await confirmIn('대화 끝내기') },
  },
  {
    name: '상담 AI에게 넘기기', said: '대화를 AI에게 넘겼습니다.', reads: hitlReads([escalation()]), show: showHitl,
    act: () => click('AI에게 넘기기'),
  },
  {
    name: '상담 수락', said: '상담을 맡았습니다.', reads: hitlReads([escalation({ status: 'pending', claimed_by_me: false })]), show: showHitl,
    act: () => click('수락하기'),
  },
  {
    name: '상담 시작', said: '상담을 시작했습니다.', reads: hitlReads([]), created: { escalation_id: 'e9' }, show: showHitl,
    act: () => click(/^상담 시작/),
  },
  {
    name: '조직 정지', said: '「Acme」(/acme) 조직을 정지했습니다.', reads: { '/tenants': [org], '/tenants/': [org] }, created: org, show: showOrgs,
    act: async () => { await click('Acme 정지'); await confirmIn('정지') },
  },
  {
    name: '조직 관리자 초대 링크', said: '「Acme」(/acme) 조직의 관리자 초대 링크를 만들었습니다. 한 번만 보입니다.', reads: { '/tenants': [org], '/tenants/': [org] }, created: { url: 'https://example.test/i' }, show: showOrgs,
    act: () => click('Acme 관리자 초대 링크 만들기'),
  },
  {
    name: '문서 이름 저장', said: 'b.txt 문서 이름을 저장했습니다.',
    reads: { '/documents/': [{ id: 'd1', name: 'a.txt', status: 'ready', error_message: '' }], '/status': { freshness: 'fresh' } }, created: { id: 'd1', name: 'b.txt', status: 'ready', error_message: '' },
    show: () => { render(<DocumentsTab />) },
    act: async () => { await click('a.txt 이름 수정'); const input = screen.getByLabelText('문서 이름 수정'); await userEvent.clear(input); await userEvent.type(input, 'b.txt{Enter}') },
  },
  {
    name: '방문자 기억 저장', said: 'plan 기억을 저장했습니다.',
    reads: { '/memory/': [{ id: 'm1', key: 'plan', value: '1' }] }, created: { id: 'm1', key: 'plan', value: '2' },
    show: at('/tenant/visitors/v1', '/tenant/visitors/:visitorId', <VisitorsTab />),
    act: async () => { await click('수정'); await click('저장') },
  },
  {
    name: '허용 사이트 저장', said: '허용 사이트를 저장했습니다.', reads: {},
    show: () => { render(<EmbedOriginsField origins={[]} canManage emptyHint="없음" onSave={async (o) => { const r = await fetch('/origins', { method: 'PUT' }); if (!r.ok) throw new Error('x'); return o }} />) },
    act: () => click('허용 사이트 저장'),
  },
  {
    name: '서버 연동 키 재발급', said: '새 서버 연동 키를 발급했습니다. 한 번만 보입니다.', reads: { '/config': config, '/flows/': [] }, created: { new_tenant_key: 'k-new' },
    show: showConfig('security'),
    act: async () => { await click('서버 연동 키 재발급'); await click(/정말 재발급/) },
  },
  {
    name: 'OpenAI 한 번에 설정', said: 'OpenAI 설정을 저장했습니다.', reads: { '/config': config, '/flows/': [] },
    created: { ...config, llm_provider_type: 'openai', embed_provider_type: 'openai', ocr_provider_type: 'openai' },
    show: showConfig('ai'),
    act: async () => { await userEvent.type(await screen.findByLabelText('OpenAI API 키'), 'sk-1'); await click('시작하기') },
  },
  ...(['대화 모델', '문서 색인 모델', '이미지 글자 읽기 모델'] as const).map((kind): Case => ({
    name: `${kind} 불러오기`, said: `${kind} 2개를 불러왔습니다.`, reads: { '/config': config, '/flows/': [] }, created: { models: ['m-a', 'm-b'] },
    show: showConfig('ai'),
    act: async () => { await click(/고급 설정/); await click(`${kind} 불러오기`) },
  })),
  {
    name: '지식 낱말 검색', said: '낱말 1개를 찾았습니다.', failRead: 'search',
    reads: { '/search': { nodes: [{ name: '배송', entity_type: 'concept', description: '' }], edges: [] } },
    show: at('/tenant/graph', '/tenant/graph', <KnowledgeGraphTab />),
    act: () => typeEnter('낱말 검색', '배송'),
  },
  {
    name: '손님 검색', said: '손님 1명을 찾았습니다.', failRead: 'search=',
    reads: { '/visitors/': [{ visitor_id: 'v1', first_seen_at: null, first_message: null }] },
    show: at('/tenant/visitors', '/tenant/visitors', <VisitorsTab />),
    act: async () => { await screen.findByTitle('v1'); await typeEnter('손님 ID 검색', 'v') },
  },
  {
    name: '연결 기록 더 보기', said: '연결 기록 1건을 더 불러왔습니다.', failRead: 'cursor=',
    reads: { '/audit-events/': { items: [{ id: 'a1', created_at: '2026-10-01T09:00:00Z', tool: 't', result_code: 'ok', client_id: null, user_sub: 'abcdefgh' }], next_cursor: 'c2' } },
    show: () => { render(<AuditSection />) },
    act: () => click('더 보기'),
  },
  {
    name: '허용 도메인 추가', said: 'api.example.com 을(를) 허용했습니다.', reads: {},
    created: { id: 'd1', pattern: 'api.example.com', created_at: '' },
    show: () => { render(<SecretsSection isAdmin />) },
    act: async () => { await userEvent.type(await screen.findByLabelText('허용 도메인 패턴'), 'api.example.com'); await click('도메인 추가') },
  },
  {
    name: '허용 도메인 삭제', said: 'a.example.com 허용을 지웠습니다.',
    reads: { '/allowed-domains': [{ id: 'd9', pattern: 'a.example.com', created_at: '' }], '/allowed-domains/': [{ id: 'd9', pattern: 'a.example.com', created_at: '' }] },
    show: () => { render(<SecretsSection isAdmin />) },
    act: () => click('a.example.com 삭제'),
  },
  {
    name: '비밀 삭제', said: 'CRM_TOKEN 비밀을 지웠습니다.',
    reads: { '/secrets': [{ name: 'CRM_TOKEN', created_at: '', updated_at: '' }], '/secrets/': [{ name: 'CRM_TOKEN', created_at: '', updated_at: '' }] },
    show: () => { render(<SecretsSection isAdmin />) },
    act: async () => { await click('CRM_TOKEN 삭제'); await click('삭제 확인') },
  },
  {
    name: '문서 삭제', said: 'a.txt 문서를 삭제했습니다.',
    reads: { '/documents/': [{ id: 'd1', name: 'a.txt', status: 'ready', error_message: '' }], '/status': { freshness: 'fresh' } },
    show: () => { render(<DocumentsTab />) },
    act: async () => { await click('a.txt 삭제'); await confirmIn('삭제') },
  },
  {
    name: '방문자 기억 삭제', said: 'plan 기억을 삭제했습니다.',
    reads: { '/memory/': [{ id: 'm1', key: 'plan', value: '1' }] },
    show: at('/tenant/visitors/v1', '/tenant/visitors/:visitorId', <VisitorsTab />),
    act: () => click('삭제'),
  },
  {
    name: '초대 취소', said: '팀원 초대를 취소했습니다.',
    reads: { '/invites': [{ id: 'i1', role: 'member', expires_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' }], '/invites/': [{ id: 'i1', role: 'member', expires_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' }] },
    show: () => { setRole('admin'); render(<AgentsTab />) },
    act: () => click(/초대 취소$/),
  },
  {
    name: '팀원 내보내기', said: 'bob@example.com 내보냈습니다.',
    reads: { '/members': [{ id: 'a2', user_id: 'u2', name: null, email: 'bob@example.com', sub_tail: 'BBBBBB', is_active: true, role: 'member' }], '/members/': [{ id: 'a2', user_id: 'u2', name: null, email: 'bob@example.com', sub_tail: 'BBBBBB', is_active: true, role: 'member' }], '/me': { id: 'a1', user_id: 'u1' } },
    show: () => { setRole('admin'); render(<AgentsTab />) },
    act: async () => { await click('bob@example.com 내보내기'); await confirmIn('내보내기') },
  },
  {
    name: '흐름 보관', said: '봄 이벤트 흐름을 보관했습니다.',
    reads: { '/flows/': [{ id: 'f1', name: '봄 이벤트', is_public: false, deployed_version: null, updated_at: '2026-10-01T09:00:00Z', has_pending_request: false }], '/me': { user_id: 'u1' } },
    show: () => { setRole('admin'); at('/tenant/flows', '/tenant/flows', <FlowsTab />)() },
    act: async () => { await click('봄 이벤트 보관'); await click('보관 확인') },
  },
  {
    name: '조직 삭제', said: '「Acme」(/acme) 조직을 삭제했습니다.',
    reads: { '/tenants': [{ id: 't1', name: 'Acme', slug: 'acme', is_active: true, active_admin_count: 1, created_at: '2026-10-01T09:00:00Z' }], '/tenants/': [{ id: 't1', name: 'Acme', slug: 'acme', is_active: false, active_admin_count: 1, created_at: '2026-10-01T09:00:00Z' }] },
    show: () => { render(<MemoryRouter><OperatorTenants /></MemoryRouter>) },
    act: async () => { await click(/Acme.*삭제/); await confirmIn('삭제') },
  },
]

// jsdom 에 없는 실시간 연결 — 상담 화면이 열기만 하면 된다.
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('EventSource', class { addEventListener() {} close() {} }) })
afterEach(() => vi.unstubAllGlobals())

describe.each(cases)('$name 낭독', ({ said, reads, created, failRead, show, act }) => {
  it('성공하면 낭독 영역에 결과가 한 번 나온다', async () => {
    serve(reads, { created })
    show()
    await act()
    await waitFor(() => expect(spoken(said)).toBe(1))
  })

  it('실패하면 성공 문구 없이 alert 만 나온다', async () => {
    serve(reads, { fail: true, failRead })
    show()
    await act()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(spoken(said)).toBe(0)
  })
})
