/** 상담 카드의 방문자·맡은 사람 이름(#472). fetch 경계만 대역이다. */
import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const base = { session_id: '3f9c2a10-aaaa-bbbb-cccc-123456789012', trigger_type: 'ai', reason: '도움 요청', created_at: new Date().toISOString() }

let escalations: unknown[] = []
beforeEach(() => {
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations/')) return json(escalations)
    return json([])
  }))
})
afterEach(() => vi.unstubAllGlobals())

const renderConsole = () => render(<MemoryRouter><HitlTab /></MemoryRouter>)

describe('상담 카드 이름(#472)', () => {
  it('카드 이름이 세션 id 조각이 아니라 방문자다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'pending', visitor_id: 'visitor-김철수' }]
    renderConsole()
    expect(await screen.findByTestId('visitor-name')).toHaveTextContent('방문자 visitor-김철수')
    expect(screen.queryByText(/3f9c2a10/)).toBeNull()
  })

  it('방문자 칸이 없는 옛 응답이면 세션 조각으로 보인다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'pending' }]
    renderConsole()
    expect(await screen.findByTestId('visitor-name')).toHaveTextContent('세션 3f9c2a10…')
  })

  it('남이 맡은 상담에는 맡은 사람 이름이, 내가 맡은 상담에는 「(나)」가 붙는다', async () => {
    escalations = [
      { ...base, id: 'e1', status: 'claimed', visitor_id: 'v1', claimed_by_name: '김관리', claimed_by_me: false },
      { ...base, id: 'e2', session_id: 's2', status: 'claimed', visitor_id: 'v2', claimed_by_name: '이상담', claimed_by_me: true },
    ]
    renderConsole()
    const names = await screen.findAllByTestId('claimed-by')
    expect(names.map(n => n.textContent).sort()).toEqual(['김관리', '이상담 (나)'])
  })

  it('대기 중인 카드에는 맡은 사람 줄이 없다', async () => {
    escalations = [{ ...base, id: 'e1', status: 'pending', visitor_id: 'v1', claimed_by_name: null }]
    renderConsole()
    await screen.findByTestId('visitor-name')
    expect(screen.queryByTestId('claimed-by')).toBeNull()
  })
})
