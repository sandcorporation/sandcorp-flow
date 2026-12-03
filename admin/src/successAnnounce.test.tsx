/**
 * 추가·삭제 성공은 목록만 바뀌어 낭독 영역(aria-live)으로 알린다(#682). 실패하면 성공 문구 없이 alert 만 나온다.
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
import { setRole } from './roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 읽기는 `reads`(경로 끝 → 본문), 쓰기는 `fail` 이면 500, 아니면 성공. 지우기 뒤 다시 읽어도 같은 목록이어도 된다. */
function serve(reads: Record<string, unknown>, { fail = false, created }: { fail?: boolean; created?: unknown } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split('?')[0]
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      if (fail) return json({}, 500)
      return created && method === 'POST' ? json(created, 201) : new Response(null, { status: 204 })
    }
    const key = Object.keys(reads).sort((a, b) => b.length - a.length).find((k) => path.endsWith(k))
    return json(key ? reads[key] : [])
  }))
}

/** 낭독 영역에 `text` 를 담은 곳의 수 — 성공은 한 번, 실패는 0. */
const spoken = (text: string) => [...document.querySelectorAll('[aria-live="polite"], [role="status"]')].filter((e) => e.textContent?.includes(text)).length
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
const confirmIn = async (name: string) => userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }))

type Case = { name: string; said: string; reads: Record<string, unknown>; created?: unknown; show: () => void; act: () => Promise<void> }

const at = (path: string, route: string, element: React.ReactElement) => () => {
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={element} /></Routes></MemoryRouter>)
}

const cases: Case[] = [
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

beforeEach(() => { localStorage.clear(); sessionStorage.clear() })
afterEach(() => vi.unstubAllGlobals())

describe.each(cases)('$name 낭독(#682)', ({ said, reads, created, show, act }) => {
  it('성공하면 낭독 영역에 결과가 한 번 나온다', async () => {
    serve(reads, { created })
    show()
    await act()
    await waitFor(() => expect(spoken(said)).toBe(1))
  })

  it('실패하면 성공 문구 없이 alert 만 나온다', async () => {
    serve(reads, { fail: true })
    show()
    await act()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(spoken(said)).toBe(0)
  })
})
