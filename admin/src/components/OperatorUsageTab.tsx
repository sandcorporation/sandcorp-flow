import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { useState } from 'react'
import { useLoad } from '@/lib/useLoad'
import LoadError from './LoadError'
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts'
import { compactTokens, trendDots } from '@/lib/usageChart'
import { operatorUsage } from '../api'
import type { OperatorUsageOut } from '../generated/model'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CostCell, CostTotal, DailyCostTable, TokenWord } from './UsageCost'
import ScreenTitle from './ScreenTitle'
import { SCREEN } from '../lib/screenNames'
import { tenantMarkIfNeeded, duplicateNames } from '@/lib/tenantMark'

// 긴 이름이 툴팁(숨겨져 있어도)으로 390폭 밖까지 밀지 않게(#90)
const TOOLTIP_WRAP = { maxWidth: 260 }
const TOOLTIP_BOX = { whiteSpace: 'normal' as const, overflowWrap: 'anywhere' as const }

const PERIODS = [{ d: 7, label: '7일' }, { d: 30, label: '30일' }, { d: 90, label: '90일' }]

export default function OperatorUsageTab() {
  const [days, setDays] = useState(30)
  // 기간이 바뀌면 앞 기간 숫자를 비운다 — 실패해도 새 기간 버튼 아래 옛 숫자가 남지 않는다.
  const { data, error, reload } = useLoad<OperatorUsageOut>(() => operatorUsage(days), [days])

  const dup = duplicateNames((data?.by_tenant ?? []).map(t => t.tenant_name))
  const markOf = (t: { tenant_id: string; tenant_name: string }) => tenantMarkIfNeeded({ id: t.tenant_id, name: t.tenant_name }, dup)

  return (
    <>
      <ScreenTitle>{SCREEN.operatorUsage}</ScreenTitle>
    <div className="space-y-4">
      <div role="group" aria-label="기간" className="flex items-center gap-2">
        {PERIODS.map(p => (
          <Button key={p.d} size="sm" variant={days === p.d ? 'default' : 'outline'} aria-pressed={days === p.d} onClick={() => setDays(p.d)}>
            {p.label}
          </Button>
        ))}
      </div>

      {error ? (
        <LoadError className="py-8" message={error} onRetry={reload} />
      ) : !data ? (
        <p className="py-8 text-center text-sm text-muted-foreground">불러오는 중…</p>
      ) : (
        <>
          <Card>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground">전체 조직 총 사용량</div>
              <div className="text-3xl font-bold">AI 호출 {data.by_tenant.reduce((n, t) => n + t.request_count, 0).toLocaleString()}번</div>
              <div className="mt-1 text-xs text-muted-foreground"><TokenWord /> <span data-testid="usage-total">{data.total_tokens.toLocaleString()}</span></div>
            </CardContent>
          </Card>

          <CostTotal label="전체 조직 총 비용(달러)" cost={data.cost_usd} unpriced={data.unpriced_models} requests={data.unpriced_requests} />

          <Card>
            <CardContent className="space-y-4 pt-6">
              <div className="text-sm font-semibold">조직별</div>
              <Table>
                <TableHeader>
                  <TableRow><TableHead>조직</TableHead><TableHead><TokenWord /></TableHead><TableHead>호출</TableHead><TableHead>비용</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {data.by_tenant.map(t => (
                    <TableRow key={t.tenant_id} data-testid="tenant-row">
                      <TableCell>{t.tenant_name}{markOf(t) && <span aria-hidden="true" title="같은 이름 조직 구분 표시" className="ml-2 text-xs text-muted-foreground">{markOf(t)}</span>}</TableCell>
                      <TableCell>{t.total_tokens.toLocaleString()}</TableCell>
                      <TableCell>{t.request_count.toLocaleString()}</TableCell>
                      <TableCell><CostCell cost={t.cost_usd} unpriced={t.unpriced_models} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div aria-hidden="true">
                <ResponsiveContainer width="100%" height={240}>
                <BarChart data={data.by_tenant.map(t => ({ ...t, label: `${t.tenant_name} ${markOf(t)}`.trim() }))}>
                  <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" tickFormatter={(v: string) => { const name = v.replace(/ #[0-9a-f]{8}$/, ''); return name.length > 8 ? `${name.slice(0, 8)}…` : name }} /><YAxis tickFormatter={compactTokens} /><Tooltip wrapperStyle={TOOLTIP_WRAP} contentStyle={TOOLTIP_BOX} />
                  <Bar dataKey="total_tokens" isAnimationActive={false} fill="hsl(var(--flow-accent))" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <DailyCostTable title="일별 비용(전체)" daily={data.daily} />

          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="text-sm font-semibold">일별 추이(전체)</div>
              <div aria-hidden="true">
                <ResponsiveContainer width="100%" height={220}>
                <LineChart data={data.daily}>
                  <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis tickFormatter={compactTokens} /><Tooltip wrapperStyle={TOOLTIP_WRAP} contentStyle={TOOLTIP_BOX} />
                  <Line type="monotone" dataKey="total_tokens" stroke="hsl(var(--flow-accent))" strokeWidth={2} dot={trendDots(data.daily.length)} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
    </>
  )
}
