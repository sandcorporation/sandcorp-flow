/**
 * 설정·온보딩 실패 뒤 초점·알림(#495): 처리 중 단추를 disabled 로 꺼서 초점이 body 로 빠지지 않고, 브라우저 기본 alert() 를 쓰지 않으며,
 * 비밀·허용 도메인 조회 실패는 알림 하나 + 「다시 시도」다.
 * fetch 경계만 대역이다 — 화면·api.ts·생성 클라이언트·mutator 는 실제 코드가 돈다.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import ConfigTab from './ConfigTab'
import TenantOnboarding from '../pages/TenantOnboarding'
import { setRole } from '../roleStore'
import { deferred } from '../deferred'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const CONFIG = {
  slug: 'acme', model_id: 'm', system_prompt: 's', agent_display_name: 'a', webhook_url: '', webhook_type: '', welcome_message: '',
  brand_name: '', hitl_enabled: true, require_identity_verification: false,
  llm_provider_type: '', llm_base_url: '', llm_api_key: '', extraction_model: '',
  embed_provider_type: '', embed_base_url: '', embed_api_key: '', embed_model: '', embed_dim: 1024,
  ocr_provider_type: '', ocr_base_url: '', ocr_api_key: '', ocr_model: '', platform_default_providers_enabled: true,
}

type Handler = (url: string, method: string) => Response | Promise<Response> | undefined | void
let alertSpy: ReturnType<typeof vi.fn>
function serve(handler: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    const r = await handler(url, method)
    if (r) return r
    if (url.includes('/members/me')) return json({ id: 'm1', role: 'admin', tenant_name: '모래상회' })
    if (url.includes('/api/tenant/config/')) return json(CONFIG)
    if (url.includes('/api/auth/member/tenants') && method === 'GET') return json({ name: '홍길동', email: 'a@b.c', tenants: [] })
    return json([])
  }))
}
const renderConfig = (section: string) =>
  render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  sessionStorage.setItem('agent_access', 'tok')
  setRole(null)
  alertSpy = vi.fn()
  vi.stubGlobal('alert', alertSpy)
})
afterEach(() => vi.unstubAllGlobals())

describe('온보딩 「조직 만들기」 실패', () => {
  it('중복 실패 뒤 초점이 「공개 주소」 칸으로 가고, 오류가 그 칸에 이어진다', async () => {
    serve((url, m) => (m === 'POST' && url.includes('/api/auth/member/tenants') ? json({ detail: '이미 쓰는 주소예요.' }, 409) : undefined))
    render(<TenantOnboarding onCreated={() => {}} />)
    await userEvent.type(await screen.findByLabelText('조직 이름'), '모래상회')
    const slug = screen.getByLabelText('공개 주소')
    await userEvent.click(screen.getByRole('button', { name: '조직 만들기' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('이미 쓰는 주소예요.')
    await waitFor(() => expect(slug).toHaveFocus())
    expect(slug).toHaveAccessibleDescription('이미 쓰는 주소예요.')
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('만드는 중에는 단추가 disabled 가 아니라 aria-disabled 라 초점이 단추에 남고 다시 눌러도 한 번만 보낸다', async () => {
    const gate = deferred<Response>()
    serve((url, m) => (m === 'POST' && url.includes('/api/auth/member/tenants') ? gate.promise : undefined))
    render(<TenantOnboarding onCreated={() => {}} />)
    await userEvent.type(await screen.findByLabelText('조직 이름'), '모래상회')
    await userEvent.click(screen.getByRole('button', { name: '조직 만들기' }))
    const busy = await screen.findByRole('button', { name: '만드는 중…' })
    expect(busy).not.toBeDisabled()
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(busy).toHaveFocus()
    await userEvent.click(busy)
    gate.resolve(json({ detail: '이미 쓰는 주소예요.' }, 409))
    await screen.findByRole('alert')
    const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
    expect(posts).toHaveLength(1)
  })
})

describe('설정 > AI 모델 「시작하기」 실패', () => {
  it('실패하면 초점이 OpenAI 키 칸으로 가고, 오류가 그 칸에 이어진다', async () => {
    serve((url, m) => (m === 'POST' && url.includes('/api/tenant/providers/quick-setup') ? json({ detail: 'bad' }, 400) : undefined))
    renderConfig('ai')
    const key = await screen.findByLabelText('OpenAI API 키')
    await userEvent.type(key, 'sk-test')
    await userEvent.click(screen.getByRole('button', { name: '시작하기' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('OpenAI API 키를 확인하세요')
    await waitFor(() => expect(key).toHaveFocus())
    expect(key).toHaveAccessibleDescription(alert.textContent!)
  })

  it('처리 중 단추는 aria-disabled 로 초점을 지킨다', async () => {
    const gate = deferred<Response>()
    serve((url, m) => (m === 'POST' && url.includes('/api/tenant/providers/quick-setup') ? gate.promise : undefined))
    renderConfig('ai')
    await userEvent.type(await screen.findByLabelText('OpenAI API 키'), 'sk-test')
    await userEvent.click(screen.getByRole('button', { name: '시작하기' }))
    const busy = await screen.findByRole('button', { name: '설정 중…' })
    expect(busy).not.toBeDisabled()
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(busy).toHaveFocus()
    gate.resolve(json({ detail: 'bad' }, 400))
    await screen.findByRole('alert')
  })
})

describe('slug 저장·서버 연동 키 재발급 실패는 브라우저 기본 창이 아니라 칸 밑 alert', () => {
  it('slug 중복 → 칸 밑 alert, window.alert 미호출', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/slug/') ? json({ detail: 'Slug already taken' }, 400) : undefined))
    renderConfig('security')
    const input = await screen.findByLabelText('조직 공개 주소')
    await userEvent.type(input, 'x')
    await userEvent.click(screen.getByRole('button', { name: /공개 주소 저장/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('이미 쓰는 주소')
    expect(input).toHaveAccessibleDescription(expect.stringContaining('이미 쓰는 주소'))
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('서버 연동 키 재발급 실패 → 단추 밑 alert, window.alert 미호출, 초점은 단추에 남는다', async () => {
    serve((url, m) => (m === 'POST' && url.includes('/api/tenant/reset-key') ? json({ detail: 'boom' }, 500) : undefined))
    renderConfig('security')
    await userEvent.click(await screen.findByRole('button', { name: '서버 연동 키 재발급' }))
    await userEvent.click(screen.getByRole('button', { name: /정말 재발급/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('재발급하지 못했습니다. 잠시 뒤 다시 시도하세요.')
    expect(alert.textContent).not.toMatch(/재발급 실패|재발급에 실패/)
    expect(alertSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '서버 연동 키 재발급' })).toHaveFocus()
  })
})

describe('비밀·허용 도메인 조회 실패', () => {
  const failBoth = (url: string) => (url.includes('/api/tenant/secrets/') || url.includes('/api/tenant/allowed-domains/') ? json({ detail: 'x' }, 500) : undefined)

  it('둘 다 실패해도 alert 는 하나이고 「다시 시도」가 있다', async () => {
    serve((url) => failBoth(url))
    renderConfig('secrets')
    expect(await screen.findByRole('alert')).toHaveTextContent('불러오지 못했습니다')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument()
  })

  it('「다시 시도」가 두 목록을 다시 받고 성공하면 알림이 사라진다', async () => {
    let failing = true
    serve((url) => (failing ? failBoth(url) : undefined))
    renderConfig('secrets')
    await screen.findByRole('alert')
    failing = false
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })
})

describe('배포 승인 켜기(#610)', () => {
  it('활성 관리자가 한 명뿐이라 서버가 409 로 막으면 까닭이 칸 옆 알림으로 보이고 칸은 꺼진 채로 둔다', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/config/')
      ? json({ detail: '승인할 다른 관리자가 없습니다. 관리자를 한 명 더 초대한 뒤에 켤 수 있습니다.', code: 'approval_needs_second_admin' }, 409) : undefined))
    renderConfig('deploy')
    const box = await screen.findByLabelText('배포에 관리자 승인 필요')
    await userEvent.click(box)
    expect(box).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('승인할 다른 관리자가 없습니다')
    expect(box).not.toBeChecked()
    expect(box).toHaveAccessibleDescription(/승인할 다른 관리자가 없습니다/)
    await waitFor(() => expect(alert).toHaveFocus()) // 키보드·낭독기가 까닭에 닿는다
    expect(screen.queryByText(/저장 실패/)).toBeNull() // 일반 저장 실패 문구와 겹치지 않는다
    await userEvent.click(box) // 다시 만지면 앞 오류는 지워진다
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
