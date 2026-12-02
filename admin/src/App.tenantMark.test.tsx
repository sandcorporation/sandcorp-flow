import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { MANY_TENANTS_KEY } from './lib/tenantMark'

// 머리띠의 조직 구분 표식(#e8fd0ec4)은 고를 조직이 둘 이상일 때만 보이고, 첫 Tab 은 「본문으로 건너뛰기」다(#545).
const res = (status: number, body: unknown = {}) => ({
  ok: status < 400, status, headers: new Headers(),
  json: async () => body, text: async () => JSON.stringify(body),
})

function serve() {
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const u = String(url)
    if (u.includes('/auth/refresh')) return res(200, { access_token: 'access' })
    if (u.endsWith('/members/me')) return res(200, { id: 'm1', tenant_id: 'e8fd0ec4aaaa', tenant_name: '모래상회', role: 'admin', name: '김관리', email: 'a@x.kr', user_id: 'u1' })
    return res(200, [])
  }) as unknown as typeof fetch
}

beforeEach(() => { sessionStorage.clear(); localStorage.clear() })
afterEach(() => vi.unstubAllGlobals())

const open = async () => {
  render(<MemoryRouter initialEntries={['/tenant/agents']}><App /></MemoryRouter>)
  await screen.findByText('모래상회')
}

describe('조직 구분 표식(#545)', () => {
  it('조직이 하나뿐이면 표식이 없다', async () => {
    serve()
    await open()
    await screen.findByRole('heading', { name: '팀원 초대' })
    expect(screen.queryByTitle('같은 이름 조직 구분 표시')).toBeNull()
  })

  it('세션 중에는 조직 목록 API(로그인 표용)를 부르지 않는다 — 401 이 세션을 흔들지 않게', async () => {
    serve()
    await open()
    await screen.findByRole('heading', { name: '팀원 초대' })
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.some((c) => String(c[0]).includes('/member/tenants'))).toBe(false)
  })

  it('고를 조직이 둘 이상이어서 조직 선택을 거쳐 들어왔으면 표식이 보인다', async () => {
    sessionStorage.setItem(MANY_TENANTS_KEY, '1')
    serve()
    await open()
    expect(await screen.findByTitle('같은 이름 조직 구분 표시')).toBeInTheDocument()
  })
})

describe('본문으로 건너뛰기(#545)', () => {
  it('첫 Tab 이 건너뛰기 링크이고, 누르면 본문(main)으로 초점이 간다', async () => {
    serve()
    await open()
    await userEvent.tab()
    const skip = screen.getByRole('link', { name: '본문으로 건너뛰기' })
    expect(skip).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(within(document.body).getByRole('main')).toHaveFocus()
  })
})
