import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import * as api from '../api'
import { HttpError } from '../mutator'
import TryClaimPage from './TryClaimPage'

// 「흐름 가져오기」(#42) 옮기기 화면: 고객 로그인 뒤(표 ticket) 테넌트를 고르거나 만들고 체험 사본을 옮긴다.
vi.mock('../api', async (orig) => {
  const real = await orig<typeof import('../api')>()
  return {
    ...real,
    memberTenants: vi.fn(), selectTenant: vi.fn(), createOrganization: vi.fn(), claimTryFlow: vi.fn(),
    trySessionTemplate: vi.fn(), claimLoginUrl: vi.fn(() => '/api/auth/authorize/member?then=try_claim'),
  }
})

const CLAIMED = { tenant_id: 't9', flow_id: 'f9', flow_name: '쇼핑몰 배송·반품 상담' }

function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}{l.search}</p> }
function renderClaim(onLogin = vi.fn()) {
  render(
    <MemoryRouter initialEntries={['/try/claim']}>
      <Where />
      <Routes>
        <Route path="/try/claim" element={<TryClaimPage onLogin={onLogin} />} />
        <Route path="/tenant/flows/:id" element={<p>편집기</p>} />
      </Routes>
    </MemoryRouter>,
  )
  return onLogin
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.trySessionTemplate).mockResolvedValue('shop_support')
  vi.mocked(api.claimTryFlow).mockResolvedValue(CLAIMED)
})

describe('TryClaimPage — 제목(#496)', () => {
  it('제목은 h1 이다', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [] })
    renderClaim()
    expect(await screen.findByRole('heading', { level: 1, name: '흐름 가져오기' })).toBeInTheDocument()
  })
})

describe('TryClaimPage — 초점(#571)', () => {
  it('시작 화면은 조직 이름 칸에 초점이 있다', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [] })
    renderClaim()
    const name = await screen.findByLabelText('조직 이름')
    await waitFor(() => expect(name).toHaveFocus())
  })
})

