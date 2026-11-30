import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'

// 로그인하지 않은 상태: 부팅 silent refresh 는 모두 401
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  document.title = 'Sandcorp Flow Admin'
  globalThis.fetch = vi.fn(async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => ({}), text: async () => '{}' })) as unknown as typeof fetch
})

describe('App — 없는 경로(#368)', () => {
  it.each(['/no-such-page', '/tenant/no-such', '/operator/no-such/deeper'])('%s 는 404 화면을 보인다', async (path) => {
    render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: '페이지를 찾을 수 없습니다' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '홈으로 가기' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: '로그인으로 가기' })).toHaveAttribute('href', '/tenant')
    expect(document.title).toBe('페이지를 찾을 수 없습니다 — Sandcorp Flow')
  })

  it('화면을 떠나면 문서 제목을 되돌린다', async () => {
    const { unmount } = render(<MemoryRouter initialEntries={['/no-such-page']}><App /></MemoryRouter>)
    await screen.findByRole('heading', { name: '페이지를 찾을 수 없습니다' })

    unmount()

    expect(document.title).toBe('Sandcorp Flow Admin')
  })
})
