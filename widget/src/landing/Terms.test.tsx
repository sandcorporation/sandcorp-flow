import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import Terms from './Terms'
import Privacy from './Privacy'
import { PRICING_ROWS, SERVICE_FEE, TEST_CHAT_DEDUCT_TIP } from './pricing'

describe('Terms (이용약관) — 요금 조항 (#470)', () => {
  it('「요금」 조항이 공유 문구 그대로 있고, 분쟁 해결 조항이 그 뒤에 온다', () => {
    render(<Terms />)
    const fee = screen.getByRole('heading', { name: '제9조 (요금)' })
    for (const row of PRICING_ROWS) expect(fee.nextElementSibling).toHaveTextContent(`${row.label}: ${row.value}`)
    expect(fee.nextElementSibling).toHaveTextContent(`서비스 이용료: ${SERVICE_FEE}`)
    expect(fee.nextElementSibling).toHaveTextContent(TEST_CHAT_DEDUCT_TIP)
    const dispute = screen.getByRole('heading', { name: /^제10조 \(분쟁 해결/ })
    expect(fee.compareDocumentPosition(dispute) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('제1조 조사는 「가」다 (#510)', () => {
    render(<Terms />)
    const main = screen.getByRole('main')
    expect(main).toHaveTextContent('(이하 ‘회사’)가 제공하는')
    expect(main).not.toHaveTextContent('(이하 ‘회사’)이 제공하는')
  })

  it('요금 문구는 약속이 되는 예고(「종료 전에 알립니다」 등)를 담지 않는다', () => {
    render(<Terms />)
    expect(screen.getByRole('main')).not.toHaveTextContent(/베타 종료|유료 전환/)
  })
})

// 검토 여부는 사업 일정의 일이라 화면에 개발 메모를 두지 않는다(#615).
describe('약관·방침 머리 (#615)', () => {
  it.each([['약관', Terms], ['처리방침', Privacy]])('%s에 「표준 템플릿·법률 검토 권장」 문장이 없다', (_name, Page) => {
    const { container } = render(<Page />)
    expect(container.textContent).not.toMatch(/표준 템플릿|법률 전문가/)
  })
})
