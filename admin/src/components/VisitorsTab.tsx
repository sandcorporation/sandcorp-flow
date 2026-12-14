import { useEffect, useRef, useState, ReactNode, type RefObject } from 'react'
import { formatDateTime } from '@/lib/dateFormat'
import { useParams, useNavigate } from 'react-router-dom'
import { listVisitors, listVisitorSessions, listMemories, updateMemory, deleteMemory } from '../api'
import type { VisitorOut, VisitorSessionOut, MemoryOut } from '../generated/model'
import FlowFilter from './FlowFilter'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { useLoad } from '@/lib/useLoad'
import { runAction } from '@/lib/failure'
import LoadError from './LoadError'
import ScreenTitle from './ScreenTitle'
import { SCREEN } from '../lib/screenNames'
import { useRowBusy } from '../lib/useRowBusy'
import { useAnnouncer } from '../lib/useAnnouncer'
import { visitorNamer } from '../lib/visitorLabel'
import { focusSettled } from '../lib/focus'
import { useFocusNext } from '../lib/useFocusNext'
import { useIsNarrow } from '../lib/useIsNarrow'

/** 목록 검색의 상태와 결과. 좁은 화면에서 상세를 다녀와도 남게 탭이 들고 있는다(#638). */
function useVisitorSearch() {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  // 실패를 「손님 없음」으로 보이지 않는다(#412). 같은 말로 다시 검색해도 다시 받는다.
  // 이름의 겹침은 손님 전체로 가린다(#660) — 검색 결과만 보면 같은 손님의 이름이 달라진다.
  const everyone = useRef<VisitorOut[]>([])
  const list = useLoad<VisitorOut[]>(async () => {
    const data = await listVisitors(query || undefined)
    const found = Array.isArray(data) ? data : []
    if (!query) everyone.current = found
    return found
  }, [query])
  // 사람이 시킨 검색의 결과만 말로 알린다(#684) — 처음 받은 목록은 알리지 않고, 실패하면 오류만 읽힌다.
  const { region: foundRegion, announce } = useAnnouncer()
  const asked = useRef(false)
  const load = (q: string) => { asked.current = true; if (q === query) void list.reload(); else setQuery(q) }
  useEffect(() => {
    if (!asked.current || (!list.data && !list.error)) return
    asked.current = false
    if (!list.error) announce(list.data!.length ? `손님 ${list.data!.length}명을 찾았습니다.` : '찾은 손님이 없습니다.')
  }, [list.data, list.error, announce])
  const nameOf = visitorNamer([...everyone.current, ...(list.data ?? [])].map(v => ({ visitorId: v.visitor_id, firstSeenAt: v.first_seen_at as string | null | undefined })))
  return { search, setSearch, load, list, nameOf, foundRegion }
}

function VisitorList({ found, selectedId, onSelect, narrow, hidden, rootRef }: {
  found: ReturnType<typeof useVisitorSearch>
  selectedId: string | null
  onSelect: (id: string) => void
  narrow: boolean
  hidden: boolean
  rootRef: RefObject<HTMLDivElement>
}) {
  const { search, setSearch, load, list, nameOf, foundRegion } = found
  const visitors = list.data ?? []

  return (
    <div ref={rootRef} hidden={hidden} className={narrow ? 'min-w-0 flex-1' : 'w-56 flex-shrink-0 border-r border-border pr-4'}>
      <div className="mb-3 flex gap-1.5">
        <Input aria-label="손님 ID 검색" className="h-8 flex-1 text-xs" placeholder="ID 검색" value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && load(e.currentTarget.value)} />
        <Button size="sm" variant="outline" onClick={() => load(search)}>검색</Button>
      </div>
      {foundRegion}
      {list.error && <LoadError message={list.error} onRetry={list.reload} />}
      {list.loading && <p className="text-xs text-muted-foreground">불러오는 중...</p>}
      {list.data?.length === 0 && <p className="text-xs text-muted-foreground">손님 없음</p>}
      {visitors.map(v => (
        <button key={v.visitor_id} title={v.visitor_id} data-visitor={v.visitor_id} aria-current={selectedId === v.visitor_id ? 'true' : undefined} onClick={() => onSelect(v.visitor_id)}
          className={cn(
            'mb-1 block w-full break-all rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent',
            selectedId === v.visitor_id && 'bg-accent font-medium',
          )}>
          <span className="block">{nameOf(v.visitor_id)}</span>
          <VisitorFacts visitor={v} />
        </button>
      ))}
    </div>
  )
}

/** 첫 방문 시각·첫 말 — 이름이 비슷한 익명 손님을 가른다(#638). */
function VisitorFacts({ visitor }: { visitor: VisitorOut }) {
  return (
    <>
      {visitor.first_seen_at && <span className="block text-xs font-normal text-muted-foreground">첫 방문 {formatDateTime(visitor.first_seen_at)}</span>}
      {visitor.first_message && <span className="line-clamp-2 break-words text-xs font-normal text-muted-foreground">첫 말 「{visitor.first_message}」</span>}
    </>
  )
}

