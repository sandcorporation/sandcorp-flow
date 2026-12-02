import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import OperatorTenants from './OperatorTenants'

// 생성 클라이언트 → mutator → fetch 체인을 그대로 타고, 바깥 경계인 fetch만 바꾼다.
function reply(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), text: async () => JSON.stringify(body) }
}

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('OperatorTenants — 같은 이름 허용(#402)', () => {
  it('이미 있는 이름으로도 만들고, 목록에서 이름이 같은 조직을 공개 주소로 구분한다', async () => {
    const rows = [{ id: 't1', name: '모래상회', slug: 'morae-a', is_active: true, created_at: null, active_admin_count: 1 }]
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/operator/tenants/')
      if (init?.method === 'POST') {
        rows.push({ id: 't2', name: '모래상회', slug: null as unknown as string, is_active: true, created_at: null, active_admin_count: 0 })
        return reply(201, {
          id: 't2', name: '모래상회', is_active: true, tenant_key: 'k',
          admin_invite_url: 'https://example.test/i', admin_invite_expires_at: '2026-12-07T00:00:00Z',
        })
      }
      return reply(200, rows)
    }) as unknown as typeof fetch
    render(<OperatorTenants />)
    expect(await screen.findByText('/morae-a')).toBeInTheDocument()

    await userEvent.type(screen.getByPlaceholderText('조직 이름'), '모래상회')
    await userEvent.click(screen.getByRole('button', { name: '추가' }))

    expect(await screen.findByText(/생성 완료/)).toBeInTheDocument()
    const body = screen.getAllByRole('rowgroup')[1]
    expect(await within(body).findAllByText('모래상회')).toHaveLength(2)
    expect(within(body).getAllByText(/^\/morae-/)).toHaveLength(1)
  })
})

describe('OperatorTenants — slug 없는 같은 이름 조직(#402)', () => {
  const A = '1a2b3c4d-0000-4000-8000-000000000001'
  const B = '9f8e7d6c-0000-4000-8000-000000000002'
  const row = (id: string) => ({ id, name: '모래상회', slug: null, is_active: true, created_at: null, active_admin_count: 1 })

  function serve() {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method !== 'GET') calls.push(`${method} ${url}`)
      if (method === 'DELETE') return { ok: true, status: 204, headers: new Headers(), text: async () => '' }
      return reply(200, method === 'PATCH' ? row(B) : [row(A), row(B)])
    }) as unknown as typeof fetch
    return calls
  }
  const rowOf = (mark: string) => within(screen.getByText(mark).closest('tr')!)

  it('목록 두 줄이 짧은 식별자로 서로 다르게 보인다', async () => {
    serve()
    render(<OperatorTenants />)
    expect(await screen.findByText('#1a2b3c4d')).toBeInTheDocument()
    expect(screen.getByText('#9f8e7d6c')).toBeInTheDocument()
  })

  it.each(['삭제', '정지'])('%s 확인에 조직 이름과 구분 표시가 나오고, 취소하면 아무것도 보내지 않는다', async (action) => {
    const calls = serve()
    render(<OperatorTenants />)
    await screen.findByText('#9f8e7d6c')

    const opener = rowOf('#9f8e7d6c').getByRole('button', { name: `모래상회 ${action}` })
    await userEvent.click(opener)

    const dialog = await screen.findByRole('alertdialog', { name: `모래상회 ${action}` })
    expect(dialog).toHaveTextContent(`「모래상회」(#9f8e7d6c) 조직을 ${action}`)
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(opener).toHaveFocus()
    expect(calls).toEqual([])
  })

  it.each([
    ['삭제', 'DELETE', `/api/operator/tenants/${B}`],
    ['정지', 'PATCH', `/api/operator/tenants/${B}/suspend`],
  ])('%s 확인을 수락하면 고른 조직에만 보낸다', async (action, method, path) => {
    const calls = serve()
    render(<OperatorTenants />)
    await screen.findByText('#9f8e7d6c')

    await userEvent.click(rowOf('#9f8e7d6c').getByRole('button', { name: `모래상회 ${action}` }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: action }))

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatch(new RegExp(`^${method} .*${path}$`))
  })
})

describe('OperatorTenants — 행 요청 중에는 그 행의 버튼이 막힌다 (#417)', () => {
  it.each(['관리자 초대 링크 만들기', '정지', '삭제'])('「%s」 요청이 끝나기 전에는 그 조직의 버튼이 모두 비활성이다', async (name) => {
    const rows = [
      { id: 't1', name: '첫째', slug: 'a', is_active: true, created_at: null, active_admin_count: 1 },
      { id: 't2', name: '둘째', slug: 'b', is_active: true, created_at: null, active_admin_count: 1 },
    ]
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) =>
      init?.method && init.method !== 'GET' ? new Promise(() => {}) : Promise.resolve(reply(200, rows))) as unknown as typeof fetch
    render(<OperatorTenants />)
    const row = (await screen.findByText('첫째')).closest('tr')!

    await userEvent.click(within(row).getByRole('button', { name: new RegExp(`${name}$`) }))
    if (name !== '관리자 초대 링크 만들기') await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }))

    within(row).getAllByRole('button').forEach((b) => expect(b).toBeDisabled())
    within(screen.getByText('둘째').closest('tr')!).getAllByRole('button').forEach((b) => expect(b).toBeEnabled())
  })
})
