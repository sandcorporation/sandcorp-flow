/**
 * 동작 실패 문구(#474): 응답 없음(Failed to fetch)·5xx 를 「Provider 연결 검증 실패」·「형식·중복·예약어 확인」으로 거짓 안내하지 않고,
 * `HTTP 403 …`·`Failed to fetch` 같은 원문이 화면에 나오지 않는다. 400 은 서버가 구분해 준 이유 그대로.
 * fetch 경계만 대역이다 — 화면·api.ts·생성 클라이언트·mutator 는 실제 코드가 돈다.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import ConfigTab from './ConfigTab'
import { ACTION_FAILED } from '../lib/failure'
import { setRole } from '../roleStore'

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
function serve(handler: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    if (url.includes('/members/me')) return json({ id: 'm1', role: 'admin', tenant_name: '모래상회' })
    return (await handler(url, method)) ?? (url.includes('/api/tenant/config/') ? json(CONFIG) : url.includes('/flows/') ? json([]) : json([]))
  }))
}
const renderConfig = (section: string) =>
  render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)

let alertSpy: ReturnType<typeof vi.fn>
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  sessionStorage.setItem('agent_access', 'tok')
  setRole(null)
  alertSpy = vi.fn()
  vi.stubGlobal('alert', alertSpy)
})
afterEach(() => vi.unstubAllGlobals())

const RAW = /HTTP \d{3}|Failed to fetch|TypeError/

describe('설정 저장 실패(#474)', () => {
  const save = async () => userEvent.click(await screen.findByRole('button', { name: '저장' }))

  it('응답 없음(네트워크)은 Provider 연결 검증이 아니라 일반 문구', async () => {
    serve((url, m) => { if (m === 'PATCH' && url.includes('/api/tenant/config/')) throw new TypeError('Failed to fetch') })
    renderConfig('general')
    await save()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(`저장 실패 — ${ACTION_FAILED}`)
    expect(alert).not.toHaveTextContent('Provider')
    expect(alert.textContent).not.toMatch(RAW)
  })

  it('5xx 도 일반 문구', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/config/') ? json({ detail: 'boom' }, 500) : undefined))
    renderConfig('general')
    await save()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(`저장 실패 — ${ACTION_FAILED}`)
    expect(alert).not.toHaveTextContent('Provider')
  })

  it('400 은 서버가 구분해 준 이유(Provider 연결 검증 실패 포함) 그대로', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/config/') ? json({ detail: 'LLM Provider 연결을 확인하지 못했습니다(Base URL·API Key 확인).' }, 400) : undefined))
    renderConfig('general')
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent('저장 실패 — LLM Provider 연결을 확인하지 못했습니다(Base URL·API Key 확인).')
  })
})

describe('slug 저장 실패(#474)', () => {
  const saveSlug = async () => {
    await userEvent.type(await screen.findByLabelText('Tenant Slug'), 'x')
    await userEvent.click(screen.getByRole('button', { name: /Slug 저장/ }))
  }

  it('응답 없음·5xx 는 「형식·중복·예약어 확인」이 아니라 일반 문구', async () => {
    serve((url, m) => { if (m === 'PATCH' && url.includes('/api/tenant/slug/')) throw new TypeError('Failed to fetch') })
    renderConfig('security')
    await saveSlug()
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1))
    expect(alertSpy).toHaveBeenCalledWith(ACTION_FAILED)

    alertSpy.mockClear()
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/slug/') ? json({ detail: 'boom' }, 503) : undefined))
    await userEvent.click(screen.getByRole('button', { name: /Slug 저장/ }))
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledWith(ACTION_FAILED))
  })

  it('400 은 이유로 나눈다 — 중복 / 형식', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/slug/') ? json({ detail: 'Slug already taken' }, 400) : undefined))
    renderConfig('security')
    await saveSlug()
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('이미 쓰는 주소')))

    alertSpy.mockClear()
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/slug/') ? json({ detail: 'Invalid slug format' }, 400) : undefined))
    await userEvent.click(screen.getByRole('button', { name: /Slug 저장/ }))
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining('형식이 맞지 않습니다')))
  })

  it('권한 없음(403)은 그 사실을 말한다', async () => {
    serve((url, m) => (m === 'PATCH' && url.includes('/api/tenant/slug/') ? json({ detail: 'no' }, 403) : undefined))
    renderConfig('security')
    await saveSlug()
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledWith('권한이 없습니다.'))
  })
})

describe('비밀·허용 도메인 목록·동작 실패(#474)', () => {
  it('목록 5xx·응답 없음에 원문(HTTP …·Failed to fetch)이 보이지 않는다', async () => {
    serve((url) => {
      if (url.includes('/api/tenant/secrets/')) return json({ detail: 'x' }, 500)
      if (url.includes('/api/tenant/allowed-domains/')) throw new TypeError('Failed to fetch')
    })
    renderConfig('secrets')
    await vi.waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
    for (const a of screen.getAllByRole('alert')) {
      expect(a.textContent).not.toMatch(RAW)
      expect(a).toHaveTextContent('불러오지 못했습니다')
    }
  })

  it('도메인 삭제가 5xx 면 원문 대신 일반 문구', async () => {
    serve((url, m) => {
      if (url.includes('/api/tenant/allowed-domains/') && m === 'GET') return json([{ id: 'd1', pattern: 'api.example.com', created_at: '' }])
      if (url.includes('/api/tenant/allowed-domains/d1') && m === 'DELETE') return json({}, 502)
    })
    renderConfig('secrets')
    await userEvent.click(await screen.findByRole('button', { name: 'api.example.com 삭제' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('도메인을 지우지 못했습니다.')
    expect(alert.textContent).not.toMatch(RAW)
  })
})
