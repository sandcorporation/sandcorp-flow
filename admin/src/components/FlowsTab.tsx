import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Archive, Code2, Plus } from 'lucide-react'
import { appsFlowsApiDeployRequestsList, appsFlowsApiFlowsArchive, appsFlowsApiFlowsCreate, appsFlowsApiFlowsList } from '../generated/endpoints/flows/flows'
import { appsTenantsApiMemberMe } from '../generated/endpoints/tenant-members/tenant-members'
import type { DeployRequestOut, FlowOut } from '../generated/model'
import DeployRequestCard, { type Me } from './DeployRequestCard'
import FlowEmbedPanel from './FlowEmbedPanel'
import { HttpError } from '../mutator'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import { useIsAdmin } from '../lib/useAgentRole'
import { focusSettled } from '../lib/focus'
import { useArrivalFocus } from '../lib/useArrivalFocus'
import { useLoad } from '../lib/useLoad'
import { useAnnouncer } from '../lib/useAnnouncer'
import { formatDateTime } from '../lib/dateFormat'
import LoadError from './LoadError'

const fmt = formatDateTime

/** 흐름 목록 + 새 흐름 + 보관. 쓰기(만들기·보관)는 flow.edit 가 있는 Admin 만 보인다. */
export default function FlowsTab() {
  const canEdit = useIsAdmin()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const errorRef = useRef<HTMLParagraphElement>(null)
  const [errorTick, setErrorTick] = useState(0) // 오류가 새로 올 때마다 올라 — 눌린 단추가 처리 중 잠겨 초점이 body 로 빠졌으면 오류 알림으로 둔다(#606)
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => { if (errorTick > 0) focusSettled(errorRef.current, formRef.current) }, [errorTick])
  const [busy, setBusy] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [embedId, setEmbedId] = useState<string | null>(null) // 임베드 패널이 펼쳐진 행
  // 보관 확인 전환(#659): 눌린 단추가 사라진다 — 열면 「보관 확인」, 취소하면 그 행의 「보관」, 행이 사라지면 목록 제목.
  const titleRef = useRef<HTMLHeadingElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelled = useRef<string | null>(null)
  const archived = useRef(false)
  useArrivalFocus(true, () => titleRef.current)
  useEffect(() => {
    // 다른 요청 중이면 확인 단추가 비활성이다 — 경고 문구에 둔다(#680).
    if (confirmId) { focusSettled(confirmRef.current?.disabled ? document.getElementById(`archive-warn-${confirmId}`) : confirmRef.current, null); return }
    if (cancelled.current) focusSettled(document.querySelector<HTMLElement>(`[data-archive="${cancelled.current}"]`), null)
    else if (archived.current) focusSettled(titleRef.current, null)
    cancelled.current = null
    archived.current = false
  }, [confirmId])
  // 승인·거절한 카드는 사라진다 — 결과를 알리고 초점을 거기로 둔다(#537)
  const [decision, setDecision] = useState('')
  const { region: archivedRegion, announce: say } = useAnnouncer() // 보관하면 줄만 사라진다 — 말로 알린다(#682)
  const decisionRef = useRef<HTMLParagraphElement>(null)
  const zoneRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (decision) focusSettled(decisionRef.current, zoneRef.current) }, [decision])

  const [me, setMe] = useState<Me>(null)

  const flowList = useLoad<FlowOut[]>(async () => (await appsFlowsApiFlowsList()).data as unknown as FlowOut[], [], '흐름 목록을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.')
  const flows = flowList.data
  const setFlows = flowList.setData
  // 배포 요청 목록은 flow.approve(Admin)만 — Member 는 부르지 않는다(403, #371). 승인 대기 여부는 흐름 행 배지로 본다.
  // 역할은 늦게 알려진다(처음엔 null) — 알려지면 deps 가 바뀌어 다시 받는다.
  const requestList = useLoad<DeployRequestOut[]>(
    async () => (canEdit ? ((await appsFlowsApiDeployRequestsList({ status: 'pending' })).data as unknown as DeployRequestOut[]) : []),
    [canEdit], '배포 요청 목록을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.')
  const requests = requestList.data ?? []
  // 승인·거절 뒤: 둘 다 다시 받는다. 실패는 카드가 「처리는 됐지만 목록을 불러오지 못했어요 + 다시 시도」로 알린다(#473).
  const loadAll = async () => (await Promise.all([flowList.refetch(), requestList.refetch()])).every(Boolean)
  useEffect(() => {
    appsTenantsApiMemberMe().then((r) => setMe({ user_id: r.data.user_id })).catch(() => {}) // failure-ok: 본인 요청 표시만 빠진다 — 승인 권한은 서버가 판정한다
  }, [])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setError('')
    try {
      const r = await appsFlowsApiFlowsCreate({ name: name.trim() })
      navigate(`/tenant/flows/${(r.data as unknown as FlowOut).id}`)
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(body?.detail ?? '흐름을 만들지 못했습니다.')
      setErrorTick((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  const archive = async (id: string) => {
    setBusy(true)
    setError('')
    try {
      await appsFlowsApiFlowsArchive(id)
      say(`${flows?.find((f) => f.id === id)?.name} 흐름을 보관했습니다.`)
      archived.current = true
      setFlows((cur) => cur && cur.filter((f) => f.id !== id))
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(body?.detail ?? '흐름을 보관하지 못했습니다.')
      setErrorTick((n) => n + 1)
    } finally {
      setConfirmId(null)
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 ref={titleRef} tabIndex={-1} className="font-cond text-lg font-semibold tracking-wide text-ink outline-none">흐름</h1>
      </div>
      {canEdit && (
        <Card>
          <CardHeader><CardTitle>새 흐름</CardTitle></CardHeader>
          <CardContent>
            <form ref={formRef} onSubmit={create} className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 basis-56 space-y-1">
                <Label htmlFor="new-flow-name">새 흐름 이름</Label>
                <Input id="new-flow-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} />
              </div>
              <Button type="submit" disabled={busy || !name.trim()}><Plus className="h-4 w-4" />만들기</Button>
            </form>
          </CardContent>
        </Card>
      )}
      {archivedRegion}
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive outline-none">{error}</p>}
      {requestList.error && <LoadError message={requestList.error} onRetry={requestList.reload} />}
      {flowList.error && <LoadError message={flowList.error} onRetry={flowList.reload} />}
      <div ref={zoneRef} className="space-y-2">
      {decision && <p ref={decisionRef} tabIndex={-1} role="status" className="text-xs text-muted-foreground outline-none">{decision}</p>}
      {requests.length > 0 && (
        <section aria-label="배포 요청" className="space-y-2">
          <h2 className="hmi-label">배포 요청 · 승인 대기 {requests.length}건</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {requests.map((r) => <DeployRequestCard key={r.id} request={r} showFlow canApprove={canEdit} me={me} onDecided={loadAll} onResult={setDecision} />)}
          </div>
        </section>
      )}
      </div>
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>이름</TableHead><TableHead>배포</TableHead><TableHead>수정</TableHead><TableHead aria-label="사이트에 붙이기" />{canEdit && <TableHead aria-label="보관" />}</TableRow></TableHeader>
            <TableBody>
              {flows?.map((f) => (
                <Fragment key={f.id}>
                <TableRow>
                  <TableCell><Link className="font-medium text-ink underline underline-offset-4" to={`/tenant/flows/${f.id}`}>{f.name}</Link></TableCell>
                  <TableCell>
                    <Badge variant={f.deployed_version ? 'default' : 'secondary'}>{f.deployed_version ? `v${f.deployed_version} 배포 중` : '배포 전'}</Badge>
                    {f.has_pending_request && <Badge variant="secondary" className="ml-1">승인 대기</Badge>}
                  </TableCell>
                  <TableCell className="hmi-code text-muted-foreground">{fmt(f.updated_at)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {f.is_public && <Badge variant="secondary" className="mr-1">기본 흐름</Badge>}
                    {f.embed_enabled && !f.is_public && <Badge variant="default" className="mr-1">사이트에 붙이기 켬</Badge>}
                    <Button type="button" size="sm" variant="outline" aria-expanded={embedId === f.id} aria-label={`${f.name} 사이트에 붙이기`}
                      onClick={() => setEmbedId(embedId === f.id ? null : f.id)}><Code2 className="h-4 w-4" />사이트에 붙이기</Button>
                  </TableCell>
                  {canEdit && (
                    <TableCell className="text-right">
                      {f.is_public ? null : confirmId === f.id ? (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span id={`archive-warn-${f.id}`} tabIndex={-1} className="text-xs text-muted-foreground">
                            {f.embed_enabled
                              ? '이 흐름에 붙여 둔 코드가 멈춥니다. 보관하면 사이트에 붙이기가 꺼져 키 주소가 열리지 않습니다. 목록에서 사라지고 대화 기록은 남습니다.'
                              : '보관하면 목록에서 사라집니다. 대화 기록은 남습니다.'}
                          </span>
                          <Button ref={confirmRef} type="button" size="sm" variant="destructive" disabled={busy} aria-label="보관 확인" aria-describedby={`archive-warn-${f.id}`} onClick={() => archive(f.id)}>보관</Button>
                          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { cancelled.current = f.id; setConfirmId(null) }}>취소</Button>
                        </div>
                      ) : (
                        <Button type="button" size="sm" variant="outline" aria-label={`${f.name} 보관`} data-archive={f.id} onClick={() => setConfirmId(f.id)}><Archive className="h-4 w-4" />보관</Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
                {embedId === f.id && (
                  <TableRow>
                    <TableCell colSpan={canEdit ? 5 : 4} className="whitespace-normal">
                      <div className="max-w-xl">
                        <FlowEmbedPanel flow={f} deployed={f.deployed_version != null} canManage={canEdit} origin={window.location.origin}
                          onChange={(next) => { setFlows((cur) => cur && cur.map((x) => (x.id === next.id ? next : next.is_public ? { ...x, is_public: false } : x))) }} />
                      </div>
                    </TableCell>
                  </TableRow>
                )}
                </Fragment>
              ))}
              {flows && flows.length === 0 && <TableRow><TableCell colSpan={canEdit ? 5 : 4} className="text-center text-muted-foreground">아직 흐름이 없습니다.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
