import { useEffect, useRef, useState } from 'react'
import { Eye, RotateCcw, Rocket } from 'lucide-react'
import { appsFlowsApiFlowsDeploy, appsFlowsApiFlowsRollback, appsFlowsApiFlowsSaveVersion } from '../generated/endpoints/flows/flows'
import type { DeployRequestOut, VersionOut } from '../generated/model'
import { HttpError } from '../mutator'
import { focusSettled } from '@/lib/focus'
import { deployAction, needsTestConfirm, rollbackState } from '@/lib/deploy'
import { demoSteps, type DemoStep } from '@/lib/deployDemo'
import DeployConfirm from './DeployConfirm'
import DeployRequestCard, { fmtTime, type Me } from './DeployRequestCard'
import { Button } from './ui/button'
import { Input } from './ui/input'
import LoadError from './LoadError'
import { koreanDetail } from '@/lib/failure'
import { iga } from '@/lib/josa'

/** 왼쪽 아래 「버전 이력」: 저장(note) · 보기 · 배포(또는 배포 요청) · 되돌리기 · 이 흐름의 승인 대기 요청. */
export default function VersionsPanel({ flowId, versions, deployedVersion, pending, requiresApproval, canDeploy, me, testedTurns, viewing, onView, onChanged, deployRequest, onDeployRequest, flush, deployOpener, onBusy, onOpenStep }: {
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
  /** 머리의 「배포」 단추가 눌렸다(#577) — 초안을 저장해 새 버전을 만들고 같은 확인창으로 이어 간다. 받으면 `onDeployRequest` 로 거둔다. */
  deployRequest?: boolean
  onDeployRequest?: () => void
  /** 편집 중인 초안 저장이 끝나길 기다린다. */
  flush?: () => Promise<void>
  deployOpener?: { current: HTMLElement | null }
  /** 확인창의 「단계 열기」 — 그 단계를 편집기에서 고르고 설정 머리로 초점을 옮긴다(#609). */
  onOpenStep?: (nodeId: string) => void
  /** 처리 중(저장·배포·되돌리기)인지 알린다 — 머리 「배포」 단추가 같이 잠긴다(#602). */
  onBusy?: (busy: boolean) => void
}) {
  const [note, setNote] = useState('')
  // 배포 확인창: 시험 대화가 없었거나(untested) 예제용 가짜 API 를 부르는 단계(demo)가 있으면 눌러서 한 번 더 확인한다(#502).
  const [confirming, setConfirming] = useState<{ version: number; untested: boolean; demo: string[]; steps: DemoStep[] } | null>(null)
  const openerRef = useRef<HTMLElement | null>(null) // 확인창을 연 단추 — 취소·Esc 뒤 초점이 돌아갈 곳(#537)
  const requestInfo = useRef(false) // 지금 안내가 「배포를 요청했습니다」인가 — 요청이 닫히면 그 안내만 거둔다
  const [busy, setBusy] = useState(false)
  // 진행 중 표시 — 렌더된 busy state 는 같은 렌더 안의 두 번째 이벤트(연타·Enter 연타)가 못 본다. ref 는 바로 보인다(#602).
  const inFlight = useRef(false)
  useEffect(() => { onBusy?.(busy) }, [busy]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onBusy?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps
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
    if (hadPending.current && !pending && requestInfo.current) { setInfo(''); requestInfo.current = false }
    hadPending.current = !!pending
  }, [pending])

  // 눌린 단추가 사라지거나(배포 → 배포 중) 잠깐 비활성이 되면 초점이 body 로 빠진다 — 결과 알림으로 둔다.
  useEffect(() => { if (finished > 0) focusSettled(error ? errorRef.current : infoRef.current, rootRef.current) }, [finished]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (job: () => Promise<string | void>, fail: string) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const msg = await job()
      if (msg) setInfo(msg)
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(koreanDetail(body?.detail, fail))
      setBusy(false)
      inFlight.current = false
      setFinished((n) => n + 1)
      return
    }
    try { await refresh() } finally { setBusy(false); inFlight.current = false; setFinished((n) => n + 1) }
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
      const deployed = (r.data as unknown as { deployed: boolean }).deployed
      requestInfo.current = !deployed
      return deployed ? `v${version} 배포를 마쳤습니다.` : `v${version} 배포를 요청했습니다. 다른 관리자의 승인을 기다립니다.`
    }, '배포하지 못했습니다.')
  }
  // 배포할 버전에서 예제용 가짜 API 를 부르는 HTTP 도구 단계의 이름을 모은다. 서버도 막지 않으니(#131) 확인창이 알린다.
  const askDeploy = async (version: number, opener: HTMLElement, held = false) => {
    if (!held) {
      if (inFlight.current) return
      inFlight.current = true
    }
    openerRef.current = opener
    setBusy(true)
    setError('')
    setInfo('')
    let steps: DemoStep[] = []
    try {
      steps = await demoSteps(flowId, version)
    } catch {
      setError('배포 전에 확인할 버전 내용을 불러오지 못했습니다. 다시 시도하세요.')
      setBusy(false)
      inFlight.current = false
      setFinished((n) => n + 1)
      return
    }
    setBusy(false)
    inFlight.current = false // 확인창을 열거나 deploy 가 다시 잡는다 — 같은 틱 안이라 사이에 낄 이벤트가 없다
    const untested = needsTestConfirm(testedTurns)
    if (untested || steps.length > 0) setConfirming({ version, untested, demo: steps.map((s) => s.name), steps })
    else void deploy(version)
  }
  // 머리 「배포」: 초안을 저장하고(같으면 새 버전 없이 마지막 버전) 그 버전으로 배포 확인을 연다.
  useEffect(() => {
    if (!deployRequest) return
    onDeployRequest?.()
    if (inFlight.current) return // 처리 중에 다시 누른 「배포」는 무시한다(#602)
    inFlight.current = true
    void (async () => {
      const opener = deployOpener?.current ?? null
      setBusy(true); setError(''); setInfo('')
      try {
        await flush?.()
        const r = await appsFlowsApiFlowsSaveVersion(flowId, { note: null }) // failure-ok: 아래 catch 가 문구를 보인다
        const version = (r.data as unknown as { version: { number: number } }).version.number
        await refresh()
        setBusy(false)
        if (version === deployedVersion) { inFlight.current = false; setInfo(`v${version}${iga(`v${version}`)} 이미 배포 중입니다. 고친 내용이 없습니다.`); setFinished((n) => n + 1); return }
        await askDeploy(version, opener ?? document.body, true)
      } catch (err) {
        const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
        setError(koreanDetail(body?.detail, '배포하지 못했습니다.'))
        setBusy(false)
        inFlight.current = false
        setFinished((n) => n + 1)
      }
    })()
  }, [deployRequest]) // eslint-disable-line react-hooks/exhaustive-deps

  // 취소·Esc 는 확인창을 연 단추로 초점을 돌려놓는다. 단추가 사라졌으면(그 사이 목록이 바뀜) 결과 알림 쪽 규칙이 받는다.
  const cancelConfirm = () => {
    setConfirming(null)
    const opener = openerRef.current
    if (opener?.isConnected) opener.focus({ preventScroll: true })
  }
  // 승인·거절 결과는 이 패널의 알림으로 알리고 초점도 거기로 둔다 — 카드는 사라지고 단추는 비활성이 된다(#537).
  const decided = (message: string) => { requestInfo.current = false; setError(''); setInfo(message); setFinished((n) => n + 1) }
  const rollback = () => run(async () => { await appsFlowsApiFlowsRollback(flowId); return '직전 버전으로 되돌렸습니다.' }, '되돌리지 못했습니다.') // failure-ok: run() 이 catch 해 문구를 보인다

  const rb = rollbackState(versions, deployedVersion)
  const rbReason = !canDeploy ? '되돌리기는 관리자만 할 수 있습니다.' : rb.reason
  // 「앞선 버전이 없다」는 이 버전이 정말 처음이자 마지막일 때만 보인다 — 더 새 버전이 있으면 단추가 꺼진 까닭이 아니라 잡음이다(#574). 툴팁에는 남는다.
  const rbShown = rb.target === null && deployedVersion !== null && versions.some((v) => v.number > deployedVersion) ? '' : rbReason

  return (
    <section ref={rootRef} aria-label="버전 이력" className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="hmi-label">버전 이력</h2>
        <span title={rbReason}>
          <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={!canDeploy || rb.disabled} aria-disabled={busy || undefined} aria-describedby={rbShown ? 'rollback-reason' : undefined} onClick={() => { if (!busy) void rollback() }}>
            <RotateCcw className="h-3.5 w-3.5" />되돌리기
          </Button>
        </span>
      </div>
      {/* 꺼진 이유는 title(마우스 올림)에만 두지 않는다 — 보이는 글이고 단추의 설명이다(#475) */}
      {rbShown && <p id="rollback-reason" className="text-xs text-muted-foreground">{rbShown}</p>}
      {canDeploy && (
        <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (!busy) void saveVersion() }}>
          <Input aria-label="버전 메모" value={note} onChange={(e) => setNote(e.target.value)} placeholder="이 버전의 메모(선택)" maxLength={500} />
          <Button type="submit" size="sm" variant="secondary" className="w-full" aria-disabled={busy || undefined}>버전 저장</Button>
        </form>
      )}
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-xs text-destructive">{error}</p>}
      {refreshFailed && <LoadError message="처리는 됐지만 버전 목록을 불러오지 못했어요." onRetry={refresh} />}
      {canDeploy && requiresApproval === null && <p className="text-xs text-muted-foreground">승인이 필요한지 확인하지 못했어요. 누르면 서버가 배포인지 요청인지 정합니다.</p>}
      {info && <p ref={infoRef} tabIndex={-1} role="status" className="text-xs text-muted-foreground">{info}</p>}
      {pending && <DeployRequestCard request={pending} canApprove={canDeploy} me={me} onDecided={onChanged} onResult={decided} />}
      {confirming !== null && (() => {
        const mode = requiresApproval === null ? '배포 또는 요청' : requiresApproval ? '배포 요청' : '배포'
        return (
          <DeployConfirm version={confirming.version} mode={mode} demo={confirming.demo} steps={confirming.steps} untested={confirming.untested} busy={busy}
            onOpenStep={onOpenStep ? (id) => { setConfirming(null); onOpenStep(id) } : undefined}
            confirmLabel={confirming.demo.length > 0 ? `가짜 API 그대로 ${mode}` : `그래도 ${mode}`}
            onConfirm={() => deploy(confirming.version)} onCancel={cancelConfirm} scope={rootRef.current} />
        )
      })()}
      {versions.length === 0 ? (
        <p className="text-xs text-muted-foreground">저장된 버전 없음</p>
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
                <p className="text-xs text-muted-foreground"><span className="break-all">{v.created_by_name ?? '알 수 없음'}</span> · <span className="whitespace-nowrap">{fmtTime(v.created_at)}</span></p>
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2" aria-label={`v${v.number} 보기`} onClick={() => onView(v.number)}>
                    <Eye className="h-3.5 w-3.5" />보기
                  </Button>
                  {v.number !== deployedVersion && (
                    <span title={act.reason}>
                      <Button type="button" size="sm" className="h-7 px-2" aria-label={`v${v.number} ${act.label}`} disabled={act.disabled} aria-disabled={busy || undefined} onClick={(e) => { if (!busy) void askDeploy(v.number, e.currentTarget) }}>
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
