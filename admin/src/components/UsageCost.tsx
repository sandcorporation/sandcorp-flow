import { Card, CardContent } from '@/components/ui/card'
import { unpricedNote } from '@/lib/testTrace'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'

/** 사용량 화면의 비용 표시 — 테넌트·Operator가 같이 쓴다. 단가를 모르는 호출은 0원이 아니라 「단가 모르는 호출 제외」로 알리고, 모델 이름은 툴팁(title)에 둔다(#542). */
export const fmtUsd = (cost: string) => `$${Number(cost).toFixed(4)}`

export function CostCell({ cost, unpriced }: { cost: string; unpriced: string[] | boolean }) {
  const models = Array.isArray(unpriced) ? unpriced : []
  const partial = Array.isArray(unpriced) ? unpriced.length > 0 : unpriced
  return (
    <>
      {fmtUsd(cost)}
      {partial && <span className="block break-words text-xs text-muted-foreground" title={unpricedNote(models) ?? undefined}>단가 모르는 호출 제외</span>}
    </>
  )
}

export function CostTotal({ cost, unpriced, requests, label }: { cost: string; unpriced: string[]; requests: number; label: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div data-testid="usage-cost" className="text-3xl font-bold">{fmtUsd(cost)}</div>
        {unpriced.length > 0 && (
          <p data-testid="usage-cost-unknown" className="mt-1 break-words text-xs text-muted-foreground" title={unpricedNote(unpriced) ?? undefined}>
            단가 모르는 호출 제외{requests > 0 ? ` · 호출 ${requests.toLocaleString()}번` : ''}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** 「토큰」은 일반 사용자에게 낯선 낱말이라 풀이를 툴팁(title)에 둔다(#542). */
export function TokenWord() {
  return <abbr title="AI가 읽고 쓴 글의 양을 세는 단위" className="no-underline">토큰</abbr>
}

export type DailyCostRow = { date: string; total_tokens: number; cost_usd: string; has_unpriced: boolean }

export function DailyCostTable({ daily, title }: { daily: DailyCostRow[]; title: string }) {
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="text-sm font-semibold">{title}</div>
        <div className="max-h-72 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow><TableHead>날짜</TableHead><TableHead><TokenWord /></TableHead><TableHead>비용</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {daily.map(d => (
                <TableRow key={d.date} data-testid="daily-cost-row">
                  <TableCell>{d.date}</TableCell>
                  <TableCell>{d.total_tokens.toLocaleString()}</TableCell>
                  <TableCell><CostCell cost={d.cost_usd} unpriced={d.has_unpriced} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}
