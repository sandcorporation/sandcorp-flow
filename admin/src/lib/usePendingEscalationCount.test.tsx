import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { usePendingEscalationCount, PENDING_REFRESH_MS } from './usePendingEscalationCount'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

class FakeEventSource {
  static instances: FakeEventSource[] = []
  onmessage: ((e: unknown) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = 0
  listeners: Record<string, ((e: unknown) => void)[]> = {}
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.listeners[type] ??= []).push(fn) }
  close() { this.readyState = 2 }
  emit(type: string, data: unknown) { for (const fn of this.listeners[type] ?? []) fn({ data: JSON.stringify(data) }) }
}

const esc = (id: string, status: string) => ({ id, session_id: `s-${id}`, trigger_type: 'ai', reason: '', status, created_at: '2026-06-22T00:00:00Z' })
let list: unknown[] = []
let fail = false

beforeEach(() => {
  FakeEventSource.instances = []
  list = [esc('a', 'pending'), esc('b', 'claimed'), esc('c', 'pending')]
  fail = false
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', vi.fn(async () => (fail ? Promise.reject(new TypeError('Failed to fetch')) : json(list))))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('usePendingEscalationCount(#467)', () => {
  it('pending 상담만 센다', async () => {
    const { result } = renderHook(() => usePendingEscalationCount(true))
    await waitFor(() => expect(result.current).toBe(2))
  })

  it('끄면 0 이고 받지 않는다', async () => {
    renderHook(() => usePendingEscalationCount(false))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('새 대기 사건(hitl_new)이 오면 곧바로 다시 센다', async () => {
    const { result } = renderHook(() => usePendingEscalationCount(true))
    await waitFor(() => expect(result.current).toBe(2))
    list = [...list, esc('d', 'pending')]
    act(() => FakeEventSource.instances[0].emit('hitl_new', { id: 'd' }))
    await waitFor(() => expect(result.current).toBe(3))
  })

  it('실시간 연결 없이도 15초 재조회로 갱신된다', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => usePendingEscalationCount(true))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(result.current).toBe(2)
    list = [esc('a', 'pending')]
    await act(async () => { await vi.advanceTimersByTimeAsync(PENDING_REFRESH_MS) })
    expect(result.current).toBe(1)
  })

  it('받지 못하면 마지막 값을 둔다', async () => {
    const { result } = renderHook(() => usePendingEscalationCount(true))
    await waitFor(() => expect(result.current).toBe(2))
    fail = true
    act(() => FakeEventSource.instances[0].emit('hitl_resolved', {}))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBe(2))
    await act(async () => {})
    expect(result.current).toBe(2)
  })
})
