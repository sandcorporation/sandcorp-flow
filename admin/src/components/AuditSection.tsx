import { useState } from 'react'
import { listAuditEvents } from '../api'
import type { AuditEventOut } from '../generated/model'
import { useLoad } from '../lib/useLoad'
import { runAction } from '../lib/failure'
import { formatDateTime } from '../lib/dateFormat'
import { Button } from './ui/button'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './ui/table'
import LoadError from './LoadError'
import { useAnnouncer } from '../lib/useAnnouncer'
import { useFocusOnRemove } from '@/lib/useFocusOnRemove'
import { clientLabel, toolLabel } from '../lib/auditNames'

/** 결과 코드의 화면 말(코드 자체는 data-code 로 둔다). 모르는 코드는 「실패」 — 사유는 코드가 알려 준다. */
const RESULT_LABEL: Record<string, string> = { ok: '성공', started: '끝나지 않음', internal: '서버 오류' }
const resultLabel = (code: string) => RESULT_LABEL[code] ?? '실패'

/** 계정 식별자는 끝 여섯 글자만 — 팀원 목록의 「계정 …xxxxxx」 꼴과 같다. */
const who = (e: AuditEventOut) => `계정 …${e.user_sub.slice(-6)}`

/**
 * 설정 > 연결 기록(#552): 외부 연결(MCP)이 한 쓰기를 읽기 전용 표로 본다. 관리자만 — 서버가 다시 막는다.
 * 시각·도구·결과·누가가 열이고, 없으면 빈 상태 한 줄, 못 불러오면 오류와 「다시 시도」.
 */
export default function AuditSection() {
  const first = useLoad(() => listAuditEvents(), [], '연결 기록을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.')
  const [more, setMore] = useState<{ items: AuditEventOut[]; next: string | null } | null>(null)
  const [moreError, setMoreError] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const keepMore = useFocusOnRemove() // 마지막 쪽을 받으면 「더 보기」가 사라진다(#659)
  const { region: moreRegion, announce: say } = useAnnouncer() // 표에 줄만 붙는다 — 말로 알린다(#684)

  if (first.error && !first.data) return <LoadError message={first.error} onRetry={first.reload} />
  if (!first.data) return <p className="text-sm text-muted-foreground">불러오는 중...</p>
  const items = [...first.data.items, ...(more?.items ?? [])]
  const next = more ? more.next : first.data.next_cursor

  const loadMore = async () => {
    if (!next || loadingMore) return
    const r = await runAction(() => listAuditEvents(next), setMoreError, { fallback: '다음 기록을 불러오지 못했습니다. 다시 시도하세요.', setBusy: setLoadingMore })
    if (!r.ok) return
    say(`연결 기록 ${r.value.items.length}건을 더 불러왔습니다.`)
    setMore({ items: [...(more?.items ?? []), ...r.value.items], next: r.value.next_cursor })
  }

  return (
    <section aria-labelledby="audit-heading" className="space-y-3">
      <h2 id="audit-heading" className="text-sm font-semibold">연결 기록</h2>
      {first.error && <LoadError message={first.error} onRetry={first.reload} />}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">연결 기록이 없습니다.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow><TableHead>시각</TableHead><TableHead>도구</TableHead><TableHead>결과</TableHead><TableHead>누가</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {items.map((e) => (
              <TableRow key={e.id} data-testid="audit-row">
                <TableCell className="whitespace-nowrap">{formatDateTime(e.created_at)}</TableCell>
                <TableCell className="break-all" title={e.tool}>{toolLabel(e.tool)}</TableCell>
                <TableCell><span data-code={e.result_code}>{resultLabel(e.result_code)}</span></TableCell>
                <TableCell className="break-all">{who(e)}{e.client_id && <span className="block text-xs text-muted-foreground" title={e.client_id}>{clientLabel(e.client_id)}</span>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {moreRegion}
      {moreError && <p role="alert" className="text-sm text-destructive">{moreError}</p>}
      {next && <Button ref={keepMore} type="button" variant="outline" size="sm" aria-disabled={loadingMore || undefined} onClick={() => void loadMore()}>더 보기</Button>}
    </section>
  )
}
