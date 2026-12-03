/**
 * 로그인·역할 전환(#477): 정지·폐기된 세션이 새로고침 전까지 화면에 남지 않는다, 초대로 합류한 직후 한 번 안내,
 * 역할을 읽는 동안 「관리자만」 문구가 없다, 마지막 관리자 줄은 단추가 꺼지고 이유가 보인다, 대표 로그인 거절 문구.
 * fetch 경계만 대역이다.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { customInstance, SESSION_ENDED } from './mutator'
import { setAccess } from './auth'
import { setRole } from './roleStore'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  setRole(null)
  window.history.replaceState({}, '', '/')
})
afterEach(() => vi.unstubAllGlobals())

describe('세션이 서버에서 끝났을 때(mutator)', () => {
  const res = (status: number, body: unknown = {}) => ({ ok: status < 400, status, headers: new Headers(), text: async () => JSON.stringify(body), json: async () => body })
  const listen = () => { const fn = vi.fn(); window.addEventListener(SESSION_ENDED, fn); return fn }

  it('access 401 뒤 refresh 도 401 이면 세션 끝남을 알린다', async () => {
    setAccess('agent', 'old')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(res(401)).mockResolvedValueOnce(res(401)))
    const ended = listen()
    await expect(customInstance('/api/tenant/documents/', { method: 'GET' })).rejects.toMatchObject({ status: 401 })
    expect(ended).toHaveBeenCalledTimes(1)
    expect((ended.mock.calls[0][0] as CustomEvent).detail).toEqual({ kind: 'agent' })
    window.removeEventListener(SESSION_ENDED, ended)
  })

  it('refresh 가 5xx 면(서버 사정) 세션이 끝났다고 알리지 않는다', async () => {
    setAccess('agent', 'old')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(res(401)).mockResolvedValueOnce(res(503)))
    const ended = listen()
    await expect(customInstance('/api/tenant/documents/', { method: 'GET' })).rejects.toBeTruthy()
    expect(ended).not.toHaveBeenCalled()
    window.removeEventListener(SESSION_ENDED, ended)
  })

  it('로그인해 있지 않았거나 로그아웃 같은 인증 호출의 401 은 알리지 않는다', async () => {
    const ended = listen()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(401)))
    await expect(customInstance('/api/tenant/documents/', { method: 'GET' })).rejects.toBeTruthy() // access 없음
    setAccess('agent', 'old')
    await expect(customInstance('/api/tenant/members/auth/logout-all', { method: 'POST' })).rejects.toBeTruthy()
    expect(ended).not.toHaveBeenCalled()
    window.removeEventListener(SESSION_ENDED, ended)
  })
})

describe('App — 정지·초대(#477)', () => {
  function tenantServer(opts: { refreshAfterBoot?: number } = {}) {
    let refreshes = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/operator/auth/refresh')) return json({}, 401)
      if (url.includes('/api/tenant/members/auth/refresh')) return refreshes++ === 0 ? json({ access_token: 'agent-tok' }) : json({ detail: 'x' }, opts.refreshAfterBoot ?? 401)
      if (url.includes('/members/me')) return json({ id: 'm1', user_id: 'u1', role: 'admin', tenant_name: '모래상회', name: '홍길동', email: null })
      if (url.includes('/trial/')) return json({ state: 'byok', remaining: 0, limit: 0 })
      if (url.includes('/documents/graph/status')) return json({ freshness: 'fresh' })
      if (url.includes('/documents/')) return json({ detail: 'suspended' }, 401)
      return json({})
    }))
  }

  it('정지된 조직의 세션: API 가 401 이고 refresh 도 401 이면 화면이 로그인 화면으로 바뀌고 이유를 말한다', async () => {
    tenantServer()
    render(<MemoryRouter initialEntries={['/tenant/documents']}><App /></MemoryRouter>)
    const alert = await screen.findByText(/로그인이 끝났습니다/)
    expect(alert).toHaveTextContent('조직이 정지됐을 수')
    expect(screen.getByRole('link', { name: /sandcorp 계정/ }) ?? screen.getByText('로그인')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: '주 메뉴' })).toBeNull()
  })

  it('초대로 합류한 직후(?joined=1) 한 번 「○○ 조직에 관리자로 합류했어요」를 보이고 닫을 수 있다', async () => {
    window.history.replaceState({}, '', '/tenant?joined=1')
    vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} }) // 팀원의 첫 화면은 사람 상담(#544)
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/operator/auth/refresh')) return json({}, 401)
      if (url.includes('/api/tenant/members/auth/refresh')) return json({ access_token: 'agent-tok' })
      if (url.includes('/members/me')) return json({ id: 'm1', user_id: 'u1', role: 'member', tenant_name: '모래상회', name: '홍길동', email: null })
      if (url.includes('/trial/')) return json({ state: 'byok', remaining: 0, limit: 0 })
      if (url.includes('/documents/graph/status')) return json({ freshness: 'fresh' })
      return json([])
    }))
    render(<MemoryRouter initialEntries={['/tenant?joined=1']}><App /></MemoryRouter>)
    const notice = await screen.findByTestId('joined-notice')
    expect(notice).toHaveTextContent('모래상회 조직에 팀원으로 합류했어요.')
    await userEvent.click(within(notice).getByRole('button', { name: '합류 안내 닫기' }))
    expect(screen.queryByTestId('joined-notice')).toBeNull()
  })

  it('합류가 아닌 평소 로그인에는 합류 안내가 없다', async () => {
    tenantServer({ refreshAfterBoot: 200 })
    render(<MemoryRouter initialEntries={['/tenant/documents']}><App /></MemoryRouter>)
    await screen.findByRole('navigation', { name: '주 메뉴' })
    expect(screen.queryByTestId('joined-notice')).toBeNull()
  })
})

describe('팀원이 메뉴에 없는 화면을 주소로 열면(#611)', () => {
  function serveAs(role: 'admin' | 'member') {
    vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/operator/auth/refresh')) return json({}, 401)
      if (url.includes('/api/tenant/members/auth/refresh')) return json({ access_token: 'agent-tok' })
      if (url.includes('/members/me')) return json({ id: 'm1', user_id: 'u1', role, tenant_name: '모래상회', name: '홍길동', email: null })
      if (url.includes('/trial/')) return json({ state: 'byok', remaining: 0, limit: 0 })
      if (url.includes('/documents/graph/status')) return json({ freshness: 'fresh' })
      return json([])
    }))
  }

  it.each(['/tenant/config', '/tenant/agents'])('%s: 설정·팀원 화면 대신 403 안내가 나오고 초점은 제목에 있다', async (path) => {
    serveAs('member')
    render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
    const h1 = await screen.findByRole('heading', { level: 1, name: '권한이 없습니다' })
    await vi.waitFor(() => expect(h1).toHaveFocus())
    expect(screen.queryByRole('button', { name: '저장' })).toBeNull() // 설정 폼이 아니다
    expect(screen.queryByRole('heading', { name: '팀원 초대' })).toBeNull()
    expect(screen.getByRole('link', { name: '사람 상담으로 가기' })).toHaveAttribute('href', '/tenant/hitl')
    const nav = screen.getByRole('navigation', { name: '주 메뉴' })
    expect(within(nav).queryByRole('link', { name: '설정' })).toBeNull() // 메뉴와 같다
    expect(within(nav).queryByRole('link', { name: '팀원' })).toBeNull()
  })

  it('관리자는 같은 주소에서 화면을 본다', async () => {
    serveAs('admin')
    render(<MemoryRouter initialEntries={['/tenant/agents']}><App /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: '팀원 초대' })).toBeInTheDocument()
    expect(screen.queryByText('권한이 없습니다')).toBeNull()
  })
})

describe('부팅 refresh 거절 사유(#496)', () => {
  function bootServer(refresh: Response) {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/operator/auth/refresh')) return json({ detail: 'No refresh token' }, 401)
      if (url.includes('/api/tenant/members/auth/refresh')) return refresh
      return json([])
    }))
  }
  const boot = () => render(<MemoryRouter initialEntries={['/tenant/documents']}><App /></MemoryRouter>)

  it.each([
    ['tenant_suspended', '조직이 정지되어'],
    ['membership_inactive', '팀원 자격이 중지되어'],
  ])('새로고침 때 refresh 가 %s 로 거절되면 로그인 화면 위에 그 사유를 알린다', async (code, text) => {
    bootServer(json({ detail: 'Invalid refresh token', code }, 401))
    boot()
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('쿠키가 아예 없는 첫 방문(사유 코드 없음)에는 아무 안내도 없다', async () => {
    bootServer(json({ detail: 'No refresh token' }, 401))
    boot()
    await screen.findByRole('link', { name: /sandcorp 계정/ })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('합류 안내의 조사가 맞다 — 관리자로 / 팀원으로', async () => {
    vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} }) // 팀원의 첫 화면은 사람 상담(#544)
    for (const [role, text] of [['admin', '관리자로 합류했어요'], ['member', '팀원으로 합류했어요']] as const) {
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/operator/auth/refresh')) return json({}, 401)
        if (url.includes('/api/tenant/members/auth/refresh')) return json({ access_token: 'agent-tok' })
        if (url.includes('/members/me')) return json({ id: 'm1', user_id: 'u1', role, tenant_name: '모래상회', name: '홍길동', email: null })
        if (url.includes('/trial/')) return json({ state: 'byok', remaining: 0, limit: 0 })
        return json([])
      }))
      window.history.replaceState({}, '', '/tenant?joined=1')
      const { unmount } = render(<MemoryRouter initialEntries={['/tenant?joined=1']}><App /></MemoryRouter>)
      const notice = await screen.findByTestId('joined-notice')
      expect(notice).toHaveTextContent(`모래상회 조직에 ${text}`)
      expect(notice.textContent).not.toMatch(/관리자으로/)
      unmount()
    }
  })
})
