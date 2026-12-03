import { useCallback, useEffect, useRef, useState } from 'react'
import { appsMemoryApiGetSessionDecisionTraces } from '../generated/endpoints/sessions/sessions'
import { appsTenantsApiGetTrial } from '../generated/endpoints/tenant/tenant'
import { HttpError } from '../mutator'
import { euro } from '@/lib/josa'
import { displayTitles, handleLabel, type FlowError, type FlowGraph } from '@/lib/flowGraph'
import { useFlowEditorBackend } from '@/lib/flowEditorBackend'
import { tryRefusal, type TryRefusal } from '@/lib/tryRefusal'
import {
  entryLabel, entryPricing, formatCost, formatTokens, notRunMessage, restoredTurns, sessionTotals, turnTotals,
  type SseEvent, type TestTurn, type Totals, type TraceEntry,
} from '@/lib/testTrace'
import { applyLiveEvent, emptyLiveRun, liveRunFromEntries, type LiveRun } from '@/lib/liveRun'
import { Button } from './ui/button'
import { Textarea } from './ui/textarea'
import { notifyTrialChanged } from './TrialBanner'
import LoadError from './LoadError'
import { focusResult, focusSettled } from '@/lib/focus'
import { koreanDetail } from '@/lib/failure'
import { useAnnouncer } from '../lib/useAnnouncer'
import { useFocusNext } from '../lib/useFocusNext'

const blank = (n: number, message: string): TestTurn => ({ n, message, reply: '', entries: [], ran: false, handoff: false, note: '', errors: [], failure: '', pending: true })

// 새로고침해도 판단 기록이 남도록, 초안(흐름)마다 마지막 시험 세션 id 를 이 브라우저에 기억한다(없어도 화면은 돈다).
const sessionKey = (flowId: string) => `flow-test-session:${flowId}`
const remember = (flowId: string, id: string | null) => {
  try { if (id) window.localStorage.setItem(sessionKey(flowId), id); else window.localStorage.removeItem(sessionKey(flowId)) } catch { /* 저장소 불가 */ }
}

