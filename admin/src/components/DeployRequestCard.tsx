import { useState } from 'react'
import { appsFlowsApiDeployRequestsApprove, appsFlowsApiDeployRequestsReject } from '../generated/endpoints/flows/flows'
import type { DeployRequestOut } from '../generated/model'
import { HttpError } from '../mutator'
import { approveState, isMyRequest, type Viewer } from '@/lib/deploy'
import { Button } from './ui/button'

export const fmtTime = (iso: string) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export type Me = Viewer | null

/** 승인 대기 요청 한 건. 승인·거절은 flow.approve(Admin) 만, 본인 요청은 승인할 수 없다(이유를 글로 보인다). */
export default function DeployRequestCard({ request, canApprove, me, onDecided, showFlow = false }: {
  request: DeployRequestOut
  canApprove: boolean
  me: Me
  /** 승인·거절 뒤 부모 목록을 다시 받는다. 거절(reject)하면 재조회 실패로 보고 카드가 「다시 시도」를 단다(#473). */
  onDecided: () => void | Promise<unknown>
  showFlow?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const approve = approveState({ canApprove, isMine: !!me && isMyRequest(request, me) })

  const [refreshFailed, setRefreshFailed] = useState(false) // 처리는 됐는데 목록 재조회만 실패했다

  /** 부모 재조회. 거절(throw·false)이면 「처리는 됐지만 목록을 못 불러왔어요」 + 다시 시도를 보인다. */
  const refresh = async () => {
    setRefreshFailed(false)
    let ok = true
    try { ok = (await onDecided()) !== false } catch { ok = false }
    if (!ok) setRefreshFailed(true)
  }

  const decide = async (kind: 'approve' | 'reject') => {
    setBusy(true)
    setError('')
    try {
      await (kind === 'approve' ? appsFlowsApiDeployRequestsApprove : appsFlowsApiDeployRequestsReject)(request.id, {})
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(body?.detail ?? '처리하지 못했습니다.')
      setBusy(false)
      return
    }
    try { await refresh() } finally { setBusy(false) }
  }

  return (
    <div className="min-w-0 space-y-1.5 border border-line-soft bg-raised p-2 text-sm" data-request-id={request.id}>
      <p className="break-all font-medium text-ink">
        {`${showFlow ? `${request.flow_name} ` : ''}v${request.version} 승인 대기`}
      </p>
      <p className="break-all text-xs text-muted-foreground">{request.requested_by_name ?? '알 수 없음'} 요청 · {fmtTime(request.created_at)}</p>
      <div className="flex flex-wrap gap-1.5">
        <span title={approve.reason}>
          <Button type="button" size="sm" disabled={busy || approve.disabled} onClick={() => decide('approve')}>승인</Button>
        </span>
        <span title={canApprove ? '' : approve.reason}>
          <Button type="button" size="sm" variant="outline" disabled={busy || !canApprove} onClick={() => decide('reject')}>거절</Button>
        </span>
      </div>
      {approve.reason && <p className="text-xs text-muted-foreground">{approve.reason}</p>}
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
