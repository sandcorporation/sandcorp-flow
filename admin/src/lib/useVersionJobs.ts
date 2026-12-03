import { useEffect, useRef, useState } from 'react'
import type { DeployRequestOut } from '../generated/model'
import type { DemoStep } from './deployDemo'

export type DeployConfirming = { version: number; untested: boolean; demo: string[]; steps: DemoStep[] }
/** 처리 중인 일 — 누른 단추의 이름을 「저장 중…」「배포 중…」으로 바꾼다(#658). `busy` 일 때만 뜻이 있다. */
export type RunningJob = { kind: 'save' | 'deploy' | 'rollback'; version?: number }

/** 승인·거절 한 건의 진행 상태. 카드가 화면에서 사라졌다 다시 나타나도 이어지게 밖에서 쥘 수 있다(#632). */
export function useRequestJob() {
  const inFlight = useRef(false) // 렌더 전의 두 번째 이벤트는 busy state 를 못 본다
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refreshFailed, setRefreshFailed] = useState(false) // 처리는 됐는데 목록 재조회만 실패했다
  const [confirming, setConfirming] = useState<string[] | null>(null)
  return { inFlight, busy, setBusy, error, setError, refreshFailed, setRefreshFailed, confirming, setConfirming }
}
export type RequestJob = ReturnType<typeof useRequestJob>

/**
 * 버전 저장·배포·되돌리기·승인의 진행 상태와 결과 알림(#632). 편집기 수명에 둔다 — 폰 하단 시트를 닫거나 다른 탭으로 가면
 * 버전 패널은 사라지지만, 보낸 요청은 살아 있으므로 다시 열어도 같은 작업을 또 보내지 않는다.
 */
export function useVersionJobs(pending: DeployRequestOut | null) {
  const inFlight = useRef(false) // 렌더된 busy state 는 같은 렌더 안의 두 번째 이벤트(연타·Enter 연타)가 못 본다. ref 는 바로 보인다(#602)
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState<RunningJob | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [finished, setFinished] = useState(0) // 동작이 끝날 때마다 올라 — 결과 알림으로 초점을 둔다(#475)
  const [refreshFailed, setRefreshFailed] = useState(false) // 동작은 됐는데 버전 목록 재조회만 실패했다
  const [confirming, setConfirming] = useState<DeployConfirming | null>(null)
  const requestInfo = useRef(false) // 지금 안내가 「배포를 요청했습니다」인가 — 요청이 닫히면 그 안내만 거둔다
  const request = useRequestJob()

  // 대기 요청이 있다가 사라지면(거절·승인·취소) 「배포를 요청했습니다」 안내는 더는 사실이 아니다(#103).
  // 다른 요청으로 바뀌면 앞 요청의 승인 오류·확인창은 거둔다.
  const lastPending = useRef<string | null>(null)
  useEffect(() => {
    const id = pending?.id ?? null
    const before = lastPending.current
    lastPending.current = id
    if (!before || before === id) return
    if (!id && requestInfo.current) { setInfo(''); requestInfo.current = false }
    request.setError('')
    request.setRefreshFailed(false)
    request.setConfirming(null)
  }, [pending]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    inFlight, busy, setBusy, running, setRunning, note, setNote, error, setError, info, setInfo, finished, setFinished,
    refreshFailed, setRefreshFailed, confirming, setConfirming, requestInfo, request,
  }
}
export type VersionJobs = ReturnType<typeof useVersionJobs>
