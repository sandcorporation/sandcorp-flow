import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, applyNodeChanges,
  useNodesInitialized, useReactFlow, useUpdateNodeInternals, type Connection, type Edge, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useAppTheme } from '../hooks/useAppTheme'
import { useIsNarrow } from '@/lib/useIsNarrow'
import { FLOW_ARIA_LABELS } from '@/lib/flowAriaLabels'
import { nodeBadge, type NodeBadge } from '@/lib/nodeBadge'
import { liveEdgeKeys, type LiveRun, type LiveStatus } from '@/lib/liveRun'
import {
  DEFAULT_HANDLE, edgeKey, errorsByNode, fitViewport, panIntoView, kindLabel, nodeStyle, nodeSummary, outHandles, pathTo,
  type FlowError, type FlowGraph, type FlowNodeJson, handleLabel, displayTitles, edgeAriaLabel,
} from '@/lib/flowGraph'

/** 카드 한 장. 가드레일=황·흑 경고띠 머리, 사람 넘김=적색 점선 테두리(시안 .node.guard / .node.human). */
type CardData = { node: FlowNodeJson; title: string; errors: FlowError[]; active: boolean; selected: boolean; readOnly: boolean; live: LiveStatus | null; badge: NodeBadge | null; cursor: boolean }

const LIVE_LABEL: Record<LiveStatus, string> = { running: '실행 중', done: '끝남', error: '오류' }

