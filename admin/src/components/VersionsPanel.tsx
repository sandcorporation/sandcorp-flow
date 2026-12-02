import { useEffect, useRef, useState } from 'react'
import { Eye, RotateCcw, Rocket } from 'lucide-react'
import { appsFlowsApiFlowsDeploy, appsFlowsApiFlowsGetVersion, appsFlowsApiFlowsRollback, appsFlowsApiFlowsSaveVersion } from '../generated/endpoints/flows/flows'
import type { DeployRequestOut, VersionOut } from '../generated/model'
import { HttpError } from '../mutator'
import { focusSettled } from '@/lib/focus'
import { deployAction, needsTestConfirm, rollbackState } from '@/lib/deploy'
import { isDemoApiUrl } from '@/lib/httpToolWarn'
import { kindLabel } from '@/lib/flowGraph'
import DeployRequestCard, { fmtTime, type Me } from './DeployRequestCard'
import { Button } from './ui/button'
import { Input } from './ui/input'
import LoadError from './LoadError'

/** 왼쪽 아래 「버전 이력」: 저장(note) · 보기 · 배포(또는 배포 요청) · 되돌리기 · 이 흐름의 승인 대기 요청. */
export default function VersionsPanel({ flowId, versions, deployedVersion, pending, requiresApproval, canDeploy, me, testedTurns, viewing, onView, onChanged }: {
  flowId: string
  versions: VersionOut[]
  deployedVersion: number | null
  pending: DeployRequestOut | null
  requiresApproval: boolean | null // null = 못 읽음
  canDeploy: boolean // flow.deploy·flow.approve 는 같은 Admin 판정
  me: Me
  testedTurns: number
  viewing: number | null
  onView: (n: number) => void
  /** 동작 뒤 목록을 다시 받는다. 실패하면 거절(reject) 해 패널이 알린다(#473). */
  onChanged: () => void | Promise<unknown>
}) {
  const [note, setNote] = useState('')
  // 배포 확인창: 시험 대화가 없었거나(untested) 예제용 가짜 API 를 부르는 단계(demo)가 있으면 눌러서 한 번 더 확인한다(#502).
  const [confirming, setConfirming] = useState<{ version: number; untested: boolean; demo: string[] } | null>(null)
  const warnRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const rootRef = useRef<HTMLElement>(null)
  const infoRef = useRef<HTMLParagraphElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const [finished, setFinished] = useState(0) // 동작이 끝날 때마다 올라 — 결과 알림으로 초점을 둔다(#475)
  const [refreshFailed, setRefreshFailed] = useState(false) // 동작은 됐는데 버전 목록 재조회만 실패했다
  const refresh = async () => {
    setRefreshFailed(false)
    try { await onChanged() } catch { setRefreshFailed(true) }
  }

  // 대기 요청이 있다가 사라지면(거절·승인·취소) 「배포를 요청했습니다」 안내는 더는 사실이 아니다(#103).
  const hadPending = useRef(false)
  useEffect(() => {
    if (hadPending.current && !pending) setInfo('')
    hadPending.current = !!pending
  }, [pending])

  // 눌린 단추가 사라지거나(배포 → 배포 중) 잠깐 비활성이 되면 초점이 body 로 빠진다 — 결과 알림으로 둔다.
  useEffect(() => { if (finished > 0) focusSettled(error ? errorRef.current : infoRef.current, rootRef.current) }, [finished]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (job: () => Promise<string | void>, fail: string) => {
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const msg = await job()
      if (msg) setInfo(msg)
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(body?.detail ?? fail)
      setBusy(false)
      setFinished((n) => n + 1)
      return
    }
    try { await refresh() } finally { setBusy(false); setFinished((n) => n + 1) }
  }

  const saveVersion = () => run(async () => {
    const r = await appsFlowsApiFlowsSaveVersion(flowId, { note: note.trim() || null }) // failure-ok: run() 이 catch 해 문구를 보인다
    const created = (r.data as unknown as { created: boolean }).created
    if (created) setNote('')  // 중복 가드로 새 버전이 안 생겼으면 적은 메모를 남겨 다음 저장에 쓴다(#103)
    return created ? '버전을 저장했습니다.' : '초안이 마지막 버전과 같아 새 버전을 만들지 않았습니다.'
  }, '버전을 저장하지 못했습니다.')

  const deploy = (version: number) => {
    setConfirming(null)
    return run(async () => {
      const r = await appsFlowsApiFlowsDeploy(flowId, { version }) // failure-ok: run() 이 catch 해 문구를 보인다
      return (r.data as unknown as { deployed: boolean }).deployed ? `v${version} 배포를 마쳤습니다.` : `v${version} 배포를 요청했습니다. 다른 관리자의 승인을 기다립니다.`
    }, '배포하지 못했습니다.')
  }
  // 배포할 버전에서 예제용 가짜 API 를 부르는 HTTP 도구 단계의 이름을 모은다. 서버도 막지 않으니(#131) 확인창이 알린다.
  const askDeploy = async (version: number) => {
    setBusy(true)
    setError('')
    setInfo('')
    let demo: string[] = []
    try {
      const v = (await appsFlowsApiFlowsGetVersion(flowId, version)).data as unknown as { graph?: { nodes?: { kind: string; name?: string; config?: { url?: unknown } }[] } } // failure-ok: 아래 catch 가 문구를 보인다
      demo = (v.graph?.nodes ?? [])
        .filter((n) => n.kind === 'http_tool' && typeof n.config?.url === 'string' && isDemoApiUrl(n.config.url))
        .map((n) => n.name || kindLabel(n.kind))
    } catch {
      setError('배포 전에 확인할 버전 내용을 불러오지 못했습니다. 다시 시도하세요.')
      setBusy(false)
      setFinished((n) => n + 1)
      return
    }
    setBusy(false)
    const untested = needsTestConfirm(testedTurns)
    if (untested || demo.length > 0) setConfirming({ version, untested, demo })
    else void deploy(version)
  }
  // 확인창이 열리면 초점은 경고로 — 낭독기가 경고를 읽은 뒤 Tab 으로 단추에 닿는다.
  useEffect(() => { if (confirming) warnRef.current?.focus({ preventScroll: true }) }, [confirming])
  const rollback = () => run(async () => { await appsFlowsApiFlowsRollback(flowId); return '직전 버전으로 되돌렸습니다.' }, '되돌리지 못했습니다.') // failure-ok: run() 이 catch 해 문구를 보인다

  const rb = rollbackState(versions, deployedVersion)
  const rbDisabled = busy || !canDeploy || rb.disabled
  const rbReason = !canDeploy ? '되돌리기는 관리자만 할 수 있습니다.' : rb.reason

  return (
    <section ref={rootRef} aria-label="버전 이력" className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="hmi-label">버전 이력</h2>
        <span title={rbReason}>
          <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={rbDisabled} aria-describedby={rbReason ? 'rollback-reason' : undefined} onClick={rollback}>
            <RotateCcw className="h-3.5 w-3.5" />되돌리기
          </Button>
        </span>
      </div>
      {/* 꺼진 이유는 title(마우스 올림)에만 두지 않는다 — 보이는 글이고 단추의 설명이다(#475) */}
      {rbReason && <p id="rollback-reason" className="text-xs text-muted-foreground">{rbReason}</p>}
      {canDeploy && (
        <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void saveVersion() }}>
          <Input aria-label="버전 메모" value={note} onChange={(e) => setNote(e.target.value)} placeholder="이 버전의 메모(선택)" maxLength={500} />
          <Button type="submit" size="sm" variant="secondary" className="w-full" disabled={busy} aria-describedby={versions.length === 0 ? 'save-version-hint' : undefined}>버전 저장</Button>
          {/* 배포 단추는 저장한 버전마다 생긴다 — 첫 버전을 저장하기 전에는 보이지 않으니 길을 저장 단추 곁에 둔다(#478) */}
          {versions.length === 0 && <p id="save-version-hint" className="text-xs text-muted-foreground">시험한 초안을 「버전 저장」하면 그 버전을 배포할 수 있습니다.</p>}
        </form>
      )}
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-xs text-destructive">{error}</p>}
      {refreshFailed && <LoadError message="처리는 됐지만 버전 목록을 불러오지 못했어요." onRetry={refresh} />}
      {canDeploy && requiresApproval === null && <p className="text-xs text-muted-foreground">승인이 필요한지 확인하지 못했어요. 누르면 서버가 배포인지 요청인지 정합니다.</p>}
      {info && <p ref={infoRef} tabIndex={-1} role="status" className="text-xs text-muted-foreground">{info}</p>}
      {pending && <DeployRequestCard request={pending} canApprove={canDeploy} me={me} onDecided={onChanged} />}
      {confirming !== null && (() => {
        const mode = requiresApproval === null ? '배포 또는 요청' : requiresApproval ? '배포 요청' : '배포'
        return (
          <div role="group" aria-label="배포 확인" aria-describedby="deploy-confirm-warn" className="space-y-1.5 border border-alarm bg-raised p-2 text-sm">
            <div id="deploy-confirm-warn" ref={warnRef} tabIndex={-1} className="space-y-1.5 outline-none">
              {confirming.demo.length > 0 && (
                <>
                  <p>v{confirming.version} {mode} — 예제용 가짜 API 를 부르는 단계가 있습니다. 손님에게 가짜 정보가 나갈 수 있습니다.</p>
                  <ul className="list-disc pl-5">{confirming.demo.map((name, i) => <li key={i}>{name}(가짜 API)</li>)}</ul>
                </>
              )}
              {confirming.untested && (
                <p>v{confirming.version} {mode} — 이 편집기에서 시험 대화를 한 기록이 없습니다. 시험해 보지 않은 흐름이 방문자 대화에 적용될 수 있습니다.</p>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="sm" disabled={busy} onClick={() => deploy(confirming.version)}>
                {confirming.demo.length > 0 ? `가짜 API 그대로 ${mode}` : `그래도 ${mode}`}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(null)}>취소</Button>
            </div>
          </div>
        )
      })()}
      {versions.length === 0 ? (
        <p className="text-xs text-muted-foreground">아직 저장한 버전이 없습니다.</p>
      ) : (
        <ul className="space-y-1.5">
          {[...versions].sort((a, b) => b.number - a.number).map((v) => {
            const act = deployAction({ canDeploy, requiresApproval, version: v.number, deployedVersion, pendingVersion: pending?.version ?? null })
            return (
              <li key={v.number} data-version={v.number} data-deployed={v.number === deployedVersion ? 'true' : undefined}
                className={`space-y-1 border bg-raised p-2 text-sm ${viewing === v.number ? 'border-ink' : 'border-line-soft'}`}>
                <div className="flex items-center gap-1.5">
                  <span className="hmi-code font-semibold text-ink">v{v.number}</span>
                  {v.number === deployedVersion && <span className="hmi-label flex items-center gap-1"><span className="lamp lamp-ok" />배포 중</span>}
                </div>
                {v.note && <p className="break-all text-xs text-ink">{v.note}</p>}
                <p className="break-all text-xs text-muted-foreground">{v.created_by_name ?? '알 수 없음'} · {fmtTime(v.created_at)}</p>
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2" aria-label={`v${v.number} 보기`} onClick={() => onView(v.number)}>
                    <Eye className="h-3.5 w-3.5" />보기
                  </Button>
                  {v.number !== deployedVersion && (
                    <span title={act.reason}>
                      <Button type="button" size="sm" className="h-7 px-2" aria-label={`v${v.number} ${act.label}`} disabled={busy || act.disabled} onClick={() => askDeploy(v.number)}>
                        <Rocket className="h-3.5 w-3.5" />{act.label}
                      </Button>
                    </span>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
