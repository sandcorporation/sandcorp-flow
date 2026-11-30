/**
 * 상담 콘솔 실시간 연결 끊김(#414): 끊기면 「다시 연결 중」을 알리고, 다시 붙으면 끊긴 사이에 온 방문자 말을 채운다.
 * fetch·EventSource 경계만 대역이다 — api.ts·생성 클라이언트·mutator 는 실제 코드가 돈다.
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

class FakeEventSource {
  static instances: FakeEventSource[] = []
  onmessage: ((e: unknown) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = 0
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener() {}
  close() { this.readyState = 2 }
}

const mine = {
  id: 'e1', session_id: 's-esc', trigger_type: 'ai', reason: '도움 요청', status: 'claimed',
  claimed_by_me: true, created_at: '2026-06-22T00:00:00Z',
}

let serverMessages: { id: string; role: string; content: string }[] = []

beforeEach(() => {
  FakeEventSource.instances = []
  serverMessages = [{ id: 'm1', role: 'user', content: '처음 질문' }]
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/messages')) return json(serverMessages)
    if (url.includes('/escalations')) return json([mine])
    return json([])
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('상담 콘솔 실시간 연결 끊김(#414)', () => {
  it('끊기면 「다시 연결 중」을 알리고, 다시 붙으면 알림을 거두고 끊긴 사이의 방문자 말을 채운다', async () => {
    render(<MemoryRouter><HitlTab /></MemoryRouter>)
    expect(await screen.findByText('처음 질문')).toBeInTheDocument()
    const es = FakeEventSource.instances[0]
    act(() => es.onopen?.())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    act(() => es.onerror?.())
    expect(await screen.findByRole('status')).toHaveTextContent('실시간 연결이 끊겼습니다 — 다시 연결 중')

    serverMessages = [...serverMessages, { id: 'm2', role: 'user', content: '끊긴 사이 질문' }]
    act(() => es.onopen?.())
    expect(await screen.findByText('끊긴 사이 질문')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(screen.getByText('처음 질문')).toBeInTheDocument()
  })
})
