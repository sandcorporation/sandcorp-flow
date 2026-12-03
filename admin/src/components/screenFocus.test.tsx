/**
 * 10바퀴(#606): 새 화면에 닿으면 초점은 제목(h1)·오류는 alert 로, 탭 제목에 화면 이름, 한 폼의 오류는 다른 폼을 저장하면 사라진다.
 * fetch·인증 경계만 대역이고 화면·api.ts·생성 클라이언트는 실제 코드다.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as api from '../api'
import FlowsTab from './FlowsTab'
import FlowEditorPage from './FlowEditorPage'
import TenantLogin from '../pages/TenantLogin'
import OperatorLogin from '../pages/OperatorLogin'
import OperatorTenants from '../pages/OperatorTenants'
import ConfigTab from './ConfigTab'
import SecretsSection from './SecretsSection'
import { fakeFlowsApi } from '../flowsFakeApi'
import { deferred } from '../deferred'
import { setRole } from '../roleStore'
import type { FlowGraph } from '../lib/flowGraph'

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), currentAgentRole: vi.fn(), memberTenants: vi.fn(), memberLoginUrl: vi.fn(), selectTenant: vi.fn() }))

const GRAPH: FlowGraph = { nodes: [{ id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 0 }, config: {} }], edges: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  vi.mocked(api.currentAgentRole).mockReturnValue('admin')
  vi.mocked(api.memberLoginUrl).mockReturnValue('/api/auth/authorize/member')
  localStorage.clear()
  sessionStorage.clear()
  document.title = '처음'
})
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

describe('초점', () => {
  it('흐름 이름이 겹쳐 「만들기」가 거절되면 초점이 body 가 아니라 오류 알림으로 간다', async () => {
    const fake = fakeFlowsApi({ graph: GRAPH })
    vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/api/tenant/flows/') && init?.method === 'POST'
        ? Promise.resolve(json({ detail: '같은 이름의 흐름이 이미 있습니다.' }, 409)) : fake.fetch(url, init))
    render(<MemoryRouter initialEntries={['/tenant/flows']}><Routes><Route path="/tenant/flows" element={<FlowsTab />} /></Routes></MemoryRouter>)
    await userEvent.type(await screen.findByLabelText('새 흐름 이름'), '기본 흐름')
    await userEvent.click(screen.getByRole('button', { name: '만들기' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('같은 이름의 흐름이 이미 있습니다.')
    await waitFor(() => expect(alert).toHaveFocus())
  })

  it('편집기에 도착하면 초점이 제목(h1)으로 가고, 편집기 패널 id 는 문서에 하나뿐이다', async () => {
    fakeFlowsApi({ graph: GRAPH })
    render(<MemoryRouter initialEntries={['/tenant/flows/f1']}><Routes><Route path="/tenant/flows/:id" element={<FlowEditorPage />} /></Routes></MemoryRouter>)
    const h1 = await screen.findByRole('heading', { level: 1, name: '기본 흐름' })
    await waitFor(() => expect(h1).toHaveFocus())
    expect(document.querySelectorAll('#editor-panel')).toHaveLength(1)
    expect(document.querySelector('[role="tabpanel"]')?.id).not.toBe('editor-panel')
    const tab = screen.getAllByRole('tab')[0]
    expect(document.getElementById(tab.getAttribute('aria-controls') ?? '')).toBe(document.querySelector('[role="tabpanel"]'))
  })

  it('조직 선택: 목록이 늦게 와도 그 사이 사용자가 옮긴 초점을 빼앗지 않고, 저장소는 한 번만 읽는다', async () => {
    window.history.replaceState(null, '', '/admin-ui/tenant?select_tenant=1')
    localStorage.setItem('flow:last-tenant', 't2')
    const later = deferred<{ name: string; email: null; tenants: { tenant_id: string; tenant_name: string; role: string }[] }>()
    vi.mocked(api.memberTenants).mockReturnValue(later.promise)
    const reads = vi.spyOn(Storage.prototype, 'getItem')
    render(<TenantLogin onLogin={vi.fn()} />)
    const away = screen.getByRole('link', { name: '운영자 로그인' })
    away.focus()
    later.resolve({ name: '김', email: null, tenants: [{ tenant_id: 't1', tenant_name: 'Alpha', role: 'admin' }, { tenant_id: 't2', tenant_name: 'Beta', role: 'admin' }, { tenant_id: 't3', tenant_name: 'Gamma', role: 'member' }] })
    await screen.findByRole('button', { name: /Beta/ })
    expect(away).toHaveFocus()
    expect(reads.mock.calls.filter(([k]) => k === 'flow:last-tenant')).toHaveLength(1)
    reads.mockRestore()
  })
})

describe('탭 제목', () => {
  it('로그인·조직 선택·시작하기·운영자 로그인이 화면 이름을 제목에 둔다', async () => {
    window.history.replaceState(null, '', '/admin-ui/tenant')
    const a = render(<TenantLogin onLogin={vi.fn()} />)
    expect(document.title).toBe('로그인 · Sandcorp Flow')
    a.unmount()
    expect(document.title).toBe('처음') // 떠나면 앞 제목으로
    window.history.replaceState(null, '', '/admin-ui/tenant?onboarding=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김', email: null, tenants: [] })
    const b = render(<TenantLogin onLogin={vi.fn()} />)
    expect(document.title).toBe('시작하기 · Sandcorp Flow')
    b.unmount()
    render(<MemoryRouter><OperatorLogin /></MemoryRouter>)
    expect(document.title).toBe('운영자 로그인 · Sandcorp Flow')
  })
})

describe('운영자 「추가」', () => {
  it('조직을 추가하면 알림(status)으로 알린다', async () => {
    let rows: object[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        rows = [{ id: 't2', name: '모래상회', slug: 'morae', is_active: true, created_at: null, active_admin_count: 0 }]
        return json({ id: 't2', name: '모래상회', is_active: true, tenant_key: 'k', admin_invite_url: 'https://example.test/i', admin_invite_expires_at: '2026-12-07T00:00:00Z' }, 201)
      }
      return json(rows)
    }))
    render(<MemoryRouter><OperatorTenants /></MemoryRouter>)
    await userEvent.type(await screen.findByPlaceholderText('조직 이름'), '모래상회')
    await userEvent.click(screen.getByRole('button', { name: '추가' }))
    expect((await screen.findAllByRole('status')).map((s) => s.textContent)).toContain('「모래상회」 조직을 추가했습니다. 키와 첫 관리자 링크는 한 번만 보입니다.')
  })
})

describe('설정 폼 오류는 다른 폼을 저장하면 사라진다', () => {
  const CONFIG = {
    slug: 'acme', model_id: 'm', system_prompt: 's', agent_display_name: 'a', webhook_url: '', webhook_type: '', welcome_message: '',
    brand_name: '', hitl_enabled: true, require_identity_verification: false, embed_origins: [],
    llm_provider_type: '', llm_base_url: '', llm_api_key: '', extraction_model: '',
    embed_provider_type: '', embed_base_url: '', embed_api_key: '', embed_model: '', embed_dim: 1024,
    ocr_provider_type: '', ocr_base_url: '', ocr_api_key: '', ocr_model: '', platform_default_providers_enabled: true,
  }
  type Handler = (url: string, method: string) => Response | undefined
  const serve = (handler: Handler) => vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    return handler(url, method) ?? (url.includes('/members/me') ? json({ id: 'm1', role: 'admin', tenant_name: '모래상회' }) : url.includes('/api/tenant/config/') ? json(CONFIG) : json([]))
  }))
  beforeEach(() => { sessionStorage.setItem('agent_access', 'tok'); setRole(null) })
  const renderConfig = (section: string) => render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)

  it('공개 주소 저장이 거절된 뒤 허용 사이트를 저장하면 앞 오류가 사라진다', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/slug/') ? json({ detail: 'Slug already taken' }, 400) : undefined))
    renderConfig('security')
    await userEvent.type(await screen.findByLabelText('조직 공개 주소'), 'x')
    await userEvent.click(screen.getByRole('button', { name: /공개 주소 저장/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('이미 쓰는 주소')
    await userEvent.click(screen.getByRole('button', { name: '허용 사이트 저장' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('허용 사이트 저장이 거절된 뒤 공개 주소를 저장하면 앞 오류가 사라진다', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/config/') ? json({ detail: '허용 사이트 「x」: 주소 형식이 아닙니다' }, 400) : undefined))
    renderConfig('security')
    await userEvent.type(await screen.findByLabelText('허용 사이트'), 'x')
    await userEvent.click(screen.getByRole('button', { name: '허용 사이트 저장' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('주소 형식')
    await userEvent.click(screen.getByRole('button', { name: /공개 주소 저장/ }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('허용 도메인 추가가 거절된 뒤 비밀을 저장하면 도메인 오류가 사라진다', async () => {
    serve((url, m) => (m === 'POST' && url.includes('/api/tenant/allowed-domains/') ? json({ detail: '이미 있는 도메인입니다.' }, 409) : undefined))
    render(<SecretsSection isAdmin />)
    await userEvent.type(await screen.findByLabelText('허용 도메인 패턴'), 'api.example.com')
    await userEvent.click(screen.getByRole('button', { name: '도메인 추가' }))
    const region = screen.getByRole('region', { name: '허용 도메인' })
    expect(await within(region).findByRole('alert')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('비밀 이름'), 'API_KEY')
    await userEvent.type(screen.getByLabelText('비밀 값'), 'v')
    await userEvent.click(screen.getByRole('button', { name: '비밀 저장' }))
    await waitFor(() => expect(within(region).queryByRole('alert')).toBeNull())
  })
})