function FlowNodeCard({ data }: NodeProps<Node<CardData>>) {
  const { node, title, errors, active, selected, readOnly, live, badge, cursor } = data
  const style = nodeStyle(node.kind)
  const handles = outHandles(node)
  const bar = style === 'guard' ? 'hazard-stripe text-[#121412]' : style === 'human' ? 'bg-alarm text-white' : 'bg-head text-head-foreground'
  const box = [
    'relative w-[180px] overflow-visible border bg-raised text-left',
    style === 'human' ? 'border-dashed border-alarm' : 'border-ink',
    active ? 'outline outline-[3px] outline-run'
      : live === 'running' ? 'live-pulse outline outline-[3px] outline-run'
      : live === 'error' ? 'outline outline-[3px] outline-alarm'
      : selected ? 'outline outline-2 outline-offset-2 outline-ink' : '',
    cursor ? 'ring-2 ring-ring ring-offset-2 ring-offset-background' : '', // 키보드 커서(#476) — 캔버스가 초점을 가졌을 때만
  ].join(' ')
  return (
    <div id={nodeDomId(node.id)} className={box} data-node-id={node.id} data-style={style} data-active={active ? "true" : undefined} data-live={live ?? undefined} style={{ minHeight: handles.length > 1 ? undefined : 78 }}>
      {badge && (
        // 카드 위에 뜨는 작은 표. 클릭·끌기·연결을 막지 않게 pointer-events 를 끄고, 폰 폭에서는 감춘다(#241).
        <div
          data-testid="node-badge" aria-label={`${title} ${badge.text}`} title={badge.text}
          className="pointer-events-none absolute bottom-full left-0 mb-1 flex max-w-[260px] flex-col border border-line-soft bg-raised px-1.5 py-0.5 font-mono text-[0.85rem] leading-tight text-muted-foreground max-sm:hidden"
        >
          <span className="truncate">
            {badge.times && <b className="mr-1 text-ink">{badge.times}</b>}
            <span data-badge="time">{badge.time}</span>
            {badge.tokens && <span data-badge="tokens">{` · 토큰 ${badge.tokens}`}</span>}
            {badge.cost && <span data-badge="cost" title={badge.costNote ?? undefined}>{` · ${badge.cost}`}</span>}
          </span>
          {badge.summary && <span data-badge="summary" className="truncate text-ink">{badge.summary}</span>}
        </div>
      )}
      {node.kind !== 'start' && <Handle type="target" position={Position.Left} isConnectable={!readOnly} />}
      <div className={`flex items-center gap-1.5 px-2 py-1 text-[0.85rem] font-medium ${bar}`}>
        <span className={style === 'guard' ? 'flex items-center gap-1.5 bg-hazard px-1' : 'flex items-center gap-1.5'}>
          <span className={`lamp ${active || live === 'running' ? 'lamp-run' : errors.length || live === 'error' ? 'lamp-alarm' : 'lamp-ok'}`} />
          <span>{kindLabel(node.kind)}</span>
        </span>
        {live && (
          <span
            role="img" aria-label={`${title} ${LIVE_LABEL[live]}`} data-live-mark={live}
            className={`ml-auto px-1 font-mono text-[0.85rem] ${live === 'done' ? 'bg-raised text-ok' : live === 'error' ? 'bg-alarm text-white' : 'live-blink bg-run text-[#121412]'}`}
          >
            {live === 'done' ? '✓' : live === 'error' ? '✕' : '…'}
          </span>
        )}
        {errors.length > 0 && (
          <span
            role="img"
            aria-label={`${title} 오류 ${errors.length}건`}
            title={errors.map((e) => e.message).join('\n')}
            className="ml-auto bg-alarm px-1 font-mono text-[0.85rem] text-white"
          >
            ! {errors.length}
          </span>
        )}
      </div>
      <h5 className="mx-2 mt-1.5 truncate text-[0.95rem] font-semibold text-ink">{title}</h5>
      <p className="mx-2 mt-0.5 mb-2 line-clamp-2 break-all text-[0.85rem] leading-snug text-muted-foreground">{nodeSummary(node)}</p>
      {handles.length === 0 ? null : handles.length === 1 ? (
        <Handle id={handles[0]} type="source" position={Position.Right} style={{ top: '50%' }} isConnectable={!readOnly} />
      ) : (
        // 갈래가 여럿이면 제목·요약 아래에 갈래마다 한 줄을 따로 둔다 — 제목과 갈래 이름이 겹치지 않는다(#98).
        <div className="mb-1 border-t border-line-soft pt-0.5" data-testid="exit-rows">
          {handles.map((h) => (
            <div key={h} className="relative flex h-5 items-center justify-end pr-3">
              <span className="hmi-code truncate text-[0.85rem] text-muted-foreground" data-exit={h}>{handleLabel(h)}</span>
              <Handle id={h} type="source" position={Position.Right} style={{ top: '50%' }} isConnectable={!readOnly} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const nodeTypes = { flow: FlowNodeCard }
/** 키보드 커서(aria-activedescendant)가 가리키는 카드의 DOM id. */
export const nodeDomId = (id: string) => `flow-node-${id}`
/** 맞춤 보기가 내려가는 가장 작은 배율. 카드의 가장 작은 글자(13.6px)가 12px 아래로 줄지 않게 한다(#607) — 단계가 넘치면 줄이지 않고 끌어서 본다. */
const FIT_MIN_ZOOM = 0.9
/** 처음 열 때도 같은 배율을 지킨다 — 글자를 읽을 수 없게 줄여 다 보이게 하는 것보다 왼쪽(시작 단계)부터 읽히게 한다(#607, 전엔 #577 이 0.2 까지 줄였다). */
const OPEN_MIN_ZOOM = FIT_MIN_ZOOM
/** 폰 체험의 첫 진입은 글자 크기보다 흐름 전체의 모양이 먼저다(#641) — React Flow 의 가장 작은 배율까지 줄여 다 보인다. */
const WHOLE_MIN_ZOOM = 0.1

export type FlowCanvasProps = {
  graph: FlowGraph
  errors: FlowError[]
  selectedId: string | null
  readOnly: boolean
  /** 호박색으로 강조할 노드·선(시험 대화의 실행 경로 등, #30). 없으면 고른 노드까지 오는 길을 강조한다. */
  activeNodeIds?: ReadonlySet<string>
  activeEdgeKeys?: ReadonlySet<string>
  /** 시험 대화의 실시간 실행 상태(#240): 실행 중·끝남·오류와 지나간 선. `livePending`이면(턴 진행 중) 지나간 선이 흐른다. */
  live?: LiveRun
  livePending?: boolean
  onSelect: (id: string | null) => void
  onMoved: (id: string, position: { x: number; y: number }) => void
  onConnect: (from: string, handle: string, to: string) => void
  onDelete: (nodeIds: string[], edgesToCut: { from: string; handle: string }[]) => void
  onDropKind: (kind: string, position: { x: number; y: number }) => void
  /** 지금 보이는 캔버스에서 다른 노드와 겹치지 않는 빈 자리를 돌려주는 함수를 여기에 채운다(노드 목록의 눌러서 더하기용). */
  spotRef?: MutableRefObject<(() => { x: number; y: number }) | null>
  /** 폰: 캔버스 아래를 덮는 하단 시트(#150). 노드를 고르면 그 노드를 시트 위 남은 영역 안으로 옮긴다. 없으면(넓은 폭) 건드리지 않는다. */
  coverRef?: RefObject<HTMLElement | null>
  /** 처음 열 때 흐름 전체가 보이게 맞춘다(#641). 한 번뿐이라 그 뒤의 확대·이동은 그대로 남는다. */
  openWhole?: boolean
}

function Inner(p: FlowCanvasProps) {
  const { graph, errors, selectedId, readOnly } = p
  const rf = useReactFlow()
  const theme = useAppTheme()
  const narrow = useIsNarrow()
  const wrap = useRef<HTMLDivElement>(null)
  const fitOnMount = useRef(graph.nodes.length > 0) // 빈 흐름에 첫 노드를 더할 때 화면이 튀지 않게, 처음부터 노드가 있을 때만 맞춘다
  const nodesRef = useRef(graph.nodes)
  nodesRef.current = graph.nodes
  useEffect(() => {
    if (!p.spotRef) return
    p.spotRef.current = () => {
      const r = wrap.current?.getBoundingClientRect()
      const tl = rf.screenToFlowPosition({ x: (r?.left ?? 0) + 24, y: (r?.top ?? 0) + 24 })
      const br = rf.screenToFlowPosition({ x: (r?.right ?? 600) - 24, y: (r?.bottom ?? 400) - 24 })
      const W = 210, H = 130 // 카드 180×(78~) + 여백
      const hit = (x: number, y: number) => nodesRef.current.some((n) => Math.abs(n.position.x - x) < W - 20 && Math.abs(n.position.y - y) < H - 30)
      for (let y = Math.round(tl.y); y + H <= br.y; y += H) {
        for (let x = Math.round(tl.x); x + W <= br.x; x += W) if (!hit(x, y)) return { x, y }
      }
      const k = nodesRef.current.length
      return { x: Math.round(tl.x) + (k % 6) * 30, y: Math.round(tl.y) + (k % 6) * 30 }
    }
  }, [p.spotRef, rf])
  // 키보드(#476): 캔버스 전체가 tab stop 하나다. 안의 노드·선은 tab stop 이 아니고, 방향키로 커서(aria-activedescendant)를 옮겨
  // Enter 로 고른다. 노드마다 tab stop 이면 노드가 많을수록 편집기 Tab 이 수십 번이 된다.
  const [focused, setFocused] = useState(false)
  const [cursor, setCursor] = useState<string | null>(null)
  useEffect(() => { if (selectedId) setCursor(selectedId) }, [selectedId])
  const readingOrder = useMemo(() => [...graph.nodes].sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y).map((n) => n.id), [graph.nodes])
  const cursorId = cursor && readingOrder.includes(cursor) ? cursor : null
  const onCanvasKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || readingOrder.length === 0) return
    const i = cursorId ? readingOrder.indexOf(cursorId) : -1
    let next: number | null = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = i < 0 ? 0 : Math.min(i + 1, readingOrder.length - 1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = i < 0 ? readingOrder.length - 1 : Math.max(i - 1, 0)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = readingOrder.length - 1
    else if ((e.key === 'Enter' || e.key === ' ') && cursorId) { e.preventDefault(); p.onSelect(cursorId); return }
    else return
    e.preventDefault()
    setCursor(readingOrder[next])
  }
  // 커서가 화면 밖 노드로 가면 보이게 옮긴다.
  useEffect(() => {
    if (!focused || !cursorId) return
    const el = wrap.current
    const node = el?.querySelector(`.react-flow__node[data-id="${CSS.escape(cursorId)}"]`)
    if (!el || !node) return
    const c = el.getBoundingClientRect()
    const move = panIntoView(node.getBoundingClientRect(), { left: c.left, right: c.right, top: c.top, bottom: c.bottom }, 12)
    if (!move) return
    const v = rf.getViewport()
    void rf.setViewport({ x: v.x + move.dx, y: v.y + move.dy, zoom: v.zoom }, { duration: 150 })
  }, [cursorId, focused, rf])

  const byNode = useMemo(() => errorsByNode(errors), [errors])
  const titles = useMemo(() => displayTitles(graph), [graph])
  const path = useMemo(() => (selectedId ? pathTo(graph, selectedId) : { nodes: new Set<string>(), edges: new Set<string>() }), [graph, selectedId])
  const activeNodes = p.activeNodeIds ?? path.nodes
  const activeEdges = p.activeEdgeKeys ?? path.edges

  // 그래프(저장된 모양)가 바뀌면 카드 데이터를 새로 만들되, 측정값·끌고 있는 위치는 이어 간다.
  const build = (prev: Node<CardData>[]): Node<CardData>[] =>
    graph.nodes.map((n) => {
      const old = prev.find((x) => x.id === n.id)
      return {
        ...(old ?? {}),
        id: n.id,
        type: 'flow',
        position: old?.dragging ? old.position : n.position,
        draggable: !readOnly,
        focusable: false, // 노드마다 tab stop 이 되지 않게 — 캔버스 전체가 하나(#476)
        selected: n.id === selectedId,
        data: { cursor: focused && n.id === cursorId, node: n, title: titles.get(n.id) ?? n.id, errors: byNode.get(n.id) ?? [], active: activeNodes.has(n.id) && p.activeNodeIds !== undefined, selected: n.id === selectedId, readOnly, live: p.live?.nodes[n.id]?.status ?? null, badge: nodeBadge(p.live?.nodes[n.id]) },
      }
    })
  const [rfNodes, setRfNodes] = useState<Node<CardData>[]>(() => build([])) // 첫 그림부터 노드가 있어야 맞춤 보기가 맞게 계산된다
  useEffect(() => {
    setRfNodes(build)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, titles, byNode, selectedId, readOnly, activeNodes, p.activeNodeIds, p.live, focused, cursorId])

  // 크기는 재었는데 손잡이 자리(handleBounds)가 비어 버린 노드를 다시 재게 한다(#128).
  // 카드 데이터를 새로 만드는 것(build)과 React Flow의 측정 갱신이 한 렌더 안에서 겹치면, 측정값 없는 옛 노드가 한 번 채택되며
  // handleBounds 가 지워지고 다음 노드는 측정값을 들고 와 「잰 노드」로 보인다. React Flow 는 크기가 그대로면 다시 재지 않아
  // 그 노드에 닿는 선이 store 에는 있는데 그려지지 않는다(선 잇기 직후·새로고침 직후 선 0개). 그런 노드만 골라 강제로 다시 잰다.
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    const stale = rfNodes.filter((n) => n.measured && !rf.getInternalNode(n.id)?.internals.handleBounds).map((n) => n.id)
    if (stale.length > 0) updateNodeInternals(stale)
  }, [rfNodes, rf, updateNodeInternals])

  const liveEdges = useMemo(() => (p.live ? liveEdgeKeys(p.live) : new Set<string>()), [p.live])
  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const handle = e.handle || DEFAULT_HANDLE
        const to = graph.nodes.find((n) => n.id === e.to)
        const human = to?.kind === 'handoff' || handle === 'handoff'
        const on = activeEdges.has(edgeKey(e))
        const passed = !on && liveEdges.has(edgeKey(e))
        const color = on ? 'hsl(var(--flow-run))' : passed ? 'hsl(var(--flow-ok))' : human ? 'hsl(var(--flow-alarm))' : 'hsl(var(--flow-muted))'
        return {
          id: edgeKey(e),
          source: e.from,
          sourceHandle: handle,
          target: e.to,
          label: handle === DEFAULT_HANDLE ? undefined : handleLabel(handle),
          ariaLabel: edgeAriaLabel(graph, e, titles),
          labelStyle: { fontFamily: 'var(--flow-font-mono)', fontSize: 10.5, fill: human ? 'hsl(var(--flow-alarm))' : 'hsl(var(--flow-text))' },
          labelBgStyle: { fill: 'hsl(var(--flow-bg))' },
          animated: passed && p.livePending === true,
          data: { live: passed },
          style: { stroke: color, strokeWidth: on ? 3 : passed ? 2.5 : 1.5, strokeDasharray: human ? '7 4' : undefined },
          markerEnd: { type: MarkerType.ArrowClosed, color },
          deletable: !readOnly,
          focusable: false,
        }
      }),
    [graph, titles, activeEdges, readOnly, liveEdges, p.livePending],
  )

  /** 맞춤 보기. 노드 글자가 읽히는 배율(FIT_MIN_ZOOM) 아래로는 줄이지 않고, 넘치면 끌어서 본다. */
  const fit = (minZoom = FIT_MIN_ZOOM) => {
    const el = wrap.current
    const nodes = rf.getNodes()
    if (!el || nodes.length === 0) return
    const b = rf.getNodesBounds(nodes)
    void rf.setViewport(fitViewport(b, { width: el.clientWidth, height: el.clientHeight }, { minZoom, maxZoom: 1, padding: 24 }))
  }

  // 처음 열 때: 카드 크기를 다 잰 뒤 한 번 맞춘다 — 재기 전(고정 대기)에 맞추면 오른쪽 카드가 잘린 채 시작한다(#538).
  const measured = useNodesInitialized()
  useEffect(() => {
    if (!measured || !fitOnMount.current) return
    fitOnMount.current = false
    fit(p.openWhole ? WHOLE_MIN_ZOOM : OPEN_MIN_ZOOM)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured])

  // 폰: 노드를 눌러 시트가 열리면 그 노드가 시트에 가려진다 — 시트 위 남은 영역으로 화면을 옮긴다(배율은 그대로).
  const panTick = useRef(0)
  useEffect(() => {
    if (!p.coverRef || !selectedId) return
    const tick = ++panTick.current
    const t = setTimeout(() => { // 시트가 그려져 높이가 정해진 뒤
      const cover = p.coverRef?.current
      const el = wrap.current
      const node = el?.querySelector(`.react-flow__node[data-id="${CSS.escape(selectedId)}"]`)
      if (tick !== panTick.current || !cover || !el || !node) return
      const c = el.getBoundingClientRect(), s = cover.getBoundingClientRect(), n = node.getBoundingClientRect()
      const move = panIntoView(n, { left: c.left, right: c.right, top: c.top, bottom: Math.min(c.bottom, s.top) }, 12)
      if (!move) return
      const v = rf.getViewport()
      void rf.setViewport({ x: v.x + move.dx, y: v.y + move.dy, zoom: v.zoom }, { duration: 200 })
    }, 120)
    return () => clearTimeout(t)
  }, [selectedId, p.coverRef, rf])

  // 시험 대화가 화면 밖 노드를 돌고 있으면 그 노드가 보이게 화면을 옮긴다. 이번 턴에 사용자가 직접 캔버스를 움직였으면 따라가지 않는다(#240).
  const userMoved = useRef(false)
  const runningId = useMemo(() => {
    const run = Object.entries(p.live?.nodes ?? {}).filter(([, n]) => n.status === 'running').sort((a, b) => b[1].step - a[1].step)[0]
    return run?.[0] ?? null
  }, [p.live])
  const liveEmpty = !p.live || Object.keys(p.live.nodes).length === 0
  useEffect(() => { if (liveEmpty) userMoved.current = false }, [liveEmpty])
  useEffect(() => {
    if (!runningId || userMoved.current) return
    const t = setTimeout(() => {
      const el = wrap.current
      const node = el?.querySelector(`.react-flow__node[data-id="${CSS.escape(runningId)}"]`)
      if (!el || !node || userMoved.current) return
      const c = el.getBoundingClientRect(), n = node.getBoundingClientRect()
      const cover = p.coverRef?.current?.getBoundingClientRect()
      const move = panIntoView(n, { left: c.left, right: c.right, top: c.top, bottom: cover ? Math.min(c.bottom, cover.top) : c.bottom }, 12)
      if (!move) return
      const v = rf.getViewport()
      void rf.setViewport({ x: v.x + move.dx, y: v.y + move.dy, zoom: v.zoom }, { duration: 200 })
    }, 60)
    return () => clearTimeout(t)
  }, [runningId, p.coverRef, rf])

  // 「React Flow」 출처 표기는 라이선스상 화면에 남기고, 영어 링크라 낭독에서만 뺀다(#575) — 마우스로는 눌린다.
  useEffect(() => {
    const box = wrap.current?.querySelector<HTMLElement>('.react-flow__attribution')
    if (!box) return
    box.setAttribute('aria-hidden', 'true')
    box.querySelectorAll('a').forEach((a) => a.setAttribute('tabindex', '-1'))
  })

  const onNodesChange = useCallback((changes: NodeChange<Node<CardData>>[]) => setRfNodes((ns) => applyNodeChanges(changes, ns)), [])

  const onConnect = (c: Connection) => {
    if (readOnly || !c.source || !c.target || c.source === c.target) return
    p.onConnect(c.source, c.sourceHandle || DEFAULT_HANDLE, c.target)
  }

  return (
    <div
      ref={wrap}
      id="flow-canvas-group"
      className="h-full w-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      tabIndex={0}
      role="group"
      aria-label="흐름 캔버스"
      aria-description="방향키로 단계 이동, Enter 로 선택"
      aria-activedescendant={cursorId ? nodeDomId(cursorId) : undefined}
      onFocus={(e) => { if (e.target === e.currentTarget) setFocused(true) }}
      onBlur={(e) => { if (e.target === e.currentTarget) setFocused(false) }}
      onKeyDown={onCanvasKeyDown}
      onDragOver={(e) => { if (!readOnly) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
      onDrop={(e) => {
        const kind = e.dataTransfer.getData('application/x-flow-kind')
        if (readOnly || !kind) return
        e.preventDefault()
        p.onDropKind(kind, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }))
      }}
    >
      <ReactFlow
        nodes={rfNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => p.onSelect(n.id)}
        onPaneClick={() => p.onSelect(null)}
        onMoveStart={(e) => { if (e) userMoved.current = true }}
        onNodeDragStop={(_, n) => p.onMoved(n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) })}
        onConnect={onConnect}
        onDelete={({ nodes, edges: gone }) => {
          const ids = new Set(nodes.map((n) => n.id))
          const cuts = gone.filter((e) => !ids.has(e.source) && !ids.has(e.target)).map((e) => ({ from: e.source, handle: e.sourceHandle || DEFAULT_HANDLE }))
          p.onDelete([...ids], cuts)
        }}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable
        deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
        minZoom={WHOLE_MIN_ZOOM}
        colorMode={theme}
        ariaLabelConfig={FLOW_ARIA_LABELS}
      >
        <Background variant={BackgroundVariant.Lines} gap={24} color="hsl(var(--flow-grid))" />
        {/* 폰 아래 탭 바(3rem)가 눌러야 할 확대·축소 단추를 가리지 않게 위로 올린다(#607) */}
        <Controls showInteractive={false} style={narrow ? { marginBottom: 64 } : undefined} />
      </ReactFlow>
    </div>
  )
}

export default function FlowCanvas(props: FlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  )
}
