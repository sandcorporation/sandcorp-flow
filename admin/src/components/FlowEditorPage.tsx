import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Code2, Rocket, Trash2 } from 'lucide-react'
import type { DeployRequestOut, FlowOut, VersionOut } from '../generated/model'
import { useFlowEditorBackend } from '@/lib/flowEditorBackend'
import { HttpError } from '../mutator'
import {
  KINDS, applyOps, displayTitles, flowLevelErrors, kindLabel, newNode,
  type FlowError, type FlowGraph, type FlowNodeJson, type PatchOp,
} from '@/lib/flowGraph'
import { fieldErrors } from '@/lib/nodeForm'
import FlowCanvas from './FlowCanvas'
import VersionsPanel from './VersionsPanel'
import type { Me } from './DeployRequestCard'
import { useVersionJobs } from '@/lib/useVersionJobs'
import NodeConfigForm from './NodeConfigForm'
import ClaimedNotice from './ClaimedNotice'
import FlowEmbedPanel from './FlowEmbedPanel'
import { DecisionLog, TestChat, useTestSession } from './TestPanel'
import InfoTip from './InfoTip'
import { useIsNarrow } from '@/lib/useIsNarrow'
import { useEmbed } from '@/lib/embed'
import { turnPath, type TestTurn } from '@/lib/testTrace'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Textarea } from './ui/textarea'
import { focusSettled } from '@/lib/focus'
import { panelProps, tabProps, tabsKeyDown } from '@/lib/tabs'
import { koreanDetail } from '@/lib/failure'
import { useFocusNext } from '@/lib/useFocusNext'

type SaveState = 'saved' | 'saving' | 'failed'
const EMPTY: FlowGraph = { nodes: [], edges: [] }

