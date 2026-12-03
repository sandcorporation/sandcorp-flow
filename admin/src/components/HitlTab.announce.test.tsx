// 사람 상담 화면의 낭독 알림(#658): 새 상담 요청·손님의 새 말·보내기 성공을 polite 줄 하나로 알린다.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'
import * as api from '../api'
import { flushAsync } from '../flushAsync'

vi.mock('../api')

const esc = (overrides: object = {}) => ({ id: 'e1', session_id: 's1', visitor_id: '김손님', trigger_type: 'ai', reason: '도움 요청', status: 'pending', created_at: '2026-06-22T00:00:00Z', ...overrides })
const sess = (overrides: object = {}) => ({ session_id: 's1', visitor_id: '김손님', active: true, created_at: '2026-06-22T00:00:00Z', last_activity: '2026-06-22T00:00:00Z', ...overrides })

let emit: (event: any) => void
const live = () => screen.getByTestId('hitl-live')

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.openEscalationStream).mockImplementation((onEvent: any) => { emit = onEvent; return { close: vi.fn() } })
  vi.mocked(api.getEscalationMessages).mockResolvedValue([{ id: 'm1', role: 'user', content: '배송이 언제 와요?' }] as any)
  vi.mocked(api.listSessions).mockResolvedValue([sess()] as any)
  vi.mocked(api.listEscalations).mockResolvedValue([esc()] as any)
  vi.mocked(api.listFlowOptions).mockResolvedValue([])
})

const renderHitl = async () => {
  render(<MemoryRouter initialEntries={['/tenant/hitl']}><HitlTab /></MemoryRouter>)
  await screen.findByText('배송이 언제 와요?')
}

describe('사람 상담 낭독(#658)', () => {
  it('처음 그릴 때는 아무것도 알리지 않고, polite 줄은 늘 있다', async () => {
    await renderHitl()
    expect(live()).toHaveAttribute('aria-live', 'polite')
    expect(live()).toHaveTextContent('')
  })

  it('대기 요청이 늘면 「새 상담 요청 N건」을 알린다', async () => {
    await renderHitl()
    vi.mocked(api.listEscalations).mockResolvedValue([esc(), esc({ id: 'e2', session_id: 's2' })] as any)
    await act(async () => { emit({ type: 'hitl_new' }); await flushAsync() })
    await waitFor(() => expect(live()).toHaveTextContent('새 상담 요청 1건'))
  })

  it('대기 수가 줄거나 그대로면 알리지 않는다', async () => {
    await renderHitl()
    vi.mocked(api.listEscalations).mockResolvedValue([esc({ status: 'claimed', claimed_by_me: true })] as any)
    await act(async () => { emit({ type: 'hitl_claimed' }); await flushAsync() })
    expect(live()).toHaveTextContent('')
  })

  it('카드에 손님의 새 말이 오면 「<손님> 새 말」을 알리고, 같은 말이 잇달아도 다시 알린다', async () => {
    await renderHitl()
    await act(async () => { emit({ type: 'visitor_message', session_id: 's1', message_id: 'm2', content: '급해요' }); await flushAsync() })
    await waitFor(() => expect(live()).toHaveTextContent('손님 김손님 새 말'))
    const first = within(live()).getByText('손님 김손님 새 말')
    await act(async () => { emit({ type: 'visitor_message', session_id: 's1', message_id: 'm3', content: '여보세요' }); await flushAsync() })
    // 같은 문장이라도 새 노드로 갈아 끼워야 낭독기가 다시 읽는다
    await waitFor(() => expect(within(live()).getByText('손님 김손님 새 말')).not.toBe(first))
  })

  it('답을 보내면 「보냈습니다」를 알린다', async () => {
    vi.mocked(api.listEscalations).mockResolvedValue([esc({ status: 'claimed', claimed_by_me: true })] as any)
    vi.mocked(api.sendEscalationMessage).mockResolvedValue({ ok: true, status: 200, messageId: 'a1' } as any)
    await renderHitl()
    await userEvent.type(screen.getByRole('textbox', { name: '손님에게 보낼 답' }), '내일 도착합니다')
    await userEvent.click(screen.getByRole('button', { name: '전송' }))
    await waitFor(() => expect(live()).toHaveTextContent('보냈습니다'))
  })
})