function SessionList({ visitorId, onSelectSession }: { visitorId: string; onSelectSession: (sess: VisitorSessionOut) => void }) {
  const [flowId, setFlowId] = useState('')
  const list = useLoad<VisitorSessionOut[]>(async () => {
    const data = await listVisitorSessions(visitorId, flowId || undefined)
    return Array.isArray(data) ? data : []
  }, [visitorId, flowId])
  const sessions = list.data ?? []

  const filter = <div className="mb-1"><FlowFilter value={flowId} onChange={setFlowId} /></div>
  if (list.error) return <div>{filter}<LoadError message={list.error} onRetry={list.reload} /></div>
  if (!list.data) return <div>{filter}<p className="text-xs text-muted-foreground">불러오는 중...</p></div>
  if (sessions.length === 0) return <div>{filter}<p className="text-xs text-muted-foreground">대화 없음</p></div>

  return (
    <div className="flex flex-col gap-1.5">
      {filter}
      {sessions.map(sess => (
        <button key={sess.session_id} onClick={() => onSelectSession(sess)}
          className="rounded-md border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {formatDateTime(sess.created_at)}
            {sess.is_hitl && <Badge variant="secondary" className="bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">사람 상담</Badge>}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            <span data-testid="flow-name">{sess.flow_name ?? '—'}</span>
          </div>
        </button>
      ))}
    </div>
  )
}

