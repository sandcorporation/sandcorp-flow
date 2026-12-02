/**
 * 버튼 동작 실패(#413): 실패하면 낭독되는 문구가 보이고, 로그아웃은 서버가 거절해도 이 기기 로그인을 지운다(「모든 기기」 실패는 화면에 남아 알린다, #424).
 * fetch 경계만 대역이다 — api.ts·생성 클라이언트·mutator·auth 는 실제 코드가 돈다.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import App from '../App'
import DocumentsTab from './DocumentsTab'
import VisitorsTab from './VisitorsTab'
import OperatorTenants from '../pages/OperatorTenants'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type Handler = (url: string, method: string) => Response | undefined
function serve(handler: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init?.method ?? 'GET') ?? json({})))
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal('confirm', () => true)
})
afterEach(() => vi.unstubAllGlobals())

describe('로그아웃 — 서버가 거절해도 이 기기 로그인을 지운다', () => {
  const tenantServer = (logout: Response): Handler => (url) => {
    if (url.includes('/api/operator/auth/refresh')) return json({}, 401)
    if (url.includes('/api/tenant/members/auth/refresh')) return json({ access_token: 'agent-tok' })
    if (url.includes('/auth/logout')) return logout
    if (url.includes('/members/me')) return json({ id: 'm1', role: 'admin', tenant_name: '모래상회', name: '홍길동' })
    if (url.includes('/trial/')) return json({ state: 'byok', remaining: 0, limit: 0 })
    if (url.includes('/documents/graph/status')) return json({ freshness: 'fresh' })
    if (url.includes('/documents/')) return json([])
    return undefined
  }

  it('「로그아웃」 API 가 실패해도 로그인 화면으로 간다', async () => {
    serve(tenantServer(json({ detail: 'boom' }, 500)))
    render(<MemoryRouter initialEntries={['/tenant/documents']}><App /></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: '로그아웃' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeInTheDocument())
    expect(sessionStorage.getItem('agent_access')).toBeNull()
    expect(localStorage.getItem('agent_username')).toBeNull()
  })

  // 「모든 기기」는 다른 기기 세션이 끊겼다고 믿게 두지 않는다 — 화면에 남아 알린다(#424).
  it('「모든 기기에서 로그아웃」이 만료(401)로 실패하면 화면에 남아 다시 로그인하라고 알린다', async () => {
    serve(tenantServer(json({ detail: 'expired' }, 401)))
    render(<MemoryRouter initialEntries={['/tenant/documents']}><App /></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: '계정' }))
    await userEvent.click(screen.getByRole('button', { name: '모든 기기에서 로그아웃' }))
    const alert = await screen.findByText(/모든 기기에서 로그아웃하지 못했습니다/)
    expect(alert).toHaveTextContent('로그인이 만료되었습니다. 다시 로그인하세요.')
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
  })

  it('운영자 로그아웃이 네트워크 거절이어도 로그인 화면으로 간다', async () => {
    serve((url) => {
      if (url.includes('/api/operator/auth/refresh')) return json({ access_token: 'op-tok' })
      if (url.includes('/auth/refresh')) return json({}, 401)
      if (url.includes('/api/operator/auth/logout')) throw new TypeError('Failed to fetch')
      if (url.includes('/api/operator/tenants/')) return json([])
      return undefined
    })
    render(<MemoryRouter initialEntries={['/operator/tenants']}><App /></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: '로그아웃' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeInTheDocument())
    expect(sessionStorage.getItem('op_access')).toBeNull()
  })
})

describe('버튼 동작 실패 — 문구', () => {
  const docServer = (fail: string): Handler => (url, method) => {
    if (method === fail) return json({ detail: 'boom' }, 500)
    if (url.includes('/graph/status')) return json({ freshness: 'stale' })
    if (url.includes('/documents/')) return json([{ id: 'd1', name: '안내.txt', status: 'ready', error_message: '' }])
    return undefined
  }

  it('문서 삭제가 실패하면 문구를 보이고 목록은 그대로다', async () => {
    serve(docServer('DELETE'))
    render(<DocumentsTab />)
    await userEvent.click(await screen.findByRole('button', { name: '안내.txt 삭제' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '삭제' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('문서를 삭제하지 못했습니다')
    expect(screen.getByText('안내.txt')).toBeInTheDocument()
  })

  it('문서 이름 저장이 실패하면 문구를 보이고 편집칸은 열려 있다', async () => {
    serve(docServer('PATCH'))
    render(<DocumentsTab />)
    await userEvent.click(await screen.findByTestId('edit-label'))
    await userEvent.click(screen.getByTestId('save-label'))
    expect(await screen.findByRole('alert')).toHaveTextContent('문서 이름을 저장하지 못했습니다')
    expect(screen.getByTestId('edit-label-input')).toBeInTheDocument()
  })

  it('지식그래프 재구축이 실패하면 문구를 보인다', async () => {
    serve(docServer('POST'))
    render(<DocumentsTab />)
    await userEvent.click(await screen.findByTestId('rebuild-graph'))
    expect(await screen.findByRole('alert')).toHaveTextContent('다시 정리하지 못했습니다')
    expect(screen.getByTestId('graph-freshness')).toHaveTextContent('정리 필요')
  })

  it('Memory 삭제가 실패하면 문구를 보이고 항목은 남는다', async () => {
    serve((url, method) => {
      if (method === 'DELETE') return json({}, 503)
      if (url.includes('/v1/memory/')) return json([{ id: 'm1', key: '이름', value: '홍길동' }])
      if (url.includes('/v1/sessions/') || url.includes('/flows/')) return json([])
      if (url.includes('/visitors/')) return json([{ visitor_id: 'v1' }])
      return undefined
    })
    render(<MemoryRouter initialEntries={['/tenant/visitors/v1']}><Routes><Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} /></Routes></MemoryRouter>)
    await screen.findByText('홍길동')
    await userEvent.click(screen.getByRole('button', { name: '삭제' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Memory를 삭제하지 못했습니다')
    expect(screen.getByText('홍길동')).toBeInTheDocument()
  })

  describe('운영자 조직 관리', () => {
    const rows = [{ id: 't1', name: '모래상회', slug: 'morae', is_active: true, created_at: null, active_admin_count: 1 }]
    const opServer = (failMethod: string, failPath: string): Handler => (url, method) => {
      if (method === failMethod && url.includes(failPath)) return json({ detail: 'boom' }, 500)
      return json(rows)
    }

    it.each([
      ['추가', 'POST', '/api/operator/tenants/', '조직을 만들지 못했습니다'],
      ['관리자 초대 링크 만들기', 'POST', '/admin-invite', '초대 링크를 만들지 못했습니다'],
      ['정지', 'PATCH', '/suspend', '정지하지 못했습니다'],
      ['삭제', 'DELETE', '/t1', '삭제하지 못했습니다'],
    ])('「%s」가 실패하면 문구를 보인다', async (button, method, path, text) => {
      serve(opServer(method, path))
      render(<OperatorTenants />)
      await screen.findByText('모래상회')
      if (button === '추가') await userEvent.type(screen.getByRole('textbox', { name: '조직 이름' }), '새 조직')
      const row = button === '추가' ? document.body : screen.getByText('모래상회').closest('tr')!
      await userEvent.click(within(row as HTMLElement).getByRole('button', { name: button === '추가' ? button : new RegExp(`${button}$`) }))
      if (button === '정지' || button === '삭제') await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: button }))
      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      expect(screen.getByRole('button', { name: '추가' })).toBeEnabled()
    })
  })
})
