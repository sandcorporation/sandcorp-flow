import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './HitlTab'
import { flushAsync } from '../flushAsync'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const mine = {
  id: 'e1', session_id: 's-esc', trigger_type: 'ai', reason: '도움 요청', status: 'claimed',
  claimed_by_me: true, created_at: '2026-06-22T00:00:00Z',
}

type Reply = () => Response | Promise<Response>

/** fetch·EventSource 경계만 대역: api.ts·생성 클라이언트·mutator는 실제 코드가 돈다. */
function stubServer({ send = () => json({}), typing = [] }: { send?: Reply; typing?: Reply[] } = {}) {
  const typingCalls = vi.fn()
  vi.stubGlobal('EventSource', class { onmessage = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/typing') || url.endsWith('/typing/')) {
      typingCalls()
      return (typing.shift() ?? (() => json({})))()
    }
    if (init?.method === 'POST') return send()
    if (url.includes('/messages')) return json([])
    if (url.includes('/escalations')) return json([mine])
    return json([])
  }))
  return typingCalls
}

async function renderConsole() {
  render(<MemoryRouter><HitlTab /></MemoryRouter>)
  return screen.findByRole('textbox', { name: '방문자에게 보낼 답' })
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('상담 콘솔 전송 실패(#398)', () => {
  it.each<[string, Reply]>([
    ['네트워크 거절', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['5xx', () => json({}, 500)],
  ])('%s 이면 입력이 다시 열리고 글이 남고 「보내지 못했습니다」가 보인다', async (_, send) => {
    stubServer({ send })
    const input = await renderConsole()
    await userEvent.type(input, '안녕')
    await userEvent.click(screen.getByRole('button', { name: '전송' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('보내지 못했습니다')
    expect(input).toBeEnabled()
    expect(input).toHaveValue('안녕')
    expect(screen.getByRole('button', { name: '전송' })).toBeEnabled()
  })

  it('다시 보내 성공하면 문구가 사라지고 말풍선이 붙는다', async () => {
    let fail = true
    stubServer({ send: () => (fail ? Promise.reject(new TypeError('Failed to fetch')) : json({})) })
    const input = await renderConsole()
    await userEvent.type(input, '안녕')
    await userEvent.click(screen.getByRole('button', { name: '전송' }))
    await screen.findByRole('alert')

    fail = false
    await userEvent.click(screen.getByRole('button', { name: '전송' }))
    await waitFor(() => expect(input).toHaveValue(''))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await screen.findByText('안녕')).toBeInTheDocument()
  })
})

describe('상담 콘솔 입력 중 알림 실패(#398)', () => {
  async function typeTwice(first: Reply) {
    const typingCalls = stubServer({ typing: [first] })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const input = await renderConsole()
    await user.type(input, '안')
    await act(async () => { vi.advanceTimersByTime(500) })
    await waitFor(() => expect(typingCalls).toHaveBeenCalledTimes(1))
    await flushAsync()
    await user.type(input, '녕')
    await act(async () => { vi.advanceTimersByTime(500) })
    await flushAsync()
    return typingCalls
  }

  it.each<[string, Reply]>([
    ['500', () => json({}, 500)],
    ['네트워크 거절', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('%s 한 번 뒤에도 다음 입력에서 다시 보낸다', async (_, first) => {
    expect(await typeTwice(first)).toHaveBeenCalledTimes(2)
  })

  it.each([403, 409])('%s 면 더 보내지 않는다', async (status) => {
    expect(await typeTwice(() => json({}, status))).toHaveBeenCalledTimes(1)
  })
})
