import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { openEscalationStream, STREAM_RETRY_MS, type StreamStatus } from './api'
import { setAccess, refresh } from './auth'

class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  closed = false
  listeners: Record<string, (e: unknown) => void> = {}
  onmessage: ((e: unknown) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = 0
  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, cb: (e: unknown) => void) { this.listeners[type] = cb }
  close() { this.closed = true }
}

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
  FakeEventSource.instances = []
  globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
})

describe('openEscalationStream — silent refresh 시 재오픈', () => {
  it('agent access가 refresh로 바뀌면 새 토큰으로 재오픈하고 이전 연결을 닫는다', async () => {
    setAccess('agent', 'tok1')
    const handle = openEscalationStream(() => {})

    expect(FakeEventSource.instances).toHaveLength(1)
    expect(FakeEventSource.instances[0].url).toContain('token=tok1')

    // silent refresh 발생 → 새 access
    globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'tok2' }) })
    await refresh('agent')

    expect(FakeEventSource.instances).toHaveLength(2)
    expect(FakeEventSource.instances[1].url).toContain('token=tok2')
    expect(FakeEventSource.instances[0].closed).toBe(true) // 이전 연결 정리

    handle.close()
    expect(FakeEventSource.instances[1].closed).toBe(true)
  })

  it('operator refresh는 agent 스트림을 재오픈하지 않는다', async () => {
    setAccess('agent', 'a1')
    openEscalationStream(() => {})
    expect(FakeEventSource.instances).toHaveLength(1)

    globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'op' }) })
    await refresh('operator')

    expect(FakeEventSource.instances).toHaveLength(1) // 변동 없음
  })
})

describe('openEscalationStream — 끊김과 재연결(#414)', () => {
  afterEach(() => vi.useRealTimers())
  const fail = (es: FakeEventSource, readyState: number) => { es.readyState = readyState; es.onerror?.() }

  it('서버가 거절해 닫히면(CLOSED) 간격을 늘려 가며 최신 토큰으로 다시 붙고, 붙으면 open 을 알린다', () => {
    vi.useFakeTimers()
    setAccess('agent', 'tok1')
    const statuses: StreamStatus[] = []
    const handle = openEscalationStream(() => {}, (s) => statuses.push(s))
    FakeEventSource.instances[0].onopen?.()
    expect(statuses).toEqual([]) // 처음 붙는 것은 알리지 않는다

    fail(FakeEventSource.instances[0], 2)
    expect(statuses).toEqual(['reconnecting'])
    setAccess('agent', 'tok2') // 끊긴 사이 토큰이 바뀌었다(같은 값 알림 없이 저장만)
    vi.advanceTimersByTime(STREAM_RETRY_MS.first - 1)
    expect(FakeEventSource.instances).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.instances).toHaveLength(2)
    const second = FakeEventSource.instances[1]
    expect(second.url).toContain('token=tok2')

    fail(second, 2) // 또 거절 → 두 배 간격
    const before = FakeEventSource.instances.length
    vi.advanceTimersByTime(STREAM_RETRY_MS.first * 2 - 1)
    expect(FakeEventSource.instances).toHaveLength(before)
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.instances).toHaveLength(before + 1)
    expect(statuses).toEqual(['reconnecting']) // 끊긴 동안은 한 번만

    FakeEventSource.instances[FakeEventSource.instances.length - 1].onopen?.()
    expect(statuses).toEqual(['reconnecting', 'open'])
    handle.close()
  })

  it('브라우저가 스스로 다시 붙는 끊김(CONNECTING)은 새로 열지 않고 알리기만 한다', () => {
    vi.useFakeTimers()
    const statuses: StreamStatus[] = []
    openEscalationStream(() => {}, (s) => statuses.push(s))
    fail(FakeEventSource.instances[0], 0)
    vi.advanceTimersByTime(STREAM_RETRY_MS.max)
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(statuses).toEqual(['reconnecting'])
    FakeEventSource.instances[0].onopen?.()
    expect(statuses).toEqual(['reconnecting', 'open'])
  })

  it('닫은 뒤에는 다시 붙지 않는다', () => {
    vi.useFakeTimers()
    const handle = openEscalationStream(() => {})
    fail(FakeEventSource.instances[0], 2)
    handle.close()
    vi.advanceTimersByTime(STREAM_RETRY_MS.max)
    expect(FakeEventSource.instances).toHaveLength(1)
  })
})
