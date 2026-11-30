import { render, screen, within } from '@testing-library/react'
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

    await userEvent.type(screen.getByPlaceholderText('고객사 이름'), '모래상회')
    await userEvent.click(screen.getByRole('button', { name: '추가' }))

    expect(await screen.findByText(/생성 완료/)).toBeInTheDocument()
    const body = screen.getAllByRole('rowgroup')[1]
    expect(await within(body).findAllByText('모래상회')).toHaveLength(2)
    expect(within(body).getAllByText(/^\/morae-/)).toHaveLength(1)
  })
})