/** 편집기: 왼쪽 노드 목록 · 가운데 캔버스 · 오른쪽 패널. 모든 편집은 패치 연산으로 곧바로 초안에 저장한다. */
export default function FlowEditorPage() {
  const { id = '' } = useParams()
  const [searchParams] = useSearchParams()
  const backend = useFlowEditorBackend() // 테넌트 편집기 / 체험(/try) — 경로·인증·숨길 UI 가 여기서 갈린다(#37)
  const isAdmin = backend.useCanEdit()
  const [viewing, setViewing] = useState<{ number: number; graph: FlowGraph } | null>(null)
  const readOnly = !isAdmin || viewing !== null // 버전을 보는 동안은 초안을 고치지 못한다
  const [versions, setVersions] = useState<VersionOut[]>([])
  const [deployedVersion, setDeployedVersion] = useState<number | null>(null)
  const [pendingRequest, setPendingRequest] = useState<DeployRequestOut | null>(null)
  const [requiresApproval, setRequiresApproval] = useState<boolean | null>(null) // null = 아직·못 읽음 — 「배포」/「배포 요청」을 단정하지 않는다(#473)
  const [me, setMe] = useState<Me>(null)
  const [name, setName] = useState('')
  const [flowInfo, setFlowInfo] = useState<FlowOut | null>(null) // 임베드 칸(키·켬·기본 흐름)
  const [carriedTurns, setCarriedTurns] = useState(0) // 체험에서 옮겨 온 시험 차례 — 서버가 세어 남기고 첫 배포가 끝나면 0(#601)
  const [embedOpen, setEmbedOpen] = useState(false)
  const [graph, setGraph] = useState<FlowGraph>(EMPTY)
  const [errors, setErrors] = useState<FlowError[]>([])
  const [loaded, setLoaded] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const focusNext = useFocusNext()
  const [loadError, setLoadError] = useState('')
  const [schemas, setSchemas] = useState<Record<string, { config: object }>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const embed = useEmbed() // 임베드(#180): 뷰포트 비례 높이를 쓰지 않는다(iframe 높이 ↔ 높이 전달 순환 방지)
  const narrow = useIsNarrow() // 폰: 캔버스는 읽기만, 노드 설정·시험 대화는 하단 시트(#38)
  // 폰 체험의 첫 진입(#641)은 시험 대화 시트가 먼저다 — 닫으면 흐름 전체가 보이는 편집기다. 남의 사이트에 붙인 화면은 초점을 가져오지 않는다.
  const phoneTrial = narrow && backend.testChat && backend.firstTab === 'test'
  // 흐름 목록에서 눌러 도착하면 누른 링크가 사라져 초점이 body 로 빠진다 — 제목(h1)으로 둔다. 옮기기 안내·사용자가 옮긴 초점은 그대로 둔다(#606).
  useEffect(() => {
    if (!loaded || embed) return
    if (phoneTrial) setSheet('test') // 초점은 열린 시트가 받는다
    else focusSettled(titleRef.current, null)
  }, [loaded]) // eslint-disable-line react-hooks/exhaustive-deps
  // 시험 대화가 없는 보기(공개 흐름)는 단계 설정부터. 체험에서 옮겨 온 흐름(?claimed=1)은 시험 대화부터 — 가입 직후 바로 확인해 보게(#577).
  const firstTab = searchParams.get('claimed') === '1' ? 'test' : backend.firstTab
  const [rightTab, setRightTab] = useState<'test' | 'log' | 'config'>(backend.testChat && firstTab ? firstTab : 'config')
  const versionJobs = useVersionJobs(pendingRequest) // 버전 저장·배포 진행 상태 — 버전 패널(폰 시트)보다 오래 산다(#632). 머리 「배포」도 같이 잠근다(#602)
  const [deployWanted, setDeployWanted] = useState(false) // 머리 「배포」를 눌렀다 — 버전 패널이 받아 저장·확인창으로 이어 간다
  const deployOpener = useRef<HTMLElement | null>(null)
  const [sheet, setSheet] = useState<'config' | 'test' | 'log' | 'versions' | null>(null)
  const [highlight, setHighlight] = useState<{ nodes: Set<string>; edges: Set<string> } | null>(null)
  const [save, setSave] = useState<{ state: SaveState; message: string }>({ state: 'saved', message: '' })
  const graphRef = useRef(graph)
  graphRef.current = graph
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(0) // 보냈거나 줄 서 있는 저장 묶음 수 — 0이 돼야 「저장됨」
  // 폰에서 「버전」 시트를 닫은 사이 끝난 저장·배포는 머리에 한 번 알린다(#658). 패널이 보이는 동안 끝난 것은 패널이 알렸다.
  const [seenJob, setSeenJob] = useState(0)
  const jobPanelShown = !narrow || sheet === 'versions'
  useEffect(() => { if (jobPanelShown) setSeenJob(versionJobs.finished) }, [jobPanelShown, versionJobs.finished])
  const unseenJob = !jobPanelShown && versionJobs.finished > seenJob
  const unseenError = unseenJob ? versionJobs.error : ''
  const markVersionsTab = unseenError !== '' // 「버전」 탭의 표시등·설명
  const sheetRef = useRef<HTMLElement>(null) // 폰 하단 시트 — 캔버스가 고른 노드를 시트 위로 옮길 때 높이를 잰다(#150)
  const spotRef = useRef<(() => { x: number; y: number }) | null>(null)
  // 단계를 더하거나 지운 결과 알림(#538) — 화면과 낭독 모두에 알린다. 초점은 새 단계의 설정 머리·지운 뒤엔 캔버스로 둔다.
  const [notice, setNotice] = useState('')
  const [focusHeadId, setFocusHeadId] = useState<string | null>(null)
  const [canvasFocusTick, setCanvasFocusTick] = useState(0)
  useEffect(() => { if (canvasFocusTick > 0) document.getElementById('flow-canvas-group')?.focus({ preventScroll: true }) }, [canvasFocusTick])
  // 폰 시트(#476): 열면 시트로 초점, 닫으면 연 단추(없어졌으면 그 시트의 하단 탭)로 되돌린다.
  const sheetOpener = useRef<HTMLElement | null>(null)
  const prevSheet = useRef<typeof sheet>(null)
  useEffect(() => {
    const before = prevSheet.current
    prevSheet.current = sheet
    if (sheet) {
      const inside = !!sheetRef.current?.contains(document.activeElement)
      if (!before && !inside) sheetOpener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      // 시트 안의 칸(「단계 열기」로 온 단계 제목)이 이미 초점을 잡았으면 시트가 덮지 않는다(#633).
      // 단계 설정 시트는 고른 단계의 제목으로(#659) — 데스크톱과 같다. 단계를 고르지 않았으면 시트로.
      if (!inside) {
        const head = sheetRef.current?.querySelector<HTMLElement>('[data-step-head]')
        ;(head ?? sheetRef.current)?.focus({ preventScroll: true })
        head?.scrollIntoView?.({ block: 'nearest' })
      }
    } else if (before) {
      const opener = sheetOpener.current?.isConnected ? sheetOpener.current : document.querySelector<HTMLElement>(`[data-sheet-tab="${before}"]`)
      sheetOpener.current = null
      focusSettled(opener) // 시트가 사라지며 빠진 초점만 되돌린다 — 그 사이 다른 곳으로 옮겼으면 두고
    }
  }, [sheet])
  /** 시트 안에서: Esc 는 닫고, Tab 은 시트 안을 돈다(aria-modal). */
  const onSheetKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') { e.stopPropagation(); setSheet(null); return }
    if (e.key !== 'Tab') return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0], last = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === e.currentTarget)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }

  const load = useCallback(async (stale?: () => boolean) => {
    const d = await backend.loadFlow(id) // failure-ok: 부르는 쪽이 .catch 로 받는다
    if (stale?.()) return // 더 새 불러오기가 있다 — 늦은 응답이 그 사이 편집을 덮지 않게 버린다(#167)
    setName(d.flow.name)
    setFlowInfo(d.flow)
    setCarriedTurns(d.flow.carried_test_turns ?? 0)
    const raw = d.draft.graph as unknown as Partial<FlowGraph>
    setGraph({ nodes: raw.nodes ?? [], edges: raw.edges ?? [] })
    setErrors(d.draft.errors as FlowError[])
    setVersions(d.versions)
    setDeployedVersion(d.flow.deployed_version ?? null)
    setPendingRequest(d.pending_request ?? null)
  }, [id, backend])

  /** 버전·배포 상태만 다시 받는다(초안 그래프는 건드리지 않는다 — 줄 선 저장과 부딪히지 않게). */
  const reloadMeta = useCallback(async () => {
    const d = await backend.loadFlow(id) // failure-ok: 부르는 쪽이 .catch 로 받는다
    setCarriedTurns(d.flow.carried_test_turns ?? 0)
    setVersions(d.versions)
    setDeployedVersion(d.flow.deployed_version ?? null)
    setPendingRequest(d.pending_request ?? null)
  }, [id, backend])

  /** 배포 확인의 「단계 열기」(#609): 확인을 닫고 그 단계를 골라 설정 머리로 초점을 옮긴다. 지금 초안에 없는 단계(옛 버전의 것)는 열지 않는다. */
  const openStep = (nodeId: string) => {
    if (!graphRef.current.nodes.some((n) => n.id === nodeId)) { setNotice('이 단계는 지금 초안에 없습니다.'); return }
    setViewing(null)
    setSelectedId(nodeId)
    setRightTab('config')
    setFocusHeadId(nodeId)
    if (narrow) setSheet('config')
  }

  const viewVersion = async (n: number) => {
    try {
      const v = await backend.loadVersion!(id, n)
      setViewing({ number: n, graph: { nodes: v.graph.nodes ?? [], edges: v.graph.edges ?? [] } })
      setSelectedId(null)
    } catch { setSave({ state: 'failed', message: `v${n}을(를) 불러오지 못했습니다.` }) }
  }

  const loadAccount = useCallback(() => {
    backend.loadAccount?.().then((a) => { setMe(a.me); setRequiresApproval(a.requiresApproval) }).catch(() => setRequiresApproval(null)) // 편집은 그대로 되고 배포 권한·승인 여부는 서버가 판정한다 — 표시만 단정하지 않는다
  }, [backend])
  useEffect(loadAccount, [loadAccount])

  useEffect(() => {
    // 폼 틀(종류별 JSON 스키마). 못 받아도 「JSON」 탭으로 편집할 수 있다.
    backend.nodeSchemas().then(setSchemas).catch(() => {}) // failure-ok: 양식 틀이 없어도 「JSON」 탭으로 편집한다
  }, [backend])

  useEffect(() => {
    // StrictMode(개발 서버)는 이 효과를 두 번 돌린다 — 앞 응답만 먼저 와서 화면이 열린 뒤 뒤 응답이 편집을 지우던 경합(#167).
    let cancelled = false
    load(() => cancelled).then(() => { if (!cancelled) setLoaded(true) }).catch(() => { if (!cancelled) setLoadError('흐름을 불러오지 못했습니다.') })
    return () => { cancelled = true }
  }, [load])

  /** 화면에 먼저 반영하고, 연산을 순서대로 하나씩 보낸다. 거절되면 서버 초안으로 다시 맞춘다. */
  const commit = useCallback((ops: PatchOp[]) => {
    if (readOnly || ops.length === 0) return
    setGraph((g) => applyOps(g, ops))
    pending.current += 1
    setSave({ state: 'saving', message: '' })
    queue.current = queue.current.then(async () => {
      try {
        const r = await backend.patchDraft(id, ops)
        setErrors(r.errors)
        pending.current -= 1
        if (pending.current === 0) setSave((cur) => (cur.state === 'failed' ? cur : { state: 'saved', message: '' }))
      } catch (err) {
        const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
        pending.current -= 1
        await load().catch(() => {}) // failure-ok: 바로 아래에서 저장 실패를 알린다
        const kept = backend.keepsEditsOnFailure?.() ?? false // 세션 전 첫 저장 거절 — 고친 내용은 화면에 그대로 있다(#196)
        setSave({ state: 'failed', message: `저장하지 못했습니다${koreanDetail(body?.detail, '') ? `: ${body?.detail}` : '.'} ${kept ? '고친 내용은 화면에 남아 있고, 다음에 고칠 때 다시 저장해 봅니다.' : '서버의 초안으로 다시 맞췄습니다.'}` })
      }
    })
  }, [id, load, readOnly, backend])

  const testSession = useTestSession(id, useCallback(() => queue.current, []))
  const focusTurn = (turn: TestTurn, nodeId: string | null) => {
    setHighlight(turnPath(turn.entries))
    if (nodeId && graphRef.current.nodes.some((n) => n.id === nodeId)) setSelectedId(nodeId)
  }

  const addNode = (kind: string, at?: { x: number; y: number }, fromList = false) => {
    const g = graphRef.current
    const position = at ?? spotRef.current?.() ?? { x: 40 + (g.nodes.length % 4) * 240, y: 40 }
    const n = newNode(g, kind, position)
    commit([{ op: 'upsert_node', id: n.id, kind: n.kind, code: n.code, name: n.name, position: n.position, config: n.config }])
    setSelectedId(n.id)
    setNotice(`‘${kindLabel(kind)}’ 단계를 더했습니다.`)
    if (fromList) { setRightTab('config'); setFocusHeadId(n.id) } // 눌러서 더하면 초점이 새 단계의 설정 머리로 간다 — 같은 단추에서 Space 연타가 단계를 쌓지 않게
  }
  /** 단계를 지운 뒤: 알리고, 초점은 캔버스로(지운 단추가 사라져 body 로 빠지지 않게). */
  const afterDelete = (names: string[]) => {
    setSelectedId(null)
    setNotice(`‘${names.join('’, ‘')}’ 단계를 지웠습니다.`)
    setCanvasFocusTick((n) => n + 1)
  }

  const shownGraph = viewing?.graph ?? graph
  const shownErrors = viewing ? [] : errors
  const selected = shownGraph.nodes.find((n) => n.id === selectedId) ?? null
  const flowErrors = flowLevelErrors(errors)
  const claimed = searchParams.get('claimed') === '1'

  const tab = narrow ? sheet : rightTab
  const versionsBody = backend.versionsPanel ? (
    <VersionsPanel
      flowId={id} versions={versions} deployedVersion={deployedVersion} pending={pendingRequest}
      requiresApproval={requiresApproval} canDeploy={isAdmin} me={me} testedTurns={testSession.turns.length + carriedTurns}
      deployRequest={deployWanted} onDeployRequest={() => setDeployWanted(false)} flush={() => queue.current} deployOpener={deployOpener} jobs={versionJobs}
      onOpenStep={openStep}
      viewing={viewing?.number ?? null} onView={(n) => { viewVersion(n); setSheet(null) }}
      onChanged={() => { loadAccount(); return reloadMeta() }} // 거절되면 패널이 「처리는 됐지만 목록을 못 불러왔어요」로 알린다(#473)
    />
  ) : (
    <InfoTip label="버전 안내">{backend.versionsNote}</InfoTip>
  )
  const panelBody = (
    <>
      {tab === 'test' && <TestChat {...testSession} readOnly={readOnly} noPermission={!isAdmin} />}
      {tab === 'log' && <DecisionLog turns={testSession.turns} graph={shownGraph} onFocus={focusTurn} />}
      {tab === 'config' && (selected ? (
        <NodePanel key={selected.id} node={selected} title={displayTitles(shownGraph).get(selected.id) ?? selected.name ?? kindLabel(selected.kind)} schema={schemas[selected.kind]?.config} errors={errors} readOnly={readOnly} canDelete={!narrow} commit={commit}
          focusHead={focusHeadId === selected.id} onFocusedHead={() => setFocusHeadId(null)} onDeleted={() => afterDelete([displayTitles(shownGraph).get(selected.id) ?? selected.name ?? kindLabel(selected.kind)])} />
      ) : (
        <Overview errors={errors} graph={graph} onPick={(nid) => { setSelectedId(nid); setFocusHeadId(nid); if (narrow) setSheet('config') }} />
      ))}
      {tab === 'versions' && versionsBody}
    </>
  )
  // 호박색 경로: 판단 기록 탭에서는 고른 턴, 시험 대화 탭에서는 방금 끝난 턴(실시간 표시에서 이어진다, #240).
  const lastTurn = testSession.turns[testSession.turns.length - 1]
  const activePath = tab === 'log' ? highlight ?? undefined
    : tab === 'test' && !testSession.busy && lastTurn && lastTurn.entries.length > 0 ? turnPath(lastTurn.entries) : undefined
  const canvas = (
    <FlowCanvas
      key={viewing ? `v${viewing.number}` : 'draft'}
      graph={shownGraph}
      errors={shownErrors}
      selectedId={selectedId}
      readOnly={readOnly || narrow}
      spotRef={spotRef}
      coverRef={narrow ? sheetRef : undefined}
      openWhole={phoneTrial}
      activeNodeIds={activePath?.nodes}
      activeEdgeKeys={activePath?.edges}
      live={testSession.live}
      livePending={testSession.busy}
      onSelect={(nid) => {
        setSelectedId(nid)
        if (narrow) setSheet(nid ? 'config' : (s) => (s === 'config' ? null : s))
        else if (nid) setRightTab('config')
      }}
      onMoved={(nid, position) => commit([{ op: 'upsert_node', id: nid, position }])}
      onConnect={(from, handle, to) => commit([{ op: 'connect', from, to, handle }])}
      onDelete={(ids, cuts) => {
        commit([...ids.map((x): PatchOp => ({ op: 'delete_node', id: x })), ...cuts.map((c): PatchOp => ({ op: 'disconnect', from: c.from, handle: c.handle }))])
        if (ids.length > 0) afterDelete(ids.map((x) => displayTitles(graphRef.current).get(x) ?? x))
      }}
      onDropKind={(kind, position) => addNode(kind, { x: Math.round(position.x), y: Math.round(position.y) })}
    />
  )
  const viewingBar = viewing && (
    <div className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-2 border-b border-ink bg-raised px-3 py-1.5 text-sm" role="status">
      <span className="font-semibold text-ink">v{viewing.number} 보는 중</span>
      <span className="text-muted-foreground">읽기 전용 — 저장된 버전은 고칠 수 없습니다</span>
      <Button type="button" size="sm" variant="outline" className="ml-auto h-7" onClick={() => { const n = viewing.number; setViewing(null); focusNext({ target: () => document.querySelector<HTMLElement>(`[aria-label="v${n} 보기"]`) ?? titleRef.current }) }}>초안으로 돌아가기</Button>
    </div>
  )

  if (loadError) return <p role="alert" className="text-sm text-destructive">{loadError}</p>
  if (!loaded) return <div aria-busy="true" />

  return (
    <div className="space-y-3 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link to={backend.back.to} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-ink"><ArrowLeft className="h-4 w-4" />{backend.back.label}</Link>
        <h1 ref={titleRef} tabIndex={-1} className="font-cond text-lg font-semibold tracking-wide text-ink outline-none">{name}</h1>
        {!narrow && (
          // 캔버스·노드 목록을 건너뛰고 오른쪽 패널로 곧장 간다(#476) — Tab 수십 번을 줄인다.
          <a href="#editor-panel" className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:z-50 focus-visible:bg-raised focus-visible:px-2 focus-visible:py-1 focus-visible:text-sm focus-visible:text-ink"
            onClick={(e) => { e.preventDefault(); document.getElementById('editor-panel')?.focus() }}>패널로 건너뛰기</a>
        )}
        {backend.draftStatus && (
          <>
            {/* 세션 전 체험은 저장할 것이 없다 — 저장 상태 자리를 비운다(savedLabel === '') */}
            {(save.state !== 'saved' || backend.savedLabel?.() !== '') && (
              <span className="hmi-label flex items-center gap-1.5" role="status">
                <span className={`lamp ${save.state === 'saving' ? 'lamp-run' : save.state === 'failed' ? 'lamp-alarm' : 'lamp-ok'}`} />
                {save.state === 'saving' ? '저장 중' : save.state === 'failed' ? '저장 실패' : backend.savedLabel?.() ?? '초안 저장됨'}
              </span>
            )}
            <span className="hmi-label">{errors.length === 0 ? '검증 통과' : `검증 오류 ${errors.length}건`}</span>
          </>
        )}
        {notice && <span role="status" className="hmi-label">{notice}</span>}
        {!isAdmin && <span className="hmi-label border border-line-soft px-1.5 py-0.5">{backend.readOnlyNotice}</span>}
        {deployedVersion !== null && <span className="hmi-label flex items-center gap-1.5"><span className="lamp lamp-ok" />v{deployedVersion} 배포 중</span>}
        {backend.versionsPanel && isAdmin && !viewing && (
          <Button type="button" size="sm" className="h-7" aria-disabled={versionJobs.busy || undefined} onClick={(e) => { if (versionJobs.busy) return; deployOpener.current = e.currentTarget; if (narrow) setSheet('versions'); setDeployWanted(true) }}>
            <Rocket className="h-4 w-4" />{versionJobs.busy && versionJobs.running?.kind === 'deploy' ? '배포 중…' : '배포'}
          </Button>
        )}
        {backend.embedMenu && flowInfo && (
          <Button type="button" size="sm" variant="outline" className="h-7" aria-expanded={embedOpen} aria-label="사이트에 붙이기 메뉴" onClick={() => setEmbedOpen((o) => !o)}>
            <Code2 className="h-4 w-4" />사이트에 붙이기{flowInfo.is_public ? ' · 기본 흐름' : flowInfo.embed_enabled ? ' · 켬' : ''}
          </Button>
        )}
      </div>
      {narrow && backend.versionsPanel && (
        <div data-testid="editor-job-result">
          <p aria-live="polite" className="text-sm text-muted-foreground">{unseenJob && !unseenError ? versionJobs.info : ''}</p>
          {unseenError && <p id="editor-job-error" role="alert" className="text-sm text-destructive">{unseenError}</p>}
        </div>
      )}
      {embedOpen && flowInfo && (
        <div className="max-w-xl">
          <FlowEmbedPanel flow={flowInfo} deployed={deployedVersion !== null} canManage={isAdmin} origin={window.location.origin} onChange={setFlowInfo} />
        </div>
      )}
      {claimed && loaded && <ClaimedNotice graph={graph} />}
      {flowErrors.map((e, i) => <p key={i} role="alert" className="text-sm text-destructive">{e.message}</p>)}
      {save.state === 'failed' && <p role="alert" className="text-sm text-destructive">{save.message}</p>}

      {narrow ? (
        <>
          {/* 15rem = 머리줄·여백·제목줄(상태 표시가 붙어 두 줄로 접힐 수 있다)·아래 탭 자리. 13rem 이던 때 27px 넘쳐 문서가 끌렸다(#160) */}
          <div className={`relative ${embed ? 'h-[480px]' : 'h-[calc(100dvh-15rem)] min-h-[300px]'} min-w-0 overflow-hidden border border-line-soft bg-background`} data-testid="flow-canvas">
            {viewingBar}
            {canvas}
          </div>
          {/* 아래 탭 높이(3rem)만큼 비워 둔 자리에 두면 문서가 길어져 세로로 넘치지 않는다 */}
          <div className="h-12" aria-hidden="true" />
          {sheet && (
            <section ref={sheetRef} role="dialog" aria-modal="true" tabIndex={-1} onKeyDown={onSheetKeyDown} aria-label={SHEET_LABEL[sheet]} data-testid="phone-sheet" className="fixed inset-x-0 bottom-12 z-40 flex max-h-[62dvh] flex-col border-t-2 border-ink bg-surface shadow-lg outline-none">
              <div className="flex items-center justify-between border-b border-line-soft px-3 py-1.5">
                <h2 className="hmi-label">{SHEET_LABEL[sheet]}</h2>
                <button type="button" aria-label="시트 닫기" className="px-2 text-lg leading-none text-muted-foreground hover:text-ink" onClick={() => setSheet(null)}>×</button>
              </div>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">{panelBody}</div>
            </section>
          )}
          <nav aria-label="하단 탭" className="fixed inset-x-0 bottom-0 z-50 flex h-12 border-t-2 border-ink bg-head text-head-foreground">
            {([['config', '단계 설정'], ['test', '시험 대화'], ['log', '판단 기록'], ['versions', '버전']] as const)
              .filter(([k]) => (k === 'config') || (k === 'versions' ? backend.versionsPanel : backend.testChat))
              .map(([k, label]) => (
                <button
                  key={k} type="button" data-sheet-tab={k} aria-pressed={sheet === k} onClick={() => setSheet(sheet === k ? null : k)}
                  aria-describedby={k === 'versions' && markVersionsTab ? 'editor-job-error' : undefined}
                  className={`min-w-0 flex-1 truncate px-1 text-sm ${sheet === k ? 'border-t-2 border-run font-semibold' : 'opacity-80'}`}
                >{label}{k === 'versions' && markVersionsTab && <span aria-hidden="true" className="lamp lamp-alarm ml-1 inline-block" />}</button>
              ))}
          </nav>
        </>
      ) : (
      <div data-embed-grid={embed || undefined} className={`grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)_300px] ${embed ? 'lg:h-[640px]' : 'lg:min-h-[480px] lg:flex-1'}`}>
        <aside className="min-w-0 space-y-4 border border-line-soft bg-surface p-3 lg:flex lg:min-h-0 lg:flex-col lg:space-y-0 lg:gap-3 lg:overflow-hidden">
          <section aria-label="단계 목록" className="space-y-2 lg:max-h-[38%] lg:shrink-0 lg:overflow-y-auto">
          <h2 className="hmi-label">단계 목록</h2>
          {readOnly ? (
            <ul className="space-y-1 text-sm">
              {shownGraph.nodes.map((n) => (
                <li key={n.id}><button type="button" className="w-full break-words text-left hover:underline" onClick={() => setSelectedId(n.id)}>{n.name || kindLabel(n.kind)}</button></li>
              ))}
            </ul>
          ) : (
            <>
              <ul className="grid grid-cols-2 gap-1">
                {KINDS.map((k) => (
                  <li key={k.kind}>
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => { e.dataTransfer.setData('application/x-flow-kind', k.kind); e.dataTransfer.effectAllowed = 'copy' }}
                      onClick={() => addNode(k.kind, undefined, true)}
                      title={k.hint}
                      className="w-full truncate border border-line-soft bg-raised px-2 py-1.5 text-left text-xs hover:bg-accent"
                    >
                      {k.label}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          </section>
          <div className="border-t border-line-soft pt-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            {versionsBody}
          </div>
        </aside>

        <div className={`relative h-[420px] min-w-0 overflow-hidden border border-line-soft bg-background lg:h-auto lg:min-h-0 ${embed ? 'order-first lg:order-none' : ''}`} data-testid="flow-canvas">
          {viewingBar}
          {canvas}
        </div>

        <aside id="editor-panel" tabIndex={-1} className="min-w-0 space-y-3 border border-line-soft bg-surface p-3 outline-none lg:min-h-0 lg:overflow-y-auto" aria-label={RIGHT_TABS.find(([k]) => k === rightTab)?.[1]}>
          <div role="tablist" aria-label="편집 패널" className="flex border-b border-line-soft">
            {RIGHT_TABS.filter(([k]) => k === 'config' || backend.testChat).map(([k, label], _i, shown) => (
              <button
                key={k} type="button" {...tabProps('editor-right', k, rightTab)} onClick={() => setRightTab(k)}
                onKeyDown={(e) => tabsKeyDown(e, shown.map(([x]) => x), rightTab, setRightTab, 'editor-right')}
                className={`px-3 py-1.5 text-sm ${rightTab === k ? 'border-b-2 border-ink font-semibold text-ink' : 'text-muted-foreground'}`}
              >{label}</button>
            ))}
          </div>
          <div {...panelProps('editor-right', rightTab)}>{panelBody}</div>
        </aside>
      </div>
      )}
    </div>
  )
}

const RIGHT_TABS = [['test', '시험 대화'], ['log', '판단 기록'], ['config', '단계 설정']] as const
const SHEET_LABEL = { config: '단계 설정', test: '시험 대화', log: '판단 기록', versions: '버전' } as const

function Overview({ errors, graph, onPick }: { errors: FlowError[]; graph: FlowGraph; onPick: (id: string) => void }) {
  const titles = displayTitles(graph)
  return (
    <div className="space-y-2">
      <h2 className="hmi-label">검증</h2>
      {errors.length === 0 ? (
        <p className="text-sm text-muted-foreground">오류가 없습니다.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {errors.map((e, i) => {
            const n = graph.nodes.find((x) => x.id === e.node_id)
            return (
              <li key={i} className="border-l-2 border-alarm pl-2">
                {n ? <button type="button" className="font-semibold underline" onClick={() => onPick(n.id)}>{titles.get(n.id)}</button> : <span className="font-semibold">흐름</span>}
                <p data-code={e.code} className="text-muted-foreground">{e.message}</p>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** 노드 하나의 설정: 이름 + 「양식」(종류별) / 「JSON」 탭. 저장은 어느 쪽이든 config 통째 교체. */
function NodePanel({ node, title, schema, errors, readOnly, canDelete, commit, onDeleted, focusHead, onFocusedHead }: {
  node: FlowNodeJson; title: string; schema?: object; errors: FlowError[]; readOnly: boolean; canDelete: boolean; commit: (ops: PatchOp[]) => void; onDeleted: () => void
  focusHead: boolean; onFocusedHead: () => void
}) {
  const headRef = useRef<HTMLHeadingElement>(null)
  // 단계를 더하거나 검증 오류 항목을 눌러 이 패널이 열리면 머리로 초점을 둔다(#538) — 눌렀던 단추가 사라져도 body 로 빠지지 않는다.
  useEffect(() => {
    if (!focusHead) return
    headRef.current?.focus({ preventScroll: true })
    headRef.current?.scrollIntoView?.({ block: 'nearest' }) // 폰 시트는 앞 탭의 스크롤이 남아 제목이 가려질 수 있다
    onFocusedHead()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusHead])
  const pretty = JSON.stringify(node.config ?? {}, null, 2)
  const [text, setText] = useState(pretty)
  const [nameDraft, setNameDraft] = useState(node.name ?? '')
  const [problem, setProblem] = useState('')
  const [tab, setTab] = useState<'form' | 'json'>('form')
  const { byPath, general } = fieldErrors(errors.filter((e) => e.node_id === node.id))
  const showForm = tab === 'form' && schema !== undefined

  useEffect(() => setText(pretty), [pretty])

  const apply = () => {
    let parsed: unknown
    try { parsed = JSON.parse(text) } catch (e) { setProblem(`원본 형식이 올바르지 않습니다: ${(e as Error).message}`); return }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) { setProblem('원본 형식이 올바르지 않습니다: 객체({ … })여야 합니다.'); return }
    setProblem('')
    commit([{ op: 'upsert_node', id: node.id, config: parsed as Record<string, unknown> }])
  }

  const nodeTabs = ['form', 'json'] as const
  const nodeTab = showForm ? 'form' : 'json'
  const tabButton = (id: 'form' | 'json', label: string) => (
    <button
      type="button" {...tabProps('node', id, nodeTab)} onClick={() => setTab(id)}
      onKeyDown={(e) => tabsKeyDown(e, nodeTabs, nodeTab, setTab, 'node')}
      className={`border-b-2 px-3 py-1 text-sm ${(id === 'form') === showForm ? 'border-ink font-semibold text-ink' : 'border-transparent text-muted-foreground hover:text-ink'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-3">
      <div>
        <p className="hmi-code text-muted-foreground" data-code={node.code}>{kindLabel(node.kind)}</p>
        <h2 ref={headRef} data-step-head tabIndex={-1} className="font-cond text-base font-semibold text-ink outline-none">{title}</h2>
      </div>
      {general.length > 0 && (
        <div role="alert" className="space-y-1 text-sm">
          {general.map((e, i) => <p key={i} data-code={e.code} className="border-l-2 border-alarm pl-2 text-muted-foreground">{e.message}</p>)}
        </div>
      )}
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <Label htmlFor="node-name">이름</Label>
          {node.name && title !== node.name && <InfoTip label="표시 이름">같은 이름이 여럿이라 목록·캔버스에는 「{title}」로 구분해 보입니다.</InfoTip>}
        </div>
        <Input
          id="node-name"
          value={nameDraft}
          readOnly={readOnly}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={() => { if (!readOnly && nameDraft !== (node.name ?? '')) commit([{ op: 'upsert_node', id: node.id, name: nameDraft }]) }}
        />
      </div>
      {schema !== undefined && <div role="tablist" aria-label="설정 방식" className="flex border-b border-line-soft">{tabButton('form', '양식')}{tabButton('json', '원본')}</div>}
      <div {...(schema !== undefined ? panelProps('node', nodeTab) : {})}>
      {showForm ? (
        <NodeConfigForm
          kind={node.kind} schema={schema} config={node.config ?? {}} readOnly={readOnly} errors={byPath}
          onChange={(next) => commit([{ op: 'upsert_node', id: node.id, config: next }])}
        />
      ) : (
        <div className="space-y-1">
          <Label htmlFor="node-config">설정 원본</Label>
          <Textarea id="node-config" className="hmi-code min-h-[180px] w-full" value={text} readOnly={readOnly} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          {!readOnly && <Button type="button" size="sm" onClick={apply}>설정 적용</Button>}
        </div>
      )}
      </div>
      {!readOnly && canDelete && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => { commit([{ op: 'delete_node', id: node.id }]); onDeleted() }}><Trash2 className="h-4 w-4" />단계 삭제</Button>
        </div>
      )}
    </div>
  )
}
