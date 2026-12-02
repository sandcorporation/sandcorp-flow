/** 상담 카드의 마지막 활동·정렬·강조, 수락/시작 설명(#467, #389·#390). fetch 경계만 대역이다. */
import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

const esc = (id: string, sessionId: string, status: string, createdMinutesAgo = 300) => ({
  id, session_id: sessionId, trigger_type: 'ai', reason: `사유 ${id}`, status, claimed_by_me: status === 'claimed', created_at: minutesAgo(createdMinutesAgo),
})
const sess = (sessionId: string, lastMinutesAgo: number) => ({
  session_id: sessionId, visitor_id: `v-${sessionId}`, is_hitl: true, escalation_status: '', active: false,
  created_at: minutesAgo(400), last_activity: minutesAgo(lastMinutesAgo),
})

let escalations: unknown[] = []
let sessions: unknown[] = []
beforeEach(() => {
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations/')) return json(escalations)
    if (url.includes('/sessions/')) return json(sessions)
    return json([])
  }))
})
afterEach(() => vi.unstubAllGlobals())

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)
const cards = () => screen.getAllByText(/^사유 /)

describe('상담 카드 마지막 활동(#467)', () => {
  it('세션의 마지막 활동 시각을 「N분 전」으로 보인다', async () => {
    escalations = [esc('e1', 's1', 'claimed')]
    sessions = [sess('s1', 7)]
    renderConsole()
    expect(await screen.findByText('마지막 활동 7분 전')).toBeInTheDocument()
  })

  it('세션 시각이 없으면 상담이 생긴 때로 보인다', async () => {
    escalations = [esc('e1', 's-none', 'pending', 125)]
    sessions = []
    renderConsole()
    expect(await screen.findByText('마지막 활동 2시간 전')).toBeInTheDocument()
  })

  it('오래 조용한 카드가 위에 온다', async () => {
    escalations = [esc('e-new', 's-new', 'claimed'), esc('e-old', 's-old', 'pending'), esc('e-mid', 's-mid', 'claimed')]
    sessions = [sess('s-new', 2), sess('s-old', 200), sess('s-mid', 40)]
    renderConsole()
    await screen.findAllByText(/^사유 /)
    expect(cards().map(c => c.textContent)).toEqual(['사유 e-old', '사유 e-mid', '사유 e-new'])
  })

  it('진행 중 카드가 30분 넘게 조용하면 강조하고, 대기 카드나 최근 카드는 강조하지 않는다', async () => {
    escalations = [esc('e-stale', 's-stale', 'claimed'), esc('e-fresh', 's-fresh', 'claimed'), esc('e-wait', 's-wait', 'pending')]
    sessions = [sess('s-stale', 45), sess('s-fresh', 5), sess('s-wait', 90)]
    renderConsole()
    await screen.findAllByText(/^사유 /)
    const cardOf = (reason: string) => screen.getByText(reason).closest('[data-stale], .mb-3') as HTMLElement
    expect(cardOf('사유 e-stale')).toHaveAttribute('data-stale', 'true')
    expect(cardOf('사유 e-fresh')).not.toHaveAttribute('data-stale')
    expect(cardOf('사유 e-wait')).not.toHaveAttribute('data-stale')
  })
})

describe('수락하기·상담 시작 설명(#390)', () => {
  it('「수락하기」에 대기 요청을 맡는다는 설명이 달려 있다', async () => {
    escalations = [esc('e1', 's1', 'pending')]
    sessions = []
    renderConsole()
    const button = await screen.findByRole('button', { name: '수락하기' })
    expect(button).toHaveAccessibleDescription('대기 중인 요청을 내가 맡습니다')
  })

  it('「상담 시작」에 진행 중인 대화에 끼어든다는 설명이 달려 있다', async () => {
    escalations = []
    sessions = [{ ...sess('s1', 3), is_hitl: false }]
    renderConsole()
    const button = await screen.findByRole('button', { name: '상담 시작' })
    expect(button).toHaveAccessibleDescription('진행 중인 방문자 대화에 끼어듭니다')
    expect(within(button.parentElement as HTMLElement).queryAllByText('진행 중인 방문자 대화에 끼어듭니다')).toHaveLength(1)
  })
})
