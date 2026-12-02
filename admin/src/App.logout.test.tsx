import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import App from './App'

// 로그아웃 계열 처리기가 서버 결과를 본다(#424). 「모든 기기」·「조직 바꾸기」가 실패하면 화면에 남아 알리고,
// 일반 로그아웃이 실패하면 이 기기 상태는 지우되 로그인 화면에서 실패를 알리고 다시 시도하게 한다.
const res = (status: number, body: unknown = {}) => ({
  ok: status < 400, status, headers: new Headers(),
  json: async () => body, text: async () => JSON.stringify(body),
})

/** logout: 경로 끝(`auth/logout`·`auth/logout-all`) → 차례로 돌려줄 상태 코드 */
function serve(logout: Record<string, number[]>) {
  const calls: string[] = []
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const u = String(url)
    calls.push(u)
    const key = Object.keys(logout).find((k) => u.endsWith(k))
    if (key) return res(logout[key].shift() ?? 200)
    if (u.includes('/auth/refresh')) return res(200, { access_token: 'access' })
    return res(200, [])
  }) as unknown as typeof fetch
  return calls
}

const assign = vi.fn()
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  assign.mockReset()
  vi.stubGlobal('location', { ...window.location, assign })
})
afterEach(() => vi.unstubAllGlobals())

// 「내 계정」·「조직 바꾸기」·「모든 기기에서 로그아웃」은 머리띠의 「계정」 메뉴 안에 있다(#497).
const openAccount = async () => {
  if (!screen.queryByRole('group', { name: '계정' })) await userEvent.click(await screen.findByRole('button', { name: '계정' }))
}
const openOperator = async () => {
  render(<MemoryRouter initialEntries={['/operator/tenants']}><App /></MemoryRouter>)
  await screen.findByRole('button', { name: '계정' })
}
const openTenant = async () => {
  render(<MemoryRouter initialEntries={['/tenant/agents']}><App /></MemoryRouter>)
  await screen.findByRole('button', { name: '계정' })
}

describe('운영자 로그아웃 실패 (#424)', () => {
  it('로그아웃이 서버에서 실패하면 로그인 화면에서 알리고, 다시 시도해 성공하면 문구가 사라진다', async () => {
    serve({ 'operator/auth/logout': [500, 200] })
    await openOperator()
    await userEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    expect(await screen.findByText('운영자 로그인')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('서버에서 로그아웃하지 못했습니다')
    expect(sessionStorage.getItem('op_access')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '로그아웃 다시 시도' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(screen.getByText('운영자 로그인')).toBeInTheDocument()
  })

  it('모든 기기 로그아웃이 실패하면 화면에 남아 알린다 — 다시 시도해 성공하면 로그인 화면으로 간다', async () => {
    const calls = serve({ 'operator/auth/logout-all': [500, 200] })
    await openOperator()
    await openAccount()
    await userEvent.click(screen.getByRole('button', { name: '모든 기기에서 로그아웃' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('모든 기기에서 로그아웃하지 못했습니다')
    expect(screen.getByRole('button', { name: '계정' })).toBeInTheDocument() // 화면에 남는다

    await openAccount()
    await userEvent.click(screen.getByRole('button', { name: '모든 기기에서 로그아웃' }))
    expect(await screen.findByText('운영자 로그인')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(calls.filter((u) => u.endsWith('operator/auth/logout-all'))).toHaveLength(2)
  })

  it('성공하면 아무 문구 없이 로그인 화면으로 간다', async () => {
    serve({})
    await openOperator()
    await userEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(await screen.findByText('운영자 로그인')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('조직 로그아웃 실패 (#424)', () => {
  it('로그아웃이 실패하면 이 기기 상태를 지우고 로그인 화면에서 알린다', async () => {
    serve({ 'members/auth/logout': [503] })
    await openTenant()
    await userEvent.click(screen.getByRole('button', { name: '로그아웃' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 로그아웃하지 못했습니다')
    expect(screen.queryByRole('button', { name: '모든 기기에서 로그아웃' })).toBeNull()
    expect(sessionStorage.getItem('agent_access')).toBeNull()
    expect(screen.getByRole('button', { name: '로그아웃 다시 시도' })).toBeInTheDocument()
  })

  it('모든 기기 로그아웃이 실패하면 화면에 남아 알린다', async () => {
    serve({ 'members/auth/logout-all': [500] })
    await openTenant()
    await openAccount()
    await userEvent.click(screen.getByRole('button', { name: '모든 기기에서 로그아웃' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('다른 기기의 로그인이 남아 있을 수 있습니다')
    expect(screen.getByRole('button', { name: '계정' })).toBeInTheDocument() // 화면에 남는다
  })

  it('조직 바꾸기에서 로그아웃이 실패하면 떠나지 않고 알린다', async () => {
    serve({ 'members/auth/logout': [500] })
    await openTenant()
    await openAccount()
    await userEvent.click(screen.getByRole('button', { name: '조직 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 로그아웃하지 못했습니다')
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '계정' })).toBeInTheDocument()
  })

  it('조직 바꾸기가 성공하면 고객 진입으로 간다', async () => {
    serve({})
    await openTenant()
    await openAccount()
    await userEvent.click(screen.getByRole('button', { name: '조직 바꾸기' }))
    await vi.waitFor(() => expect(assign).toHaveBeenCalled())
  })
})
