import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as api from '../api'
import TrialBanner from './TrialBanner'

vi.mock('../api')

function renderBanner() {
  return render(<MemoryRouter><TrialBanner /></MemoryRouter>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.currentAgentRole).mockReturnValue('admin')
})

describe('TrialBanner — 체험 한도 안내 (#41)', () => {
  it('체험 중이면 남은 대화를 알리고 관리자에게 키 넣는 곳을 잇는다', async () => {
    vi.mocked(api.getTrial).mockResolvedValue({ state: 'trial', remaining: 37, limit: 200 })
    renderBanner()
    expect(await screen.findByRole('status')).toHaveTextContent('남은 대화 37/200번')
    expect(screen.getByRole('link', { name: 'AI 모델 키 넣기' })).toHaveAttribute('href', '/tenant/config?section=ai')
  })

  it('다 썼으면 경고 배너로 AI 모델 키를 넣으라고 한다', async () => {
    vi.mocked(api.getTrial).mockResolvedValue({ state: 'exhausted', remaining: 0, limit: 200 })
    renderBanner()
    expect(await screen.findByRole('alert')).toHaveTextContent('체험 한도를 다 썼습니다 — 설정에서 AI 모델 키를 넣어 주세요')
  })

  it('플랫폼 키가 아직 없으면 준비되지 않았다고 알린다', async () => {
    vi.mocked(api.getTrial).mockResolvedValue({ state: 'unavailable', remaining: 200, limit: 200 })
    renderBanner()
    expect(await screen.findByRole('alert')).toHaveTextContent('플랫폼 체험이 준비되지 않았습니다')
  })

  it('팀원은 키 넣는 링크 대신 관리자에게 알리라고 본다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    vi.mocked(api.getTrial).mockResolvedValue({ state: 'exhausted', remaining: 0, limit: 200 })
    renderBanner()
    expect(await screen.findByText('AI 모델 키가 아직 없어요. 관리자에게 설정 > AI 모델에 키를 넣어 달라고 알려 주세요.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'AI 모델 키 넣기' })).toBeNull()
  })

  it.each(['trial', 'exhausted', 'unavailable'] as const)('%s: 키 이름은 「AI 모델 키」 하나다 — 「LLM 키」가 보이지 않는다', async (state) => {
    vi.mocked(api.getTrial).mockResolvedValue({ state, remaining: 3, limit: 200 })
    renderBanner()
    const banner = await screen.findByTestId('trial-banner')
    expect(banner.textContent).not.toMatch(/LLM/)
    expect(banner).toHaveTextContent('AI 모델 키')
  })

  it('팀원 안내는 줄바꿈된다 — 줄어들지 않는 칸(shrink-0)이 아니라 min-w-0 라 폰 폭에서 오른쪽으로 잘리지 않는다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    vi.mocked(api.getTrial).mockResolvedValue({ state: 'exhausted', remaining: 0, limit: 200 })
    renderBanner()
    const note = await screen.findByText(/AI 모델 키가 아직 없어요/)
    expect(note).toHaveClass('min-w-0')
    expect(note).not.toHaveClass('shrink-0')
    expect(screen.getByTestId('trial-banner')).toHaveClass('flex-wrap')
  })

  it.each(['byok', 'platform_default'] as const)('%s면 아무것도 보이지 않는다', async (state) => {
    vi.mocked(api.getTrial).mockResolvedValue({ state, remaining: 200, limit: 200 })
    const { container } = renderBanner()
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })
})