/** 시험 대화 상태: 같은 session_id 로 턴을 이어 가고(재개 지점), 「새 대화」로 비운다. */
export function useTestSession(flowId: string, beforeSend: () => Promise<void>) {
  const backend = useFlowEditorBackend()
  const [refusal, setRefusal] = useState<TryRefusal | null>(null) // 체험 한도 사유(done.code) — 마지막 턴 기준
  const [turns, setTurns] = useState<TestTurn[]>([])
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState<LiveRun>(emptyLiveRun) // 이번 턴의 노드 실행 상태(#240) — 새 턴·새 대화에 비운다
  const sessionRef = useRef<string | null>(null)
  const nextN = useRef(1)
  const [restoreError, setRestoreError] = useState('')
  const [restoreTry, setRestoreTry] = useState(0) // 「다시 시도」가 올린다

  useEffect(() => {
    if (!backend.restoreTraces) return // 체험엔 저장된 판단 기록 API 가 없다 — SSE trace 로만 그린다
    let id: string | null = null
    try { id = window.localStorage.getItem(sessionKey(flowId)) } catch { /* 저장소 불가 */ }
    if (!id) return
    let alive = true
    setRestoreError('')
    appsMemoryApiGetSessionDecisionTraces(id)
      .then((r) => {
        if (!alive) return
        const restored = restoredTurns((r.data as { turns: { turn: number; entries: unknown[] }[] }).turns)
        if (restored.length === 0 || sessionRef.current) return
        sessionRef.current = id
        nextN.current = restored[restored.length - 1].n + 1
        setTurns(restored)
        setLive(liveRunFromEntries(restored[restored.length - 1].entries)) // 마지막 턴으로 배지를 다시 그린다(#241)
      })
      .catch((e) => {
        if (!alive) return
        // 세션이 없어졌으면(404) 기억을 지운다. 그 밖의 실패는 기억을 두고 말한다 — 다시 시도하면 되살아난다(#412).
        if (e instanceof HttpError && e.status === 404) remember(flowId, null)
        else setRestoreError('지난 시험 대화를 불러오지 못했습니다.')
      })
    return () => { alive = false }
  }, [flowId, backend, restoreTry])
  const retryRestore = useCallback(() => setRestoreTry((n) => n + 1), [])

  const patchLast = (f: (t: TestTurn) => TestTurn) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? f(t) : t)))

  /** 턴을 보낸다. 보내지 못했으면(저장·세션 생성 거절 포함) false — 입력창이 쓴 글을 되살린다. */
  const send = useCallback(async (message: string): Promise<boolean> => {
    let sent = true
    setBusy(true)
    const n = nextN.current++
    setTurns((ts) => [...ts, blank(n, message)])
    setLive(emptyLiveRun)
    let done: { ran: boolean; note: string; errors: FlowError[]; code: string | null } | null = null
    const onEvent = ({ event, data }: SseEvent) => {
      setLive((r) => applyLiveEvent(r, { event, data }))
      if (event === 'trace') patchLast((t) => ({ ...t, entries: [...t.entries, data as TraceEntry] }))
      else if (event === 'reply') patchLast((t) => ({ ...t, reply: String(data.text ?? '') }))
      else if (event === 'done') {
        if (data.session_id) { sessionRef.current = String(data.session_id); if (backend.restoreTraces) remember(flowId, sessionRef.current) }
        done = { ran: !!data.ran, note: String(data.note ?? ''), errors: (data.errors ?? []) as FlowError[], code: data.code ? String(data.code) : null }
        patchLast((t) => ({ ...t, ran: done!.ran, handoff: !!data.handoff, note: done!.note, errors: done!.errors }))
      }
    }
    try {
      await beforeSend() // 편집 중인 초안 저장이 끝난 뒤에 시험한다
      setRefusal(null)
      await backend.streamTest(flowId, message, sessionRef.current, onEvent)
      if (done) notifyTrialChanged() // 턴이 끝났으니 상단 체험 배너의 남은 턴을 다시 읽게 한다(#103)
      if (done && !(done as { ran: boolean }).ran) {
        const d = done as { note: string; errors: FlowError[]; code: string | null }
        const why = tryRefusal(d.code, d.note)
        if (why) setRefusal(why)
        let trial: string | null = null
        if (!why && backend.askTrial && d.errors.length === 0) trial = await appsTenantsApiGetTrial().then((r) => (r.data as { state?: string }).state ?? null).catch(() => null) // failure-ok: 체험 상태 없이 일반 「실행되지 않음」 문구를 보인다
        patchLast((t) => ({ ...t, failure: why ? '' : notRunMessage(d.errors, d.note, trial) }))
      }
    } catch (err) {
      sent = false
      const status = err instanceof HttpError ? err.status : 0
      const detail = err instanceof HttpError ? (err.body as { detail?: string } | undefined)?.detail : undefined
      const failure = status === 429 && koreanDetail(detail, '') ? `저장하지 못했습니다: ${detail} 쓴 글은 입력창에 남겨 뒀어요.`
        : status === 403 ? '시험 대화를 돌릴 권한이 없습니다. 관리자에게 요청하세요.'
        : status === 404 ? '이 흐름을 찾지 못했습니다.' : '시험 대화를 보내지 못했습니다. 잠시 뒤 다시 시도하세요.'
      patchLast((t) => ({ ...t, failure }))
    } finally {
      patchLast((t) => ({ ...t, pending: false }))
      setBusy(false)
    }
    return sent
  }, [flowId, beforeSend, backend])

  const reset = useCallback(() => { setRestoreError(''); sessionRef.current = null; if (backend.restoreTraces) remember(flowId, null); nextN.current = 1; setTurns([]); setRefusal(null); setLive(emptyLiveRun) }, [flowId, backend])
  return { turns, busy, send, reset, refusal, live, restoreError, retryRestore }
}

/** 위젯이 사람 넘김 때 손님에게 보이는 안내(widget `ChatWidget` 의 같은 문구). */
export const HANDOFF_VISITOR_NOTICE = '잠시만 기다려 주세요. 상담원과 연결 중입니다.'

