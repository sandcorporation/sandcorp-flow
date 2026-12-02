import { useEffect, useState } from 'react'
import { listEscalations, openEscalationStream } from '../api'
import type { StreamHandle } from '../api'
import { settle } from './failure'

/** 상담 목록 재조회 간격(ms) — 상담 화면의 재조회와 같다. */
export const PENDING_REFRESH_MS = 15000

/**
 * 기다리는(pending) 상담 수(#467). 어느 화면에 있어도 메뉴 배지가 갱신되도록 15초마다 다시 받고,
 * 상담 실시간 연결의 hitl_* 사건이 오면 곧바로 다시 받는다. 받지 못하면 마지막 값을 둔다(다음 재조회가 맞춘다).
 */
export function usePendingEscalationCount(enabled: boolean): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) { setCount(0); return }
    let alive = true
    const load = async () => {
      const r = await settle(() => listEscalations())
      if (alive && r.ok && Array.isArray(r.value)) setCount(r.value.filter(e => e.status === 'pending').length)
    }
    void load()
    const timer = setInterval(() => void load(), PENDING_REFRESH_MS)
    let stream: StreamHandle | null = null
    try {
      stream = openEscalationStream(event => {
        if (typeof event?.type === 'string' && event.type.startsWith('hitl_')) void load()
      })
    } catch {
      // 실시간 연결을 못 열면 15초 재조회가 맡는다.
    }
    return () => { alive = false; clearInterval(timer); stream?.close() }
  }, [enabled])
  return count
}
