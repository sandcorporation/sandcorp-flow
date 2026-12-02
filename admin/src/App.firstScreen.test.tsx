import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { setRole } from './roleStore'

// 고객 화면의 첫 화면은 역할로 가른다 — 관리자는 흐름, 팀원은 사람 상담(문서가 아니다, #544).
const res = (status: number, body: unknown = {}) => ({
  ok: status < 400, status, headers: new Headers(),
  json: async () => body, text: async () => JSON.stringify(body),
})
function serve(role: 'admin' | 'member') {
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const u = String(url)
    if (u.includes('/auth/refresh')) return res(200, { access_token: 'access' })
    if (u.endsWith('/members/me')) return res(200, { id: 'm1', tenant_id: 't1', tenant_name: '모래상회', role, name: '김', email: null, user_id: 'u1' })
    if (u.endsWith('/member/tenants')) return res(200, { name: '김', email: null, tenants: [] })
    return res(200, [])
  }) as unknown as typeof fetch
}
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); setRole(null) })
afterEach(() => vi.unstubAllGlobals())

describe('고객 첫 화면(#544)', () => {
  it('관리자는 흐름 화면으로 간다', async () => {
    serve('admin')
    render(<MemoryRouter initialEntries={['/tenant']}><App /></MemoryRouter>)
    expect(await screen.findByRole('heading', { level: 1, name: '흐름' })).toBeInTheDocument()
  })

  it('팀원은 사람 상담 화면으로 간다 — 문서가 아니다', async () => {
    serve('member')
    render(<MemoryRouter initialEntries={['/tenant']}><App /></MemoryRouter>)
    expect(await screen.findByRole('heading', { level: 1, name: '상담 콘솔' })).toBeInTheDocument()
    expect(within(document.body).queryByRole('heading', { name: '문서' })).toBeNull()
  })
})
