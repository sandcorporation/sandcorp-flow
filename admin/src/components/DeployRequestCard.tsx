import { useRef, useState } from 'react'
import { appsFlowsApiDeployRequestsApprove, appsFlowsApiDeployRequestsReject } from '../generated/endpoints/flows/flows'
import type { DeployRequestOut } from '../generated/model'
import { HttpError } from '../mutator'
import { approveState, isMyRequest, type Viewer } from '@/lib/deploy'
import { demoStepNames } from '@/lib/deployDemo'
import DeployConfirm from './DeployConfirm'
import { Button } from './ui/button'
import { formatDateTime } from '@/lib/dateFormat'
import { koreanDetail } from '../lib/failure'

export const fmtTime = formatDateTime

export type Me = Viewer | null

/** 승인 대기 요청 한 건. 승인·거절은 flow.approve(Admin) 만, 본인 요청은 승인할 수 없다(이유를 글로 보인다). */
export default function DeployRequestCard({ request, canApprove, me, onDecided, onResult, showFlow = false }: {
  request: DeployRequestOut
  canApprove: boolean
  me: Me
  /** 승인·거절 뒤 부모 목록을 다시 받는다. 거절(reject)하면 재조회 실패로 보고 카드가 「다시 시도」를 단다(#473). */
  onDecided: () => void | Promise<unknown>
  /** 승인·거절이 서버에서 끝났을 때 결과 문구(카드는 곧 사라진다 — 부모가 알림과 초점을 맡는다, #537). */
  onResult?: (message: string) => void
  showFlow?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const approve = approveState({ canApprove, isMine: !!me && isMyRequest(request, me) })
  const rootRef = useRef<HTMLDivElement>(null)
  const reasonId = `deploy-request-reason-${request.id}`
  const openerRef = useRef<HTMLElement | null>(null)
  // 승인은 실제로 배포를 일으킨다 — 요청자와 같게 가짜 API 를 부르는 단계가 있으면 한 번 더 확인한다(#537).
  const [confirming, setConfirming] = useState<string[] | null>(null)

  const [refreshFailed, setRefreshFailed] = useState(false) // 처리는 됐는데 목록 재조회만 실패했다

  /** 부모 재조회. 거절(throw·false)이면 「처리는 됐지만 목록을 못 불러왔어요」 + 다시 시도를 보인다. */
  const refresh = async () => {
    setRefreshFailed(false)
    let ok = true
    try { ok = (await onDecided()) !== false } catch { ok = false }
    if (!ok) setRefreshFailed(true)
  }

  const ask = async (opener: HTMLElement) => {
    openerRef.current = opener
    setBusy(true)
    setError('')
    let demo: string[] = []
    try { demo = await demoStepNames(request.flow_id, request.version) } catch {
      setError('승인 전에 확인할 버전 내용을 불러오지 못했습니다. 다시 시도하세요.')
      setBusy(false)
      return
    }
    setBusy(false)
    if (demo.length > 0) setConfirming(demo)
    else void decide('approve')
  }
  const cancelConfirm = () => {
    setConfirming(null)
    if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true })
  }

  const decide = async (kind: 'approve' | 'reject') => {
    setConfirming(null)
    setBusy(true)
    setError('')
    try {
      await (kind === 'approve' ? appsFlowsApiDeployRequestsApprove : appsFlowsApiDeployRequestsReject)(request.id, {})
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(koreanDetail(body?.detail, '처리하지 못했습니다.'))
      setBusy(false)
      return
    }
    onResult?.(kind === 'approve' ? `v${request.version} 배포를 승인했습니다.` : `v${request.version} 배포 요청을 거절했습니다.`)
    try { await refresh() } finally { setBusy(false) }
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
      {confirming && <DeployConfirm version={request.version} mode="승인" demo={confirming} untested={false} busy={busy} confirmLabel="가짜 API 그대로 승인"
        onConfirm={() => void decide('approve')} onCancel={cancelConfirm} scope={rootRef.current} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {refreshFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          <span>처리는 됐지만 목록을 불러오지 못했어요.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>다시 시도</Button>
        </div>
      )}
    </div>
  )
}