export function TestChat({ turns, busy, send, reset, readOnly, noPermission, refusal, restoreError, retryRestore }: {
  turns: TestTurn[]; busy: boolean; send: (m: string) => void | Promise<boolean>; reset: () => void; readOnly: boolean; refusal?: TryRefusal | null
  /** 편집 권한이 없어 읽기 전용이다. 저장된 버전을 보는 중인 읽기 전용은 편집기의 「vN 보는 중」 띠가 말한다. */
  noPermission?: boolean
  restoreError?: string; retryRestore?: () => void
}) {
  const closed = refusal?.closed === true // 세션 턴을 다 쓴 뒤엔 더 보내지 않는다
  const [text, setText] = useState('')
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const rootRef = useRef<HTMLElement>(null)
  const focusNext = useFocusNext() // 「새 대화」는 비우면 비활성이 된다(#659)
  const { region: resetRegion, announce: say } = useAnnouncer() // 「새 대화」는 목록만 비운다 — 말로 알린다(#684)
  // 읽기 전용·대화를 다 쓴 때의 입력칸은 비활성이라 초점을 받지 못한다 — 이름 있는 「시험 대화」 구역이 받는다(#680).
  const wasClosed = useRef(closed)
  useEffect(() => {
    if (closed && !wasClosed.current) focusResult(rootRef.current, null, areaRef.current) // 쓰던 입력칸이 잠겼다
    wasClosed.current = closed
  }, [closed])
  const submit = () => {
    const m = text.trim()
    if (!m || busy || readOnly || closed) return
    setText('')
    // 「보내기」는 글을 비우면 비활성이 된다 — 눌렀던 초점이 body 로 빠지지 않게 입력칸으로 돌려 다음 말을 바로 쓰게 한다(#476).
    focusSettled(areaRef.current, rootRef.current)
    void Promise.resolve(send(m)).then((sent) => { if (sent === false) setText((cur) => cur || m) }) // 못 보냈으면 쓴 글을 돌려 둔다
  }
  return (
    <section ref={rootRef} tabIndex={-1} className="space-y-2" aria-label="시험 대화">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={(e) => { reset(); say('새 대화를 시작했습니다.'); focusNext({ target: () => (areaRef.current?.disabled ? rootRef.current : areaRef.current), opener: e.currentTarget }) }} disabled={busy || turns.length === 0}>새 대화</Button>
      </div>
      {noPermission && <p className="border-l-2 border-line-soft pl-2 text-sm text-muted-foreground">관리자만 시험 대화를 돌릴 수 있습니다. 판단 기록은 볼 수 있습니다.</p>}
      {restoreError && retryRestore && <LoadError message={restoreError} onRetry={retryRestore} />}
      {refusal && (
        <p role="alert" data-code={refusal.code} className="space-y-0.5 border-l-2 border-alarm pl-2 text-sm">
          <strong className="block text-ink">{refusal.title}</strong>
          <span className="block text-muted-foreground">{refusal.text}</span>
        </p>
      )}
      {resetRegion}
      <ol className="space-y-2" aria-live="polite">
        {turns.map((t) => (
          <li key={t.n} className="space-y-1.5 text-sm">
            {/* 낭독으로 말한 사람을 가른다 — 손님 말·챗봇 말·안내 줄(위젯과 같은 꼴, #539) */}
            <p className="ml-6 whitespace-pre-wrap border border-line-soft bg-raised px-2 py-1"><span className="sr-only">나: </span>{t.message}</p>
            {t.reply && <p data-reply className="mr-6 whitespace-pre-wrap border border-ink bg-background px-2 py-1"><span className="sr-only">챗봇: </span>{t.reply}</p>}
            {t.pending && !t.reply && <p className="text-xs text-muted-foreground" role="status">돌리는 중…</p>}
            {/* 시작 단계만 있는 흐름처럼 답할 단계가 없으면 말풍선이 비는 이유를 한 줄로(#539) */}
            {!t.pending && !t.reply && !t.handoff && !t.failure && t.errors.length === 0 && t.ran && <p data-empty-reply className="text-xs text-muted-foreground"><span className="sr-only">안내: </span>답할 단계가 없습니다</p>}
            {/* 사람 넘김에 닿으면 손님이 실제로 받는 안내를 챗봇 말풍선으로 보이고, 「시험이라 실제로 넘기지 않음」은 그 밑 회색 줄이다(#501) */}
            {t.handoff && <p data-handoff-bubble className="mr-6 whitespace-pre-wrap border border-ink bg-background px-2 py-1"><span className="sr-only">안내: </span>{HANDOFF_VISITOR_NOTICE}</p>}
            {t.handoff && <p className="text-xs text-muted-foreground"><span className="sr-only">안내: </span>{t.note}</p>}
            {t.errors.map((e, i) => <p key={i} data-code={e.code} className="border-l-2 border-alarm pl-2 text-muted-foreground">{e.message}</p>)}
            {t.failure && <p role="alert" className="border-l-2 border-alarm pl-2 text-sm">{t.failure}</p>}
          </li>
        ))}
      </ol>
      <div className="flex items-end gap-2">
        <Textarea
          ref={areaRef} aria-label="시험 메시지" rows={2} value={text} disabled={readOnly || closed} placeholder="손님처럼 말해 보세요"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }}
        />
        <Button type="button" onClick={submit} disabled={readOnly || closed || busy || !text.trim()}>보내기</Button>
      </div>
    </section>
  )
}

