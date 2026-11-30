import { render, screen } from '@testing-library/react'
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

describe('OperatorTenants — 이름 중복(#369 D7)', () => {
  it('대소문자만 다른 이름으로 만들면 409 문구를 보여 주고 목록은 그대로다', async () => {
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return reply(409, { detail: '이미 쓰는 조직 이름이에요.', reason: 'name_taken' })
      expect(url).toContain('/api/operator/tenants/')
      return reply(200, [{ id: 't1', name: 'rv-테넌트A', is_active: true, created_at: null, active_admin_count: 1 }])
    }) as unknown as typeof fetch
    render(<OperatorTenants />)
    expect(await screen.findByText('rv-테넌트A')).toBeInTheDocument()

    await userEvent.type(screen.getByPlaceholderText('고객사 이름'), 'RV-테넌트A')
    await userEvent.click(screen.getByRole('button', { name: '추가' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('이미 쓰는 조직 이름이에요.')
    expect(screen.queryByText(/생성 완료/)).toBeNull()
    expect(screen.getByRole('button', { name: '추가' })).toBeEnabled()
  })
})
