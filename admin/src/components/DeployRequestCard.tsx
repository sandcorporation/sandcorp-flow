import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { appsFlowsApiDeployRequestsApprove, appsFlowsApiDeployRequestsReject } from '../generated/endpoints/flows/flows'
import type { DeployRequestOut } from '../generated/model'
import { HttpError } from '../mutator'
import { approveState, isMyRequest, type Viewer } from '@/lib/deploy'
import { demoStepNames } from '@/lib/deployDemo'
import DeployConfirm from './DeployConfirm'
import { useRequestJob, type RequestJob } from '@/lib/useVersionJobs'
import { Button } from './ui/button'
import { formatDateTime } from '@/lib/dateFormat'
import { koreanDetail } from '../lib/failure'
import { useFocusOnRemove } from '../lib/useFocusOnRemove'

export const fmtTime = formatDateTime

export type Me = Viewer | null

/** 승인 대기 요청 한 건. 승인·거절은 flow.approve(Admin) 만, 본인 요청은 승인할 수 없다(이유를 글로 보인다). */
export default function DeployRequestCard({ request, canApprove, me, onDecided, onResult, showFlow = false, job: shared }: {
  request: DeployRequestOut
  canApprove: boolean
  me: Me
  /** 승인·거절 뒤 부모 목록을 다시 받는다. 거절(reject)하면 재조회 실패로 보고 카드가 「다시 시도」를 단다(#473). */
  onDecided: () => void | Promise<unknown>
  /** 승인·거절이 서버에서 끝났을 때 결과 문구(카드는 곧 사라진다 — 부모가 알림과 초점을 맡는다, #537). */
  onResult?: (message: string) => void
  showFlow?: boolean
  /** 카드보다 오래 사는 진행 상태(편집기의 버전 패널 — 폰 시트를 닫았다 열어도 승인이 두 번 가지 않게, #632). */
  job?: RequestJob
}) {
  const own = useRequestJob()
  const { inFlight, busy, setBusy, error, setError, refreshFailed, setRefreshFailed, confirming, setConfirming } = shared ?? own
  const approve = approveState({ canApprove, isMine: !!me && isMyRequest(request, me), shortage: !!request.approver_shortage })
  const rootRef = useRef<HTMLDivElement>(null)
  const keepRefresh = useFocusOnRemove() // 다시 받아 「다시 시도」가 사라지면 남은 구역 제목으로(#659)
  const reasonId = `deploy-request-reason-${request.id}`
  const openerRef = useRef<HTMLElement | null>(null)
  /** 부모 재조회. 거절(throw·false)이면 「처리는 됐지만 목록을 못 불러왔어요」 + 다시 시도를 보인다. */
  const refresh = async () => {
    setRefreshFailed(false)
    let ok = true
    try { ok = (await onDecided()) !== false } catch { ok = false }
    if (!ok) setRefreshFailed(true)
  }

  // 승인은 실제로 배포를 일으킨다 — 요청자와 같게 가짜 API 를 부르는 단계가 있으면 한 번 더 확인한다(#537).
  const ask = async (opener: HTMLElement) => {
    if (inFlight.current) return
    inFlight.current = true
    openerRef.current = opener
    setBusy(true)
    setError('')
    let demo: string[] = []
    try { demo = await demoStepNames(request.flow_id, request.version) } catch {
      setError('승인 전에 확인할 버전 내용을 불러오지 못했습니다. 다시 시도하세요.')
      setBusy(false)
      inFlight.current = false
      return
    }
    setBusy(false)
    inFlight.current = false // 확인창을 열거나 decide 가 다시 잡는다
    if (demo.length > 0) setConfirming(demo)
    else void decide('approve')
  }
  const cancelConfirm = () => {
    setConfirming(null)
    if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true })
  }

  const decide = async (kind: 'approve' | 'reject') => {
    if (inFlight.current) return
    inFlight.current = true
    setConfirming(null)
    setBusy(true)
    setError('')
    try {
      await (kind === 'approve' ? appsFlowsApiDeployRequestsApprove : appsFlowsApiDeployRequestsReject)(request.id, {})
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(koreanDetail(body?.detail, '처리하지 못했습니다.'))
      setBusy(false)
      inFlight.current = false
      return
    }
    onResult?.(kind === 'approve' ? `v${request.version} 배포를 승인했습니다.` : `v${request.version} 배포 요청을 거절했습니다.`)
    try { await refresh() } finally { setBusy(false); inFlight.current = false }
  }

  return (
    <div ref={rootRef} className="min-w-0 space-y-1.5 border border-line-soft bg-raised p-2 text-sm" data-request-id={request.id}>
      <p className="break-all font-medium text-ink">
        {`${showFlow ? `${request.flow_name} ` : ''}v${request.version} 승인 대기`}
      </p>
      <p className="break-all text-xs text-muted-foreground">{request.requested_by_name ?? '알 수 없음'} 요청 · {fmtTime(request.created_at)}</p>
      <div className="flex flex-wrap gap-1.5">
        {/* disabled 는 초점을 받지 못한다 — 막힌 단추도 키보드·낭독기가 닿아 이유를 듣도록 aria-disabled 로 두고 이유 글과 잇는다(#603) */}
        <Button type="button" size="sm" aria-disabled={busy || approve.disabled || undefined} aria-describedby={approve.reason ? reasonId : undefined}
          onClick={(e) => { if (!busy && !approve.disabled) void ask(e.currentTarget) }}>승인</Button>
        <Button type="button" size="sm" variant="outline" aria-disabled={busy || !canApprove || undefined} aria-describedby={!canApprove && approve.reason ? reasonId : undefined}
          onClick={() => { if (!busy && canApprove) void decide('reject') }}>거절</Button>
      </div>
      {approve.reason && <p id={reasonId} className="text-xs text-muted-foreground">{approve.reason}</p>}
      {/* 승인할 사람이 없는 요청은 기다려도 풀리지 않는다 — 관리자에게 푸는 곳을 준다(#635). 본인 승인은 그대로 막는다. */}
      {request.approver_shortage && canApprove && <Link to="/tenant/config?section=deploy" className="block w-fit py-1 text-xs font-medium underline decoration-primary decoration-2 underline-offset-4">「승인 필요」 설정 열기</Link>}
      {confirming && <DeployConfirm version={request.version} mode="승인" demo={confirming} untested={false} busy={busy} confirmLabel="가짜 API 그대로 승인"
        onConfirm={() => void decide('approve')} onCancel={cancelConfirm} scope={rootRef.current} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {refreshFailed && (
        <div ref={keepRefresh} role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          <span>처리는 됐지만 목록을 불러오지 못했어요.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>다시 시도</Button>
        </div>
      )}
    </div>
  )
}