const totalsLine = (t: Totals) => `${formatTokens(t.input, t.output)} 토큰 · ${formatCost(t.cost, t.input + t.output > 0, t.unpriced, !t.costKnown)} · ${t.duration}ms`

const short = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 160)

/** 서버 문구 속 「확신도 0.90」은 소수가 아니라 「확신도 90%」로 읽힌다(#539). */
const reasonText = (v: unknown) => short(v).replace(/확신도\s+(\d+(?:\.\d+)?)(으로|로)?/g, (m, n: string, josa?: string) => (Number(n) <= 1 ? `확신도 ${Math.round(Number(n) * 100)}%${josa ? euro('퍼센트') : ''}` : m))

type Found = {
  document?: string | null; text?: string | null; entity_type?: string | null
  rank?: number | null; sources?: string[] | null; vector_rank?: number | null; similarity?: number | null
}
const SOURCE_LABEL: Record<string, string> = { graph: '지식 연결', vector: '의미 검색' }
/** 근거 한 줄의 순위·출처·유사도(#567). 서버가 합친 단일 점수는 주지 않는다 — 있는 값만 읽는다(옛 기록은 빈 줄). */
export const rankLine = (f: Found): string => {
  const parts: string[] = []
  if (typeof f.rank === 'number') parts.push(`${f.rank}위`)
  const via = (f.sources ?? []).map((s) => SOURCE_LABEL[s] ?? s)
  if (via.length > 0) parts.push(via.join('·'))
  // 의미 검색 하나로만 찾았고 순위가 같으면 앞의 「N위 · 의미 검색」이 이미 말한 것이다(#608)
  if (typeof f.vector_rank === 'number' && !(f.vector_rank === f.rank && via.length === 1)) parts.push(`의미 검색 ${f.vector_rank}위`)
  if (typeof f.similarity === 'number') parts.push(`유사도 ${f.similarity.toFixed(2)}`)
  return parts.join(' · ')
}
/** 지식 검색이 어느 문서의 어느 조각을 찾았는지(서버가 판단 기록에 싣는다, #533). 옛 기록에는 없다. */
/** 지식 검색 요약 값(서버가 output 에 싣는다) — 근거 조각 수·지식 건수·관계 수. 없는 옛 기록은 null. */
export const evidenceSummary = (output: unknown, shown: number): string | null => {
  const o = output && typeof output === 'object' ? (output as { chunks?: unknown; entities?: unknown; relations?: unknown }) : null
  if (!o || typeof o.chunks !== 'number') return null
  // 펼침에 보이는 건수와 요약이 어긋나지 않게 「보인 것/전체」로 쓴다(#608)
  const parts = [shown > 0 && shown < o.chunks ? `근거 조각 ${shown}/${o.chunks}개` : `근거 조각 ${o.chunks}개`]
  if (typeof o.entities === 'number') parts.push(`지식 ${o.entities}건`)
  if (typeof o.relations === 'number' && o.relations > 0) parts.push(`관계 ${o.relations}건`)
  return parts.join(' · ')
}
const foundOf = (output: unknown): Found[] => {
  const f = output && typeof output === 'object' ? (output as { found?: unknown }).found : undefined
  return Array.isArray(f) ? f.filter((x): x is Found => !!x && typeof x === 'object') : []
}

