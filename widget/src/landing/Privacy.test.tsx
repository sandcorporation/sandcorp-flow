import { describe, it, expect, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import Privacy from './Privacy'
import Terms from './Terms'

describe('Privacy (처리방침) — 보호책임자 전화 (#326)', () => {
  afterEach(() => { window.__FLOW_RUNTIME__ = undefined })

  it('실행 설정에 번호가 있으면 「· 전화: …」를 그린다', () => {
    window.__FLOW_RUNTIME__ = { landingTel: '02-0000-0000' }
    render(<Privacy />)
    expect(screen.getByText(/· 전화: 02-0000-0000/)).toBeInTheDocument()
  })

  it('비어 있으면 전화 조각을 그리지 않고 이메일은 남는다', () => {
    window.__FLOW_RUNTIME__ = { landingTel: '' }
    render(<Privacy />)
    expect(screen.queryByText(/전화:/)).toBeNull()
    expect(screen.getByText(/성명: .* · 이메일: /)).toBeInTheDocument()
  })
})

const ERRORS_DOC = 'https://sandcorporation.github.io/privacy-and-terms/errors/'

describe('Privacy (처리방침) — 서비스 오류 기록 (#312)', () => {
  it('수집 항목에 서비스 오류 기록(자동 수집)이 있다', () => {
    render(<Privacy />)
    expect(screen.getByText(/서비스 오류 기록\(자동 수집\)/)).toBeInTheDocument()
  })

  it('보관 90일 자동 삭제, 직접 운영 국내 서버, 위탁·제3자 제공·국외 이전 없음을 밝힌다', () => {
    const { container } = render(<Privacy />)
    const text = container.textContent ?? ''
    expect(text).toContain('90일')
    expect(text).toContain('자동으로 삭제')
    expect(text).toContain('직접 운영하는 국내 서버')
    expect(text).toContain('위탁·제3자 제공·국외 이전 없음')
  })

  it('지우는 것(쿠키·토큰·비밀번호·요청 본문)을 밝히고 호스트·IP는 싣지 않는다', () => {
    const { container } = render(<Privacy />)
    const text = container.textContent ?? ''
    for (const w of ['쿠키', '인증 헤더', '비밀번호', '요청 본문']) expect(text).toContain(w)
    expect(text).not.toMatch(/glitchtip|\d+\.\d+\.\d+\.\d+/i)
  })

  it('공통 문서 링크가 새 창이면 rel=noopener noreferrer 다', () => {
    render(<Privacy />)
    const a = screen.getByRole('link', { name: /서비스 오류 기록/ })
    expect(a).toHaveAttribute('href', ERRORS_DOC)
    expect(a).toHaveAttribute('target', '_blank')
    expect(a).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('개정 이력 한 줄이 처리방침의 변경 절에 있다', () => {
    render(<Privacy />)
    expect(screen.getByText(/개정 이력: 2026\. 11\. 7\. — 서비스 오류 기록 항목 추가/)).toBeInTheDocument()
  })

  it('가린 접속 IP를 밝히고 회원 식별 번호는 싣지 않는다', () => {
    const { container } = render(<Privacy />)
    const text = container.textContent ?? ''
    expect(text).toContain('접속 IP 주소(끝자리를 가려 저장')
    expect(text).toContain('IPv4는 마지막 8비트')
    expect(text).toContain('IPv6는 /64 이후')
    expect(text).not.toContain('회원 식별 번호')
    expect(screen.getByText(/개정 이력: 2026\. 11\. 7\. — 오류 기록에 가린 접속 IP 추가/)).toBeInTheDocument()
  })
})

describe('Privacy·Terms — 틀린 말·개발 낱말 (#550)', () => {
  it('비밀번호를 저장한다고 하지 않고, 지식그래프·Provider 낱말이 없다', () => {
    const { container } = render(<Privacy />)
    const text = container.textContent ?? ''
    expect(text).toContain('비밀번호는 저장하지 않습니다')
    expect(text).not.toMatch(/암호화 저장|지식그래프|Provider|임베딩/)
    expect(text).toContain('지식으로 답하기·검색')
    expect(text).toContain('AI 모델·문서 색인 공급자')
  })

  it('이용약관에 지식그래프가 없다', () => {
    const { container } = render(<Terms />)
    expect(container.textContent).not.toContain('지식그래프')
    expect(container.textContent).toContain('지식으로 답하기')
  })
})

describe('Privacy (처리방침) — 탈퇴 회원 이메일 해시 (#600)', () => {
  it('보유 기간 절에 목적·1년 보관 뒤 삭제를 밝히고 개정 이력을 남긴다', () => {
    render(<Privacy />)
    const heading = screen.getByRole('heading', { name: '3. 보유 및 이용 기간' })
    expect(heading.nextElementSibling?.nextElementSibling).toHaveTextContent('부정 이용 방지 목적으로 탈퇴 회원의 이메일 해시를 1년 보관한 뒤 삭제합니다.')
    expect(screen.getByText(/개정 이력: 2026\. 12\. 3\. — 탈퇴 회원 이메일 해시 보관 항목 추가/)).toBeInTheDocument()
  })
})

describe('Privacy (처리방침) — 낱말(#510)', () => {
  it('「상담원 연결(HITL)」·영어 괄호 낱말이 없다', () => {
    render(<Privacy />)
    const main = screen.getByRole('main')
    expect(main).toHaveTextContent('사람 상담 연결')
    expect(main).not.toHaveTextContent(/HITL|\(Visitor\)|\(Tenant\)/)
  })
})

describe('Privacy (처리방침) — 개정일 (#580)', () => {
  it('머리의 「최근 개정」은 개정 이력의 마지막 날짜다', () => {
    const { container } = render(<Privacy />)
    const history = [...container.querySelectorAll('main p')].map(p => p.textContent ?? '').filter(t => t.startsWith('개정 이력:'))
    const last = history[history.length - 1].match(/^개정 이력: (\d{4}\. \d{1,2}\. \d{1,2}\.)/)![1]
    expect(container.querySelector('.doc-meta')!.textContent).toBe(`시행일: 2026. 6. 24. (최근 개정: ${last})`)
  })
})
