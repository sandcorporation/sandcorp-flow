import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as api from '../api'
import TenantLogin from './TenantLogin'

vi.mock('../api')

function at(search: string) {
  window.history.replaceState(null, '', `/admin-ui/tenant${search}`)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.memberLoginUrl).mockReturnValue('/api/auth/authorize/member')
})
afterEach(() => at(''))

describe('TenantLogin — sandcorp-auth 고객 로그인 (#40)', () => {
  it('비밀번호 폼 없이 sandcorp-auth 로그인으로 보낸다', () => {
    at('')
    render(<TenantLogin onLogin={vi.fn()} />)

    expect(screen.getByRole('link', { name: 'sandcorp 계정으로 로그인' })).toHaveAttribute('href', '/api/auth/authorize/member')
    expect(screen.queryByPlaceholderText('비밀번호')).toBeNull()
    expect(screen.queryByText('새 조직 만들기')).toBeNull()
  })

  it('만료된 초대 링크로 돌아오면 안내한다', () => {
    at('?login_error=invite_expired')
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(screen.getByText('초대 링크가 만료되었습니다. 관리자에게 새 링크를 받으세요.')).toBeInTheDocument()
  })

  it('속한 조직이 없으면 조직 만들기 폼을 보여 준다(초대 안내도 함께)', async () => {
    at('?onboarding=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [] })
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(await screen.findByText(/김모래님, 아직 속한 조직이 없습니다/)).toBeInTheDocument()
    expect(screen.getByText(/관리자에게 초대 링크를 받아 합류하세요/)).toBeInTheDocument()
    expect(screen.getByLabelText('조직 이름')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '내 계정' })).toHaveAttribute('href', 'https://auth.sandcorp.co.kr/account')
  })

  it('조직 이름을 넣으면 공개 주소를 제안하고, 만들면 그 사람으로 세션을 연다', async () => {
    at('?onboarding=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [] })
    vi.mocked(api.createOrganization).mockResolvedValue({ tenant_id: 't1', tenant_name: '모래 상회', access_token: 'a' })
    const onLogin = vi.fn()
    render(<TenantLogin onLogin={onLogin} />)
    await screen.findByText(/김모래님/)

    await userEvent.type(screen.getByLabelText('조직 이름'), ' 모래 상회! ')
    expect(screen.getByLabelText('공개 주소')).toHaveValue('morae-sanghoe')
    await userEvent.click(screen.getByRole('button', { name: '조직 만들기' }))

    expect(api.createOrganization).toHaveBeenCalledWith('모래 상회!', 'morae-sanghoe')
    expect(onLogin).toHaveBeenCalledWith('김모래', { created: true })
  })

  it('직접 고친 공개 주소는 이름을 바꿔도 덮어쓰지 않는다', async () => {
    at('?onboarding=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: 'a@b.c', tenants: [] })
    render(<TenantLogin onLogin={vi.fn()} />)
    await userEvent.type(screen.getByLabelText('공개 주소'), 'my-shop')
    await userEvent.type(screen.getByLabelText('조직 이름'), '가게')
    expect(screen.getByLabelText('공개 주소')).toHaveValue('my-shop')
  })

  it('중복·형식 거절이면 서버 문구를 보여 주고 머문다', async () => {
    at('?onboarding=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: null, tenants: [] })
    vi.mocked(api.createOrganization).mockRejectedValue(Object.assign(new Error('이미 쓰는 주소예요.'), { reason: 'slug_taken' }))
    const onLogin = vi.fn()
    render(<TenantLogin onLogin={onLogin} />)
    await userEvent.type(screen.getByLabelText('조직 이름'), '가게')
    await userEvent.click(screen.getByRole('button', { name: '조직 만들기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('이미 쓰는 주소예요.')
    expect(onLogin).not.toHaveBeenCalled()
  })

  it('온보딩 표가 만료되면 다시 로그인하게 한다', async () => {
    at('?onboarding=1')
    vi.mocked(api.memberTenants).mockRejectedValue(new Error('401'))
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(await screen.findByText('로그인이 만료되었습니다. 다시 로그인하세요.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'sandcorp 계정으로 로그인' })).toHaveAttribute('href', '/api/auth/authorize/member')
  })

  it.each([
    ['owner', /대표 계정은 고객 화면에 들어올 수 없습니다/],
    ['invite_used', /이미 사용된 초대 링크/],
    ['invite_revoked', /관리자가 취소한 초대입니다\. 새 링크를 받으세요/],
    ['invite_invalid', /유효하지 않은 초대 링크/],
    ['denied', /취소했습니다/],
    ['nonsense', /로그인하지 못했습니다/],
  ])('로그인 실패 사유 %s는 사유별 문구와 다시 로그인 버튼을 보여 준다', (reason, text) => {
    at(`?login_error=${reason}`)
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(screen.getByRole('link', { name: '다시 로그인' })).toHaveAttribute('href', '/api/auth/authorize/member')
  })

  it('조직 선택 중 티켓이 만료되면 다시 로그인하게 한다', async () => {
    at('?select_tenant=1')
    vi.mocked(api.memberTenants).mockRejectedValue(new Error('401'))
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(await screen.findByText('로그인이 만료되었습니다. 다시 로그인하세요.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'sandcorp 계정으로 로그인' })).toBeInTheDocument()
  })

  it('조직이 여럿이면 골라서 들어간다', async () => {
    at('?select_tenant=1')
    vi.mocked(api.memberTenants).mockResolvedValue({
      name: '김고객', email: null,
      tenants: [
        { tenant_id: 't1', tenant_name: 'Alpha', role: 'admin' },
        { tenant_id: 't2', tenant_name: 'Beta', role: 'member' },
      ],
    })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 't' })
    const onLogin = vi.fn()
    render(<TenantLogin onLogin={onLogin} />)

    expect(await screen.findByText(/김고객님, 들어갈 조직을 고르세요/)).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: /Beta/ }))

    expect(api.selectTenant).toHaveBeenCalledWith('t2')
    expect(onLogin).toHaveBeenCalledWith('김고객')
  })

  it('머리띠의 조직 구분 표식은 같은 이름의 조직이 있을 때만 켜진다(#608)', async () => {
    at('?select_tenant=1')
    const tenants = [
      { tenant_id: 'aaaaaaaa-1', tenant_name: '모래상회', role: 'admin' },
      { tenant_id: 'bbbbbbbb-2', tenant_name: '모래상회', role: 'admin' },
      { tenant_id: 'cccccccc-3', tenant_name: '바다상점', role: 'member' },
    ]
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김고객', email: null, tenants })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 't' })
    sessionStorage.removeItem('flow:many-tenants')
    render(<TenantLogin onLogin={vi.fn()} />)
    const buttons = await screen.findAllByRole('button', { name: /모래상회|바다상점/ })
    expect(buttons[0]).toHaveTextContent('#aaaaaaaa') // 같은 이름은 id 로 가르고
    expect(buttons.find((b) => /바다상점/.test(b.textContent ?? ''))).not.toHaveTextContent('#') // 이름이 다르면 id 표시가 없다
    await userEvent.click(buttons.find((b) => /바다상점/.test(b.textContent ?? ''))!)
    expect(sessionStorage.getItem('flow:many-tenants')).toBe('') // 고른 조직과 이름이 같은 조직이 없다
  })

  it('마지막으로 들어간 조직이 맨 위에 놓이고 초점을 받는다(#578)', async () => {
    at('?select_tenant=1')
    localStorage.setItem('flow:last-tenant', 't2')
    vi.mocked(api.memberTenants).mockResolvedValue({
      name: '김고객', email: null,
      tenants: [
        { tenant_id: 't1', tenant_name: 'Alpha', role: 'admin' },
        { tenant_id: 't2', tenant_name: 'Beta', role: 'member' },
      ],
    })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 't' })
    render(<TenantLogin onLogin={vi.fn()} />)
    const buttons = await screen.findAllByRole('button', { name: /Alpha|Beta/ })
    expect(buttons.map((b) => b.textContent)).toEqual([expect.stringContaining('Beta'), expect.stringContaining('Alpha')])
    expect(buttons[0]).toHaveFocus()
    await userEvent.click(buttons[1])
    expect(localStorage.getItem('flow:last-tenant')).toBe('t1') // 다음엔 이 조직이 먼저다
  })

  it('이름이 같은 조직은 공개 주소로 구분해 고른다(#402)', async () => {
    at('?select_tenant=1')
    vi.mocked(api.memberTenants).mockResolvedValue({
      name: '김고객', email: null,
      tenants: [
        { tenant_id: 't1', tenant_name: '모래상회', tenant_slug: 'morae-a', role: 'admin' },
        { tenant_id: 't2', tenant_name: '모래상회', tenant_slug: 'morae-b', role: 'member' },
      ],
    })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 't' })
    render(<TenantLogin onLogin={vi.fn()} />)

    await userEvent.click(await screen.findByRole('button', { name: /morae-b/ }))

    expect(api.selectTenant).toHaveBeenCalledWith('t2')
  })

  it('slug 없는 같은 이름 조직은 짧은 식별자로 구분해 고른다(#402)', async () => {
    at('?select_tenant=1')
    vi.mocked(api.memberTenants).mockResolvedValue({
      name: '김고객', email: null,
      tenants: [
        { tenant_id: '1a2b3c4d-0000-4000-8000-000000000001', tenant_name: '모래상회', tenant_slug: null, role: 'admin' },
        { tenant_id: '9f8e7d6c-0000-4000-8000-000000000002', tenant_name: '모래상회', tenant_slug: null, role: 'admin' },
      ],
    })
    vi.mocked(api.selectTenant).mockResolvedValue({ access_token: 't' })
    render(<TenantLogin onLogin={vi.fn()} />)

    expect(await screen.findByRole('button', { name: /#1a2b3c4d/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /#9f8e7d6c/ }))

    expect(api.selectTenant).toHaveBeenCalledWith('9f8e7d6c-0000-4000-8000-000000000002')
  })
})

describe('TenantLogin — 정지 사유·일시 오류·제목·링크 이름(#544)', () => {
  it('조직이 정지됐으면 사유 문구가 나오고, 「대표」(운영자를 부르는 안쪽 말) 없이 서비스 운영팀으로 안내한다', () => {
    at('?login_error=tenant_suspended')
    render(<TenantLogin onLogin={vi.fn()} />)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('조직이 정지되어 로그인할 수 없습니다. 서비스 운영팀에 문의하세요.')
    expect(alert.textContent).not.toMatch(/대표|로그인하지 못했습니다/)
  })

  it('조직 고르기가 서버 오류(503)면 권한 거절이 아니라 잠시 뒤 다시 시도하라고 말한다', async () => {
    at('?select_tenant=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: '김모래', email: null, tenants: [{ tenant_id: 't1', tenant_name: '모래상회', role: 'admin' }] })
    const { HttpError } = await import('../mutator')
    vi.mocked(api.selectTenant).mockRejectedValue(new HttpError(503, '/x'))
    render(<TenantLogin onLogin={vi.fn()} />)
    await userEvent.click(await screen.findByRole('button', { name: /모래상회/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('잠시 뒤 다시 시도하세요')
    expect(alert.textContent).not.toMatch(/들어갈 수 없습니다/)

    vi.mocked(api.selectTenant).mockRejectedValue(new HttpError(403, '/x'))
    await userEvent.click(screen.getByRole('button', { name: /모래상회/ }))
    expect(await screen.findByText('이 조직에 들어갈 수 없습니다.')).toBeInTheDocument()
  })

  it.each([
    ['', '로그인'], ['?onboarding=1', '시작하기'], ['?login_error=owner', '로그인할 수 없습니다'],
  ])('첫 제목은 h1 이다(%s)', async (search, title) => {
    at(search)
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: null, tenants: [] })
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  })

  it('조직 선택도 h1 이고, 운영자 쪽 링크는 「여기」가 아니라 「운영자 로그인」이다', async () => {
    at('?select_tenant=1')
    vi.mocked(api.memberTenants).mockResolvedValue({ name: null, email: null, tenants: [{ tenant_id: 't1', tenant_name: '모래상회', role: 'admin' }] })
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(await screen.findByRole('heading', { level: 1, name: '조직 선택' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '운영자 로그인' })).toHaveAttribute('href', '/admin-ui/operator')
    expect(screen.queryByRole('link', { name: '여기' })).toBeNull()
  })

  it('초대 링크 안내는 설명 문장이 아니라 ⓘ 툴팁이다', () => {
    at('')
    render(<TenantLogin onLogin={vi.fn()} />)
    expect(screen.queryByText(/sandcorp 계정으로 로그인합니다/)).toBeNull()
    expect(screen.getByRole('button', { name: '초대받았다면' })).toHaveAccessibleDescription(/그 링크를 열어 로그인하세요/)
  })
})