/** 판단 기록: 턴별 노드 항목. 항목을 누르면 캔버스에서 그 노드를, 턴 이름을 누르면 지나간 경로를 강조한다. */
export function DecisionLog({ turns, graph, onFocus }: {
  turns: TestTurn[]; graph: FlowGraph; onFocus: (turn: TestTurn, nodeId: string | null) => void
}) {
  const ran = turns.filter((t) => t.entries.length > 0)
  const titles = displayTitles(graph)
  return (
    <section className="space-y-3 font-mono text-[0.78rem]" aria-label="판단 기록">
      {ran.length === 0 && <p className="font-sans text-sm text-muted-foreground">시험 대화를 돌리면 단계마다 무엇을 보고 왜 갈렸는지, 토큰·비용·시간이 여기 쌓입니다.</p>}
      {ran.map((t) => {
        const total = turnTotals(t.entries)
        return (
          <div key={t.n} className="border border-line-soft">
            <button type="button" className="flex w-full items-center justify-between gap-2 bg-head px-2 py-1 text-left text-head-foreground" onClick={() => onFocus(t, null)} aria-label={`대화 ${t.n} 경로 강조`}>
              <span className="shrink-0 whitespace-nowrap font-semibold">대화 {t.n}</span>
              <span className="min-w-0 text-right text-[0.7rem] opacity-90">{`합계 ${totalsLine(total)}`}</span>
            </button>
            <ul className="divide-y divide-line-soft">
              {t.entries.map((e, i) => {
                const hasUsage = e.input_tokens + e.output_tokens > 0
                const pricing = entryPricing(e)
                const rec = e.record as { reason?: unknown; input?: unknown; output?: unknown }
                const internal = !graph.nodes.some((n) => n.id === e.node_id)
                const found = foundOf(rec.output)
                return (
                  <li key={i}>
                    <button type="button" disabled={internal} className="block w-full px-2 py-1.5 text-left hover:bg-raised disabled:cursor-default disabled:hover:bg-transparent" onClick={() => onFocus(t, e.node_id)}>
                      <span className="flex flex-wrap items-baseline gap-x-3">
                        <span className="font-semibold text-ink">{entryLabel(e, graph, titles)}</span>
                        <span className="text-muted-foreground">{handleLabel(e.handle)}</span>
                        <span className="ml-auto text-muted-foreground">{hasUsage && <span>{formatTokens(e.input_tokens, e.output_tokens)}</span>}</span>
                        {hasUsage && <span>{formatCost(pricing.known, hasUsage, pricing.unpriced, pricing.partial)}</span>}
                        <span className="text-muted-foreground">{e.duration_ms}ms</span>
                      </span>
                      {rec.reason !== undefined && <span className="mt-0.5 block break-words text-ink">{reasonText(rec.reason)}</span>}
                    </button>
                    {/* 근거·입력·출력은 접어 둔다 — 단추 안에 단추류를 넣지 않으려고 항목 단추 밖에 둔다 */}
                    {(found.length > 0 || rec.input !== undefined || rec.output !== undefined) && (
                      <div className="space-y-1 px-2 pb-1.5 font-sans text-xs">
                        {found.length > 0 && (
                          <details data-evidence>
                            <summary className="cursor-pointer text-ink">근거 문서 보기{evidenceSummary(rec.output, found.length) ? ` — ${evidenceSummary(rec.output, found.length)}` : ''}</summary>
                            <ul className="mt-1 space-y-1">
                              {found.map((f, j) => (
                                <li key={j} className="break-words">
                                  <span className="font-semibold">{f.document || '문서 정보 없음'}</span>
                                  {rankLine(f) && <span className="block text-ink" data-testid="evidence-rank">{rankLine(f)}</span>}
                                  {f.text && <span className="block text-muted-foreground">{f.text}</span>}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {(rec.input !== undefined || rec.output !== undefined) && (
                          <details>
                            <summary className="cursor-pointer text-muted-foreground">원본 보기</summary>
                            {rec.input !== undefined && <span className="mt-1 block break-words font-mono text-muted-foreground">입력 {short(rec.input)}</span>}
                            {rec.output !== undefined && <span className="block break-words font-mono text-muted-foreground">출력 {short(rec.output)}</span>}
                          </details>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      {ran.length > 0 && <p className="border-t border-ink pt-1.5 font-semibold">{`대화 합계 ${totalsLine(sessionTotals(ran))}`}</p>}
    </section>
  )
}
