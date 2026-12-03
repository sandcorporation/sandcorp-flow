import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as opApi from '../api'

vi.mock('../generated/endpoints/tenant/tenant', () => ({
  appsTenantsApiGetTrial: vi.fn().mockResolvedValue({ data: { state: 'trial', remaining: 180, limit: 200 } }),
}))

vi.mock('../api', () => ({
  tenantUsage: vi.fn().mockResolvedValue({
    total_tokens: 42, cost_usd: '0.012300', unpriced_models: ['mystery-model'], unpriced_requests: 2,
    by_call_type: [
      { call_type: 'chat', input_tokens: 10, output_tokens: 5, total_tokens: 15, request_count: 1, cost_usd: '0.012300', unpriced_models: ['mystery-model'], unpriced_requests: 2 },
      { call_type: 'embedding', input_tokens: 27, output_tokens: 0, total_tokens: 27, request_count: 3, cost_usd: '0.000000', unpriced_models: [], unpriced_requests: 0 },
    ],
    daily: [{ date: '2026-06-24', total_tokens: 30, cost_usd: '0.012300', has_unpriced: true }, { date: '2026-06-25', total_tokens: 12, cost_usd: '0.000000', has_unpriced: false }],
  }),
  operatorUsage: vi.fn().mockResolvedValue({
    total_tokens: 99, cost_usd: '1.500000', unpriced_models: [], unpriced_requests: 0,
    by_tenant: [{ tenant_id: 't1', tenant_name: 'Acme', total_tokens: 99, request_count: 4, cost_usd: '1.500000', unpriced_models: [], unpriced_requests: 0 }],
    daily: [{ date: '2026-06-24', total_tokens: 99, cost_usd: '1.500000', has_unpriced: false }],
  }),
}))

import * as tenantApi from '../generated/endpoints/tenant/tenant'
import TenantUsageTab from './TenantUsageTab'
import OperatorUsageTab from './OperatorUsageTab'

describe('TenantUsageTab', () => {
  it('사용량 화면은 머리 띠가 이미 보이는 「남은 무료 대화」를 되풀이하지 않는다(#608)', async () => {
    render(<TenantUsageTab />)
    await screen.findByTestId('usage-total')
    expect(screen.queryByTestId('remaining-free')).toBeNull()
    expect(document.body.textContent).not.toMatch(/남은 무료 대화/)
  })

  it('총 토큰과 유형별 행을 렌더한다', async () => {
    render(<TenantUsageTab />)
    expect(await screen.findByTestId('usage-total')).toHaveTextContent('42')
    expect(screen.getByText('대화')).toBeInTheDocument()
    expect(screen.getByText('문서 색인')).toBeInTheDocument()
    expect(screen.getAllByTestId('usage-row')).toHaveLength(2)
  })

  it('총 사용량은 단위가 붙는다 — 「AI 호출 N번」, 토큰은 풀이 툴팁이 붙은 부가 값(#542)', async () => {
    render(<TenantUsageTab />)
    await screen.findByTestId('usage-total')
    expect(screen.getByText(/^AI 호출 \d+번$/)).toBeInTheDocument()
    expect(screen.getAllByTitle('AI가 읽고 쓴 글의 양을 세는 단위').length).toBeGreaterThan(0)
  })

  it('기간 단추는 눌림 상태를 알리고 Space 로 바꾸면 따라간다(#573)', async () => {
    render(<TenantUsageTab />)
    await screen.findByTestId('usage-total')
    const group = screen.getByRole('group', { name: '기간' })
    expect(within(group).getByRole('button', { name: '30일', pressed: true })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '7일', pressed: false })).toBeInTheDocument()
    within(group).getByRole('button', { name: '7일' }).focus()
    await userEvent.keyboard(' ')
    expect(await within(group).findByRole('button', { name: '7일', pressed: true })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: '30일', pressed: false })).toBeInTheDocument()
  })

  it('그래프는 낭독에서 빼고(표가 같은 값을 준다) 호출 수는 「번」으로 쓴다(#573)', async () => {
    const { container } = render(<TenantUsageTab />)
    await screen.findByTestId('usage-total')
    expect(container.querySelectorAll('.recharts-responsive-container').length).toBeGreaterThan(0)
    container.querySelectorAll('.recharts-responsive-container').forEach(c => expect(c.closest('[aria-hidden="true"]')).not.toBeNull())
    expect(screen.getByTestId('usage-cost-unknown')).toHaveTextContent('호출 2번')
    expect(document.body.textContent).not.toMatch(/호출 \d+건/)
  })

  it('호출 유형 이름과 합계 이름은 풀어 쓴다 — embedding·extraction·총 사용 토큰이 보이지 않는다(#500)', async () => {
    const { container } = render(<TenantUsageTab />)
    await screen.findByTestId('usage-total')
    expect(screen.getByText('총 사용량')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/embedding|extraction|총 사용 토큰/)
  })

  it('비용 합계·유형별·일별 비용을 보이고, 단가 모름 모델이 있으면 단가 모르는 호출 제외을 알리고 모델 이름은 툴팁이다(#542)', async () => {
    render(<TenantUsageTab />)
    expect(await screen.findByTestId('usage-cost')).toHaveTextContent('$0.0123')
    expect(screen.getByTestId('usage-cost-unknown')).toHaveTextContent('단가 모르는 호출 제외')
    expect(screen.getByTestId('usage-cost-unknown')).not.toHaveTextContent('mystery-model')
    expect(screen.getByTestId('usage-cost-unknown')).toHaveAttribute('title', '단가를 모르는 모델: mystery-model')
    expect(screen.getAllByTestId('usage-row')[0]).toHaveTextContent('단가 모르는 호출 제외')
    expect(document.body.textContent).not.toMatch(/단가 모름/)
    const days = screen.getAllByTestId('daily-cost-row')
    expect(days).toHaveLength(2)
    expect(days[0]).toHaveTextContent('2026-06-24')
    expect(days[0]).toHaveTextContent('$0.0123')
    expect(days[0]).toHaveTextContent('단가 모르는 호출 제외')
    expect(days[1]).not.toHaveTextContent('단가 모르는 호출 제외')
  })
})

