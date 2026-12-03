import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Landing from './Landing'
import { SERVICE_FEE, TEST_CHAT_DEDUCT_TIP, TRY_TURNS, TRIAL_TURNS } from './pricing'
import { WIDGET_PREVIEW_ALT } from './WidgetPreview'

describe('Landing (흐름 챗봇 소개)', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark', 'light')
    localStorage.clear()
  })

  it('머리 brand 에 Flow 아이콘이 붙고 글자 이름은 그대로다 (#142)', () => {
    const { container } = render(<Landing />)
    const brand = container.querySelector('a.brand')!
    expect(brand.querySelector('img[src$="flow/icon.svg"]')).not.toBeNull()
    expect(brand).toHaveTextContent('Sandcorp Flow')
  })

  it('한 줄 소개 제목이 「흐름으로 만드는 상담 챗봇」이다', () => {
    render(<Landing />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('흐름으로 만드는 상담 챗봇')
  })

  it('체험 CTA가 짧은 주소 /try 를 가리킨다', () => {
    render(<Landing />)
    expect(screen.getByRole('link', { name: '체험해 보기' })).toHaveAttribute('href', '/try')
  })

  it('템플릿별 체험 링크가 ?template= 짧은 이름을 건다', () => {
    render(<Landing />)
    const sec = screen.getByRole('region', { name: '템플릿으로 바로 체험' })
    const hrefs = within(sec).getAllByRole('link').map(a => a.getAttribute('href'))
    expect(hrefs).toEqual([
      '/try?template=home',
      '/try?template=shop',
      '/try?template=academy',
    ])
  })

  it('「내 조직」이 먼저·크게, 「운영자」는 그 아래 작은 보조 줄이고, 둘 다 제목만이다 (#469·#613)', () => {
    render(<Landing />)
    const sec = screen.getByRole('region', { name: '로그인' })
    const org = within(sec).getByRole('link', { name: '내 조직' })
    const op = within(sec).getByRole('link', { name: '운영자' })
    expect(org).toHaveAttribute('href', '/admin-ui/tenant')
    expect(op).toHaveAttribute('href', '/admin-ui/operator')
    // 문서 순서: 조직 로그인이 먼저, 운영자 로그인이 뒤
    expect(org.compareDocumentPosition(op) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 조직 로그인은 큰 링크 줄(.row-main), 운영자 로그인은 줄이 아닌 작은 보조 줄(.login-sub)
    expect(org).toHaveClass('row-main')
    expect(op.closest('.login-sub')).not.toBeNull()
    expect(op).not.toHaveClass('row')
    expect(within(sec).queryByText(/테넌트/)).toBeNull()
  })

  it('화면이 자기를 설명하는 문장이 없다 — 체험 길은 단추와 요금 칸이다 (#580)', () => {
    const { container } = render(<Landing />)
    const main = container.querySelector('main')!.textContent ?? ''
    expect(main).not.toContain('가입 없이 템플릿을 고쳐 보고')
    expect(main).not.toContain('고친 흐름이 마음에 들면')
  })

  it('손님은 「손님」, 흐름 단계 이름은 어드민 편집기와 같은 「지식 검색」이다 (#580)', () => {
    const { container } = render(<Landing />)
    const main = container.querySelector('main')!.textContent ?? ''
    expect(main).not.toContain('방문자')
    expect(main).toContain('손님이 원하면 상담원에게')
    expect(main).not.toContain('문서 검색')
    expect(main).toContain('지식 검색·AI 답변')
  })

  it('요금 칸이 이용료·체험·무료 대화 수와 키 안내를 값으로 말하고 차감 안내를 연다 (#470·#510·#551)', async () => {
    render(<Landing />)
    const region = screen.getByRole('region', { name: '요금' })
    expect(region).toHaveTextContent(`서비스 이용료${SERVICE_FEE}`)
    expect(region).toHaveTextContent(`가입 전 체험${TRY_TURNS}번`)
    expect(region).toHaveTextContent(`무료 AI 대화${TRIAL_TURNS}번(가입 때 한 번)`)
    expect(region).toHaveTextContent('AI 모델 키(OpenAI 등)')
    expect(region).toHaveTextContent('사용료는 공급자에 직접')
    expect(region).not.toHaveTextContent(/준비 중/)
    const tip = within(region).getByText(TEST_CHAT_DEDUCT_TIP)
    expect(tip).not.toBeVisible()
    await userEvent.click(within(region).getByLabelText('무료 AI 대화 차감 안내'))
    expect(tip).toBeVisible()
  })

  it('실제 있는 기능만 쉬운 말로 소개한다 (#510)', () => {
    render(<Landing />)
    const sec = screen.getByRole('region', { name: '기능' })
    for (const t of ['흐름 편집기', '시험 대화', '답한 이유 보기', '주문 조회 같은 바깥 연결', '지식으로 답하기', '사람에게 넘기기·금지 표현 막기']) {
      expect(within(sec).getByRole('heading', { name: t })).toBeInTheDocument()
    }
  })

  it('기능 카드에 F-0n 번호가 없고 옛 낱말(노드·턴·HTTP·가드레일·판단 기록)이 없다 (#510)', () => {
    const { container } = render(<Landing />)
    const main = container.querySelector('main')!.textContent ?? ''
    expect(main).not.toMatch(/F-0\d/)
    expect(main).not.toMatch(/노드|한 턴|HTTP|가드레일|판단 기록|HITL/)
    expect(container.querySelector('.cell .code')).toBeNull()
  })

  it('손님이 보는 챗봇 모습 그림이 alt 와 함께 있다 (#510)', () => {
    render(<Landing />)
    const pic = screen.getByRole('img', { name: WIDGET_PREVIEW_ALT })
    expect(pic).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: '손님이 보는 모습' })).getByRole('img')).toBe(pic)
  })

  it('문의는 샌드코프 홈 문의 링크 하나뿐이고 이메일·전화 링크가 없다', () => {
    const { container } = render(<Landing />)
    const inq = screen.getByRole('link', { name: /도입이 궁금하면 문의/ })
    expect(inq).toHaveAttribute('href', 'https://sandcorp.co.kr/#home-inquiry')
    expect(container.querySelectorAll('a[href^="mailto:"], a[href^="tel:"]')).toHaveLength(0)
    // 본문(main)에는 이메일 글자도 없다. 푸터의 사업자 표시(법적 의무)는 별개.
    expect(container.querySelector('main')!.textContent).not.toMatch(/\S+@\S+\.\S+/)
  })

  it('템플릿 이름이 체험에서 열리는 흐름 이름과 같고 설명 문장이 없다 (#550)', () => {
    const { container } = render(<Landing />)
    const sec = screen.getByRole('region', { name: '템플릿으로 바로 체험' })
    const titles = within(sec).getAllByRole('link').map(a => a.querySelector('.row-title')!.textContent)
    expect(titles).toEqual(['Sandcorp 홈 상담 에이전트', '쇼핑몰 배송·반품 상담', '학원 수강 상담·레벨 테스트 예약'])
    const main = container.querySelector('main')!.textContent ?? ''
    expect(main).not.toContain('골라서 열면 그 흐름이')
    expect(main).not.toContain('손님은 이런 챗봇과 대화합니다')
    expect(main).not.toContain('쇼핑몰 고객 지원')
  })

  it('옛 챗 데모·지식그래프 데모가 없다', () => {
    const { container } = render(<Landing />)
    expect(container.querySelector('[data-testid="hero-demo"]')).toBeNull()
    expect(screen.queryByText(/노드를 눌러/)).toBeNull()
  })

  it('「다크 테마」 단추가 눌림 상태를 따르며 .dark 를 토글하고 기억한다 (#613)', () => {
    render(<Landing />)
    const btn = screen.getByRole('button', { name: '다크 테마' })
    expect(btn).toHaveTextContent('다크') // 접근 이름은 보이는 글을 담는다
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-pressed', 'true')
    expect(btn).toHaveTextContent('다크')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem('admin_theme')).toBe('dark')
    fireEvent.click(btn)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(localStorage.getItem('admin_theme')).toBe('light')
  })
})
