/** 화면마다 h1 하나(#572) — 메뉴 이름과 같은 낱말. 탭 제목은 DashboardLayout.test. fetch 경계만 대역이다. */
import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { SCREEN } from '../lib/screenNames'
import KnowledgeGraphTab from './KnowledgeGraphTab'
import VisitorsTab from './VisitorsTab'
import ConfigTab from './ConfigTab'
import TenantUsageTab from './TenantUsageTab'
import AgentsTab from './AgentsTab'
import OperatorUsageTab from './OperatorUsageTab'
import DocumentsTab from './DocumentsTab'
import FlowsTab from './FlowsTab'
import HitlTab from './HitlTab'
import OperatorTenants from '../pages/OperatorTenants'

beforeEach(() => {
  vi.stubGlobal('EventSource', class { onmessage = null; onopen = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const usage = { total_tokens: 0, cost_usd: '0', by_call_type: [], by_tenant: [], daily: [], unpriced_models: [], unpriced_requests: 0 }
    return new Response(JSON.stringify(String(url).includes('usage') ? usage : []), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

const screens: [string, () => JSX.Element, string | null][] = [
  ['지식', () => <KnowledgeGraphTab />, SCREEN.graph],
  ['방문자', () => <VisitorsTab />, SCREEN.visitors],
  ['설정', () => <ConfigTab />, SCREEN.config],
  ['사용량', () => <TenantUsageTab />, SCREEN.usage],
  ['팀원', () => <AgentsTab />, SCREEN.agents],
  ['대표 사용량', () => <OperatorUsageTab />, SCREEN.operatorUsage],
  ['문서(기존 h1)', () => <DocumentsTab />, SCREEN.documents],
  ['흐름(기존 h1)', () => <FlowsTab />, SCREEN.flows],
  ['조직(기존 h1)', () => <OperatorTenants />, SCREEN.operatorTenants],
  ['상담 콘솔(기존 h1)', () => <HitlTab />, null],
]

describe('화면 제목 h1', () => {
  it.each(screens)('%s 화면에는 h1 이 하나다', async (_n, ui, title) => {
    render(<MemoryRouter>{ui()}</MemoryRouter>)
    const h1s = await screen.findAllByRole('heading', { level: 1 })
    expect(h1s).toHaveLength(1)
    if (title) expect(h1s[0]).toHaveTextContent(title)
  })
})