function MemoryEditor({ visitorId, headRef }: { visitorId: string; headRef: RefObject<HTMLHeadingElement> }) {
  const { isRowBusy, runRow } = useRowBusy()
  const focusNext = useFocusNext(isRowBusy)
  const list = useLoad<MemoryOut[]>(async () => {
    const data = await listMemories(visitorId)
    return Array.isArray(data) ? data : []
  }, [visitorId])
  const memories = list.data ?? []
  const setMemories = (f: (prev: MemoryOut[]) => MemoryOut[]) => list.setData(prev => f(prev ?? []))
  const [editing, setEditing] = useState<MemoryOut | null>(null)
  const { region: doneRegion, announce: say } = useAnnouncer() // 삭제·저장은 줄만 바뀐다 — 말로 알린다(#682, #684)
  const [error, setError] = useState('')

  const handleDelete = async (memId: string) => {
    const r = await runAction(() => deleteMemory(visitorId, memId), setError, { fallback: '기억을 삭제하지 못했습니다. 다시 시도하세요.' })
    if (!r.ok) return
    say(`${memories.find(m => m.id === memId)?.key} 기억을 삭제했습니다.`)
    setMemories(m => m.filter(x => x.id !== memId))
  }

  const startEditing = (next: MemoryOut | null) => {
    setError('')
    setEditing(next)
  }

  const handleUpdate = async (mem: MemoryOut) => {
    const r = await runAction(() => updateMemory(visitorId, mem.id, { key: mem.key, value: mem.value }), setError, { fallback: '기억을 저장하지 못했습니다. 다시 시도하세요.' })
    if (!r.ok) return
    say(`${mem.key} 기억을 저장했습니다.`)
    setMemories(m => m.map(x => x.id === mem.id ? r.value : x))
    setEditing(null)
  }

  // 저장·삭제는 요청 동안 단추가 비활성이고, 끝나면 단추가 사라지기도 한다(#659).
  const editButton = (id: string) => () => document.querySelector<HTMLElement>(`[data-memory-edit="${id}"]`)
  const act = async (id: string, action: () => Promise<unknown>, after: () => HTMLElement | null) => {
    const pressed = document.activeElement as HTMLElement | null
    await runRow(id, action)
    focusNext({ row: id, target: () => (pressed?.isConnected ? pressed : after()) })
  }
  const cancelEditing = (id: string) => {
    startEditing(null)
    focusNext({ target: editButton(id) })
  }

  if (list.error) return <LoadError message={list.error} onRetry={list.reload} />
  if (!list.data) return <p className="text-xs text-muted-foreground">불러오는 중...</p>
  // 마지막 기억을 지우면 표가 사라진다 — 알림 칸은 두 갈래 모두 첫 자리에 둬 같은 노드로 남긴다(#682).
  if (memories.length === 0) return <>{doneRegion}<p className="text-xs text-muted-foreground">기억 없음</p></>

  return (
    <>
      {doneRegion}
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      <Table>
        <TableHeader>
          <TableRow><TableHead>항목</TableHead><TableHead>값</TableHead><TableHead>작업</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {memories.map(m => (
            <TableRow key={m.id}>
              <TableCell>{editing?.id === m.id
                ? <Input autoFocus className="h-8" aria-label="기억 키" value={editing.key} onChange={e => setEditing(x => x ? { ...x, key: e.target.value } : x)} />
                : m.key}</TableCell>
              <TableCell>{editing?.id === m.id
                ? <Input className="h-8" aria-label="기억 값" value={editing.value} onChange={e => setEditing(x => x ? { ...x, value: e.target.value } : x)} />
                : m.value}</TableCell>
              <TableCell>
                {editing?.id === m.id ? (
                  <>
                    <Button key="save" size="sm" disabled={isRowBusy(m.id)} onClick={() => void act(m.id, () => handleUpdate(editing!), editButton(m.id))}>저장</Button>
                    <Button key="cancel" size="sm" variant="ghost" className="ml-1" disabled={isRowBusy(m.id)} onClick={() => cancelEditing(m.id)}>취소</Button>
                  </>
                ) : (
                  <>
                    <Button key="edit" size="sm" variant="outline" data-memory-edit={m.id} disabled={isRowBusy(m.id)} onClick={() => startEditing({ ...m })}>수정</Button>
                    <Button key="delete" size="sm" variant="destructive" className="ml-1" disabled={isRowBusy(m.id)} onClick={() => void act(m.id, () => handleDelete(m.id), () => headRef.current)}>삭제</Button>
                  </>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  )
}

function Section({ title, children, headRef }: { title: string; children: ReactNode; headRef?: RefObject<HTMLHeadingElement> }) {
  return (
    <div className="mb-6">
      <h3 ref={headRef} tabIndex={headRef && -1} className="mb-2 text-sm font-semibold text-foreground outline-none">{title}</h3>
      {children}
    </div>
  )
}

// 자원 라우트(ADR-0017): /tenant/visitors(:visitorId?) — visitor 선택이 URL을 바꾼다.
// 세션 선택은 /tenant/sessions/:sessionId로 이동(SessionDetailPage).
// 좁은 화면은 목록과 상세 가운데 하나만 보인다(#638) — 열면 상세 제목, 돌아오면 그 손님 줄에 초점.
export default function VisitorsTab() {
  const { visitorId } = useParams<{ visitorId?: string }>()
  const navigate = useNavigate()
  const narrow = useIsNarrow()
  const found = useVisitorSearch()
  const selected = found.list.data?.find(v => v.visitor_id === visitorId)
  const listRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLHeadingElement>(null)
  const memoryHeadRef = useRef<HTMLHeadingElement>(null)
  const returnTo = useRef<string | null>(null)

  useEffect(() => {
    if (!narrow) return
    if (visitorId) {
      returnTo.current = visitorId
      focusSettled(headRef.current, listRef.current)
      return
    }
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-visitor]') ?? [])].find(el => el.dataset.visitor === returnTo.current)
    if (row && focusSettled(row, detailRef.current)) returnTo.current = null
  }, [narrow, visitorId, found.list.data])

  return (
    <>
      <ScreenTitle>{SCREEN.visitors}</ScreenTitle>
    <div className="flex min-h-[500px] gap-6">
      <VisitorList found={found} selectedId={visitorId ?? null} onSelect={id => navigate(`/tenant/visitors/${id}`)} narrow={narrow} hidden={narrow && !!visitorId} rootRef={listRef} />
      {(!narrow || visitorId) && (
      <div ref={detailRef} className="min-w-0 flex-1">
        {!visitorId ? (
          <p className="pt-10 text-center text-sm text-muted-foreground">왼쪽에서 손님을 선택하세요</p>
        ) : (
          <div>
            {narrow && <Button size="sm" variant="ghost" className="mb-2" onClick={() => navigate('/tenant/visitors')}><span aria-hidden="true" className="mr-1">←</span>손님 목록</Button>}
            <div className="mb-3">
              <h2 ref={headRef} tabIndex={-1} className="break-all text-sm font-semibold outline-none" title={visitorId}>{found.nameOf(visitorId)}</h2>
              {selected && <VisitorFacts visitor={selected} />}
            </div>
            <Section title="대화">
              <SessionList visitorId={visitorId} onSelectSession={sess => navigate(`/tenant/sessions/${sess.session_id}`, { state: { visitorId: sess.visitor_id, startedAt: sess.created_at, name: found.nameOf(sess.visitor_id) } })} />
            </Section>
            <Section title="기억" headRef={memoryHeadRef}>
              {/* 손님마다 새 인스턴스 — 앞 손님의 편집·오류와 늦게 온 응답이 넘어오지 않는다(#381). */}
              <MemoryEditor key={visitorId} visitorId={visitorId} headRef={memoryHeadRef} />
            </Section>
          </div>
        )}
      </div>
      )}
    </div>
    </>
  )
}
