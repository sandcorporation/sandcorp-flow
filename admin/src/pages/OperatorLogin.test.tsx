import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import * as api from '../api'
import OperatorLogin from './OperatorLogin'

vi.mock('../api')

beforeEach(() => { vi.clearAllMocks() })

function arriveAt(path: string) {
  render(<MemoryRouter initialEntries={[path]}><OperatorLogin /></MemoryRouter>)
}

describe('OperatorLogin — sandcorp-auth 로그인 (#21)', () => {
  it('로그인 카드에 Flow 아이콘이 보인다 (#142)', () => {
    const { container } = render(<MemoryRouter initialEntries={['/operator']}><OperatorLogin /></MemoryRouter>)
    expect(container.querySelector('img[src$="flow/icon.svg"]')).not.toBeNull()
  })

  it('비밀번호 폼 없이 sandcorp 로그인 버튼만 보이고, 누르면 로그인을 시작한다', async () => {
    arriveAt('/operator')

    expect(screen.queryByPlaceholderText('비밀번호')).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('아이디')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'sandcorp 계정으로 로그인' }))

    expect(api.startOperatorLogin).toHaveBeenCalledTimes(1)
  })

  it('일반 사용자로 돌아온 콜백은 거절 화면을 보여 준다', () => {
    arriveAt('/operator?login_error=member')

    expect(screen.getByText('로그인할 수 없습니다')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('대표 계정으로만')
  })

  it('소셜로 들어온 대표 세션은 비밀번호·TOTP 로그인을 안내한다', () => {
    arriveAt('/operator?login_error=social')

    expect(screen.getByRole('alert')).toHaveTextContent('비밀번호와 2단계 인증')
  })

  it('admin 권한이 없는 대표 토큰은 권한 안내를 보여 준다', () => {
    arriveAt('/operator?login_error=admin')

    expect(screen.getByRole('alert')).toHaveTextContent('관리 권한')
  })

  it.each([
    ['state', '만료'],
    ['denied', '취소'],
    ['token', '확인하지 못했습니다'],
    ['config', '로그인 설정'],
    ['something-new', '다시 시도하세요'],
  ])('사유 %s를 사람이 읽을 말로 보여 준다', (reason, text) => {
    arriveAt(`/operator?login_error=${reason}`)

    expect(screen.getByRole('alert')).toHaveTextContent(text)
  })

  it('거절 문구에 인증 서비스 이름·내부 낱말이 없다', () => {
    for (const reason of ['member', 'social', 'admin', 'denied', 'state', 'exchange', 'token', 'config']) {
      const { unmount } = render(<MemoryRouter initialEntries={[`/operator?login_error=${reason}`]}><OperatorLogin /></MemoryRouter>)
      expect(screen.getByRole('alert').textContent).not.toMatch(/sandcorp-auth|Flow 리소스|admin 스코프|TOTP|AUTH_CLIENT|\(admin\)/)
      unmount()
    }
  })

  it('대표 계정이 아니라 거절된 경우의 첫 줄은 짧다', () => {
    arriveAt('/operator?login_error=denied')
    expect(screen.getByRole('alert').textContent!.split('.')[0]).toBe('대표 계정으로만 들어올 수 있어요')
  })

  it('거절 화면에서 다시 로그인을 시작할 수 있다', async () => {
    arriveAt('/operator?login_error=state')

    await userEvent.click(screen.getByRole('button', { name: '다시 로그인' }))

    expect(api.startOperatorLogin).toHaveBeenCalledTimes(1)
  })
})

describe('OperatorLogin — 제목·링크 이름(#544)', () => {
  it('첫 제목이 h1 이고 고객 쪽 링크는 「고객 로그인」이다(「여기」 없음)', () => {
    arriveAt('/operator')
    expect(screen.getByRole('heading', { level: 1, name: '운영자 로그인' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '고객 로그인' })).toHaveAttribute('href', '/admin-ui/tenant')
    expect(screen.queryByRole('link', { name: '여기' })).toBeNull()
  })

  it('거절 화면의 제목도 h1 이다', () => {
    arriveAt('/operator?login_error=member')
    expect(screen.getByRole('heading', { level: 1, name: '로그인할 수 없습니다' })).toBeInTheDocument()
  })
})