describe('OperatorUsageTab', () => {
  it('전체 총 토큰과 조직별 행을 렌더한다', async () => {
    render(<OperatorUsageTab />)
    expect(await screen.findByTestId('usage-total')).toHaveTextContent('99')
    expect(screen.getByText('Acme')).toBeInTheDocument()
    expect(screen.getAllByTestId('tenant-row')).toHaveLength(1)
  })

  it('전체 비용 합계·조직별·일별 비용을 보인다(모르는 모델이 없으면 알림 없음)', async () => {
    render(<OperatorUsageTab />)
    expect(await screen.findByTestId('usage-cost')).toHaveTextContent('$1.5000')
    expect(screen.queryByTestId('usage-cost-unknown')).toBeNull()
    expect(screen.getByTestId('tenant-row')).toHaveTextContent('$1.5000')
    expect(screen.getByTestId('daily-cost-row')).toHaveTextContent('$1.5000')
  })

  it('기간 단추는 눌림 상태를 알리고, 조직 이름 뒤 구분 표시(#id)는 낭독에서 뺀다(#573)', async () => {
    vi.mocked(opApi.operatorUsage).mockResolvedValueOnce({
      total_tokens: 99, cost_usd: '1.500000', unpriced_models: [], unpriced_requests: 0,
      by_tenant: [
        { tenant_id: 'aaaaaaaa-0000', tenant_name: 'Acme', total_tokens: 90, request_count: 3, cost_usd: '1.000000', unpriced_models: [], unpriced_requests: 0 },
        { tenant_id: 'bbbbbbbb-0000', tenant_name: 'Acme', total_tokens: 9, request_count: 1, cost_usd: '0.500000', unpriced_models: [], unpriced_requests: 0 },
      ],
      daily: [],
    } as never)
    render(<OperatorUsageTab />)
    const row = (await screen.findAllByTestId('tenant-row'))[0]
    const mark = row.querySelector('[aria-hidden="true"]') // 같은 이름 조직이 있을 때만 id 표시가 붙는다(#608)
    expect(mark).not.toBeNull()
    expect(mark!.textContent).toMatch(/^#/)
    const group = screen.getByRole('group', { name: '기간' })
    expect(within(group).getByRole('button', { name: '30일', pressed: true })).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('button', { name: '90일' }))
    expect(await within(group).findByRole('button', { name: '90일', pressed: true })).toBeInTheDocument()
  })
})
