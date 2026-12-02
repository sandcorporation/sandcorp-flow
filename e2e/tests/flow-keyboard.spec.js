const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'

// 키보드만 쓰는 사람이 편집기에서 「버전 저장」까지 Tab 몇 번에 닿는지(#476). 캔버스 노드·선이 각각 tab stop 이던 때는 노드를 다 지나느라 70번 넘게 걸렸다.
const MAX_TABS_TO_SAVE_VERSION = 30

test('편집기: 단계가 많아도 Tab 몇 번으로 「버전 저장」에 닿는다', async ({ page }) => {
  const tenant = await provisionTenant(`Flow Keyboard ${Date.now()}`)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  // 노드는 화면이 아니라 API 로 만든다(3초 한도) — 시작 → 답변 열두 개가 이어진 흐름.
  const nodes = [{ id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 40 }, config: {} }]
  const edges = []
  for (let i = 1; i <= 12; i++) {
    nodes.push({ id: `ai_${i}`, kind: 'ai_answer', code: `N-${String(i + 1).padStart(2, '0')}`, name: `답변 ${i}`, position: { x: i * 220, y: 40 }, config: { instructions: '임시' } })
    edges.push({ from: i === 1 ? 'start' : `ai_${i - 1}`, to: `ai_${i}` })
  }
  const made = await (await api.post('/api/tenant/flows/', { data: { name: '키보드', graph: { nodes, edges } } })).json()
  await api.dispose()
  await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${made.id}`)
  await expect(page.locator('.react-flow__node')).toHaveCount(13)
  await expect(page.getByRole('button', { name: '버전 저장' })).toBeVisible()

  // 초점이 닿는 곳을 차례로 적는다 — 이름은 접근성 이름이 아니라 글·aria-label 이면 충분하다.
  await page.evaluate(() => {
    window.__stops = []
    document.addEventListener('focusin', (e) => {
      const el = e.target
      window.__stops.push(el.closest('.react-flow__node') ? 'REACT_FLOW_NODE' : (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40))
    })
    document.body.focus()
  })
  for (let i = 0; i < MAX_TABS_TO_SAVE_VERSION; i++) await page.keyboard.press('Tab')
  const stops = await page.evaluate(() => window.__stops)
  const at = stops.indexOf('버전 저장')
  expect(at, `Tab ${MAX_TABS_TO_SAVE_VERSION}번 안에 「버전 저장」에 닿아야 한다 — 닿은 곳: ${stops.join(' > ')}`).toBeGreaterThanOrEqual(0)
  expect(stops).not.toContain('REACT_FLOW_NODE') // 노드 하나하나는 tab stop 이 아니다 — 단계 이름(N-코드 없음)이 아니라 노드 요소로 판정한다(#538)
})
