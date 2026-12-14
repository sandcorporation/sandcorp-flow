import { useState, useEffect, useCallback, useRef } from 'react'
import { useAnnouncer } from '../lib/useAnnouncer'
import { useFocusNext } from '../lib/useFocusNext'
import { useSearchParams } from 'react-router-dom'
import ForceGraph2D from 'react-force-graph-2d'
import { searchGraph, graphNeighbors } from '../api'
import type { GraphNode, GraphEdge } from '../generated/model'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { runAction } from '@/lib/failure'
import ScreenTitle from './ScreenTitle'
import { SCREEN } from '../lib/screenNames'
import LoadError from './LoadError'
import { entityTypeLabel } from '../lib/entityType'

// 백엔드 {nodes,edges} → react-force-graph {nodes:[{id,...}], links:[{source,target,...}]}
function toGraphData(nodes: GraphNode[], edges: GraphEdge[]) {
  return {
    nodes: nodes.map(n => ({ id: n.name, ...n })),
    links: edges.map(e => ({ source: e.source, target: e.target, description: e.description })),
  }
}

export default function KnowledgeGraphTab() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState(searchParams.get('entity') || '')
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [nodes, setNodes] = useState<GraphNode[]>([])
  const [edges, setEdges] = useState<GraphEdge[]>([])
  const [selected, setSelected] = useState<GraphNode | null>(null)
  const [error, setError] = useState('')
  const retry = useRef<() => void>(() => {}) // 실패한 그 동작을 「다시 시도」한다
  const searchRef = useRef<HTMLButtonElement>(null)
  const focusNext = useFocusNext()
  const { region: foundRegion, announce: say } = useAnnouncer() // 초점은 검색칸에 남는다 — 결과 수를 말로 알린다(#684)

  const mergeSubgraph = useCallback((subNodes: GraphNode[], subEdges: GraphEdge[]) => {
    setNodes(prev => {
      const byName: Record<string, GraphNode> = {}
      for (const n of prev) byName[n.name] = n
      for (const n of subNodes) byName[n.name] = n
      return Object.values(byName)
    })
    setEdges(prev => {
      const seen = new Set(prev.map(e => `${e.source}→${e.target}`))
      const next = [...prev]
      for (const e of subEdges) {
        const k = `${e.source}→${e.target}`
        if (!seen.has(k)) { seen.add(k); next.push(e) }
      }
      return next
    })
  }, [])

  const runSearch = async (q: string) => {
    if (!q.trim()) return
    setSearchParams({ entity: q }, { replace: true })  // ?entity= 딥링크
    retry.current = () => void runSearch(q)
    // 실패하면 버튼이 「검색 중…」에 굳지 않고 오류와 「다시 시도」를 보인다(#412). 앞 결과는 「없음」으로 바꾸지 않는다.
    const r = await runAction(() => searchGraph(q), setError, { fallback: '검색하지 못했습니다. 연결을 확인하고 다시 시도하세요.', setBusy: setLoading })
    focusNext({ target: () => searchRef.current }) // 「검색」은 요청 동안 비활성이었다 — 입력칸에서 Enter 였으면 그대로 둔다(#659)
    if (!r.ok) return
    setNodes(r.value.nodes || [])
    setEdges(r.value.edges || [])
    setSelected(null)
    setSearched(true)
    const found = r.value.nodes?.length ?? 0
    say(found ? `낱말 ${found}개를 찾았습니다.` : '검색 결과가 없습니다.')
  }

  // ?entity= 로 진입 시 자동 검색(딥링크).
  useEffect(() => {
    const e = searchParams.get('entity')
    if (e) runSearch(e)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const expandNode = async (name: string) => {
    setSelected(nodes.find(n => n.name === name) || { name } as GraphNode)
    retry.current = () => void expandNode(name)
    const r = await runAction(() => graphNeighbors(name), setError, { fallback: `「${name}」의 이웃을 불러오지 못했습니다. 다시 눌러 주세요.` })
    if (r.ok) mergeSubgraph(r.value.nodes || [], r.value.edges || [])
  }

  return (
    <>
      <ScreenTitle>{SCREEN.graph}</ScreenTitle>
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Input aria-label="낱말 검색" data-testid="kg-search" className="flex-1" placeholder="낱말을 검색하세요 (이름·설명)"
          value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && runSearch(e.currentTarget.value)} />
        <Button ref={searchRef} onClick={() => runSearch(query)} disabled={loading}>{loading ? '검색 중…' : '검색'}</Button>
      </div>

      {foundRegion}
      {error && <LoadError message={error} onRetry={() => retry.current()} />}
      {!searched && !error && <div data-testid="kg-empty" className="py-12 text-center text-sm text-muted-foreground">낱말을 검색하면 지식이 여기에 표시됩니다.</div>}
      {searched && nodes.length === 0 && !loading && !error && <div data-testid="kg-no-results" className="py-12 text-center text-sm text-muted-foreground">일치하는 낱말이 없습니다.</div>}

      {searched && nodes.length > 0 && (
        <div className="flex gap-4">
          <Card className="flex-1 overflow-hidden">
            <ForceGraph2D graphData={toGraphData(nodes, edges)} nodeLabel="name" nodeAutoColorBy="entity_type"
              linkDirectionalArrowLength={4} width={560} height={420} onNodeClick={(n: any) => expandNode(n.id)} />
          </Card>

          <div className="w-80 space-y-3">
            <div className="text-xs text-muted-foreground">낱말 {nodes.length}개 · 관계 {edges.length}개</div>
            <div className="max-h-44 overflow-y-auto">
              {nodes.map(n => (
                <button key={n.name} data-testid="kg-node" onClick={() => expandNode(n.name)}
                  className={cn('block w-full border-b border-border px-2.5 py-1.5 text-left text-sm hover:bg-accent',
                    selected?.name === n.name && 'bg-accent')}>
                  {n.name} <span className="text-xs text-muted-foreground">{entityTypeLabel(n.entity_type)}</span>
                </button>
              ))}
            </div>
            {selected && (
              <Card data-testid="kg-detail">
                <CardContent className="space-y-1 pt-4">
                  <div data-testid="kg-detail-name" className="text-sm font-bold">{selected.name}</div>
                  <div className="text-xs text-muted-foreground">{entityTypeLabel(selected.entity_type)}</div>
                  <div className="whitespace-pre-wrap text-sm text-foreground">{selected.description}</div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
    </>
  )
}
