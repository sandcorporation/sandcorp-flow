import { useCallback, useEffect, useRef, useState, type DependencyList, type Dispatch, type SetStateAction } from 'react'
import { LOAD_FAILED, failureMessage, settle } from './failure'

export type LoadState<T> = {
  /** 마지막으로 성공한 값. deps 가 바뀌면 비운다(앞 조건의 값을 새 조건의 값처럼 보이지 않게). */
  data: T | undefined
  /** 실패 문구. 성공하면 비운다. */
  error: string
  /** 아직 값이 없고 받는 중이다. */
  loading: boolean
  /**
   * 다시 받는다(「다시 시도」·주기 재조회·동작 뒤 재조회). 받는 동안 값도 오류도 그대로 둔다 — 주기 재조회가
   * 오류 영역을 지웠다 다시 붙이지 않는다(낭독기가 매번 다시 읽는다, #473). 성공이면 true.
   */
  reload: () => Promise<void>
  /** reload 와 같되 성공했는지 돌려준다 — 동작 뒤 재조회가 실패했는지 화면이 알아야 할 때(#473). */
  refetch: () => Promise<boolean>
  setData: Dispatch<SetStateAction<T | undefined>>
}

/**
 * 조회 상태를 loading | error | ready 로 다룬다(#412). 실패하면 로딩이 풀리고 error 가 채워진다 —
 * 빈 목록과 실패가 구별된다. 늦게 온 앞 요청의 응답은 버린다.
 */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList, fallback = LOAD_FAILED): LoadState<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(true)
  const seq = useRef(0)
  const hasData = useRef(false)
  const loadRef = useRef(load)
  loadRef.current = load
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback

  const run = useCallback(async (): Promise<boolean> => {
    const mine = ++seq.current
    setPending(true)
    const r = await settle(() => loadRef.current())
    if (mine !== seq.current) return false
    setPending(false)
    if (r.ok) { hasData.current = true; setData(r.value); setError('') } else setError(failureMessage(r.error, fallbackRef.current))
    return r.ok
  }, [])

  const reload = useCallback(async () => { await run() }, [run])

  useEffect(() => {
    hasData.current = false
    setData(undefined)
    setError('')
    void run()
    return () => { seq.current++ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, error, loading: pending && data === undefined && !error, reload, refetch: run, setData }
}