describe('TryClaimPage — 체험 사본 옮기기 (#42)', () => {
  it('Admin 조직이 없으면 이름만 받아 새 조직을 만들고 옮긴 뒤 그 편집기로 간다', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [{ tenant_id: 't1', tenant_name: '남의 가게', role: 'member' }] })
    vi.mocked(api.createOrganization).mockResolvedValue({ tenant_id: 't9', tenant_name: '모래 상회', access_token: 'a' })
    const onLogin = renderClaim()

    await userEvent.type(await screen.findByLabelText('조직 이름'), '모래 상회')
    expect(screen.queryByRole('radio')).toBeNull() // 고를 기존 테넌트가 없다(Member 뿐)
    await userEvent.click(screen.getByRole('button', { name: '만들고 흐름 옮기기' }))

    expect(api.createOrganization).toHaveBeenCalledWith('모래 상회', 'morae-sanghoe')
    expect(api.claimTryFlow).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('편집기')).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/tenant/flows/f9?claimed=1')
    expect(onLogin).toHaveBeenCalledWith('김모래')
  })

  it('Admin 조직이 있으면 「기존 조직에 추가」를 골라 그 조직으로 옮긴다(Member 조직은 고를 수 없다)', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({
      name: null, email: 'me@x.kr',
      tenants: [{ tenant_id: 't1', tenant_name: '내 가게', role: 'admin' }, { tenant_id: 't2', tenant_name: '남의 가게', role: 'member' }],
    })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 'a' })
    renderClaim()

    await userEvent.click(await screen.findByRole('radio', { name: '기존 조직에 추가' }))
    expect(screen.getByRole('radio', { name: /내 가게/ })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /남의 가게/ })).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: /내 가게/ }))
    await userEvent.click(screen.getByRole('button', { name: '이 조직으로 옮기기' }))

    expect(api.selectTenant).toHaveBeenCalledWith('t1')
    expect(api.createOrganization).not.toHaveBeenCalled()
    expect(await screen.findByText('편집기')).toBeInTheDocument()
  })

  it('slug 없는 같은 이름 조직은 짧은 식별자로 구분해 고른다(#402)', async () => {
    const row = (tenant_id: string) => ({ tenant_id, tenant_name: '내 가게', tenant_slug: null, role: 'admin' })
    vi.mocked(api.memberTenants).mockResolvedValue({
      name: null, email: null,
      tenants: [row('1a2b3c4d-0000-4000-8000-000000000001'), row('9f8e7d6c-0000-4000-8000-000000000002')],
    })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 'a' })
    renderClaim()

    await userEvent.click(await screen.findByRole('radio', { name: '기존 조직에 추가' }))
    expect(screen.getByRole('radio', { name: /#1a2b3c4d/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /#9f8e7d6c/ }))
    await userEvent.click(screen.getByRole('button', { name: '이 조직으로 옮기기' }))

    expect(api.selectTenant).toHaveBeenCalledWith('9f8e7d6c-0000-4000-8000-000000000002')
  })

  it('표가 없으면(로그인 안 됨·만료) 옮기기 로그인으로 보낸다', async () => {
    vi.mocked(api.memberTenants).mockRejectedValue(new Error('401'))
    renderClaim()
    expect(await screen.findByRole('link', { name: 'sandcorp 계정으로 로그인' })).toHaveAttribute('href', '/api/auth/authorize/member?then=try_claim')
  })

  it('체험 세션이 없으면(만료·이미 옮김) 조직을 만들기 전에 알리고 체험으로 돌려보낸다', async () => {
    vi.mocked(api.trySessionTemplate).mockResolvedValue(null)
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [] })
    renderClaim()
    expect(await screen.findByText(/옮길 체험이 없어요/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '템플릿 고르기' })).toHaveAttribute('href', '/try')
    expect(screen.queryByLabelText('조직 이름')).toBeNull()
  })

  it('체험 세션 조회가 실패하면(네트워크·5xx) 「옮길 체험이 없어요」가 아니라 오류 + 다시 시도', async () => {
    vi.mocked(api.trySessionTemplate).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [] })
    renderClaim()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('불러오지 못했습니다')
    expect(screen.queryByText(/옮길 체험이 없어요/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByLabelText('조직 이름')).toBeInTheDocument()
  })

  it('조직 고르기가 403·응답 없음으로 실패하면 원문(HTTP …·Failed to fetch) 대신 문구를 보인다(#474)', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: null, tenants: [{ tenant_id: 't1', tenant_name: '내 가게', role: 'admin' }] })
    vi.mocked(api.selectTenant).mockRejectedValueOnce(new HttpError(403, '/x')).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderClaim()
    await userEvent.click(await screen.findByLabelText('기존 조직에 추가'))
    await userEvent.click(screen.getByRole('button', { name: '이 조직으로 옮기기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('권한이 없습니다.')
    await userEvent.click(screen.getByRole('button', { name: '이 조직으로 옮기기' }))
    const alert = await screen.findByText(/연결을 확인하고 다시 시도하세요/)
    expect(alert.textContent).not.toMatch(/Failed to fetch|HTTP \d{3}/)
  })

  it('이름이 같은 조직 둘이 서로 다른 표시로 구분된다(#478)', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: null, tenants: [
      { tenant_id: 'aaaaaaaa-1111', tenant_name: '모래상회', tenant_slug: 'sand-a', role: 'admin' },
      { tenant_id: 'bbbbbbbb-2222', tenant_name: '모래상회', tenant_slug: null, role: 'admin' },
    ] })
    renderClaim()
    await userEvent.click(await screen.findByLabelText('기존 조직에 추가'))
    expect(screen.getByText('/sand-a')).toBeInTheDocument()
    expect(screen.getByText('#bbbbbbbb')).toBeInTheDocument()
  })

  it('옮기기가 거절되면 서버 문구를 보인다', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: null, tenants: [{ tenant_id: 't1', tenant_name: '내 가게', role: 'admin' }] })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 'a' })
    vi.mocked(api.claimTryFlow).mockRejectedValue(new api.ClaimError('체험 세션이 없거나 만료됐어요.', 'try_no_session'))
    renderClaim()
    await userEvent.click(await screen.findByRole('radio', { name: '기존 조직에 추가' }))
    await userEvent.click(screen.getByRole('button', { name: '이 조직으로 옮기기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('체험 세션이 없거나 만료됐어요.')
  })
})

describe('TryClaimPage — 옮기기 거절·다시 시도 뒤 초점(#659)', () => {
  const admin = { name: '김모래', email: null, tenants: [{ tenant_id: 't1', tenant_name: '모래상회', tenant_slug: 'morae', role: 'admin' }] }

  it('「이 조직으로 옮기기」가 거절되면 그 단추로 돌아온다', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue(admin)
    let reject: (e: Error) => void = () => {}
    vi.mocked(api.selectTenant).mockReturnValue(new Promise((_, r) => { reject = r }))
    renderClaim()
    await userEvent.click(await screen.findByRole('radio', { name: '기존 조직에 추가' }))
    const move = screen.getByRole('button', { name: '이 조직으로 옮기기' })
    move.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(move).toBeDisabled())
    const gone = document.body.appendChild(document.createElement('button')) // 브라우저처럼 비활성 단추에서 초점이 빠진다
    gone.focus(); gone.remove()
    reject(new HttpError(500, '/s'))
    await screen.findByRole('alert')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '이 조직으로 옮기기' })))
  })

  it('「다시 시도」 뒤에 옮길 체험이 없으면 제목에 있다', async () => {
    vi.mocked(api.memberTenants).mockResolvedValue(admin)
    vi.mocked(api.trySessionTemplate).mockRejectedValueOnce(new HttpError(500, '/s')).mockResolvedValue(null)
    renderClaim()
    const again = await screen.findByRole('button', { name: '다시 시도' })
    again.focus()
    await userEvent.keyboard('{Enter}')
    await screen.findByText(/옮길 체험이 없어요/)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })))
  })
})
