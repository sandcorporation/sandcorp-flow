// 11바퀴 어드민 화면: 폰 하단 시트와 진행 중 작업(#632). 배포·세션 같은 앞 단계는 화면이 아니라 시드·API 로 만든다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')
const { watchConsoleErrors } = require('./settle')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

/** 새 조직의 기본 흐름. API 로 초안·버전을 만들 수 있게 api 도 함께 준다. */
async function prepare(name) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`, 15000, { defaultFlow: true })
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  const flows = await (await api.get('/api/tenant/flows/')).json()
  return { tenant, api, flow: flows.find((f) => f.is_public) }
}

test.describe('폰 시트와 진행 중 작업(#632)', () => {
  test.use(PHONE)

  test('버전 저장이 늦는 동안 시트를 닫았다 다시 열어도 요청은 1건이고, 실패하면 다시 저장된다', async ({ page }) => {
    const { tenant, flow } = await prepare('Loop11 Sheet')
    const errors = watchConsoleErrors(page)
    let sent = 0
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/api/tenant/flows/*/versions/', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent += 1
      if (sent > 1) return route.continue()
      await held
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"busy"}' })
    })
    await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
    const tabs = page.getByRole('navigation', { name: '하단 탭' })
    const sheet = page.getByRole('dialog', { name: '버전' })
    const save = sheet.getByRole('button', { name: '버전 저장' })
    await tabs.getByRole('button', { name: '버전' }).tap()
    await save.tap()
    await page.getByRole('button', { name: '시트 닫기' }).tap()
    await expect(sheet).toHaveCount(0)
    // 키보드로 다시 열고 눌러도 같은 작업은 가지 않는다 — 낭독에도 처리 중(aria-disabled)이다
    await tabs.getByRole('button', { name: '버전' }).press('Enter')
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    await save.press('Enter')
    release()
    await expect(sheet.getByRole('alert')).toHaveText('버전을 저장하지 못했습니다.')
    expect(sent).toBe(1)
    await save.press('Enter')
    await expect(sheet.getByRole('status').filter({ hasText: /버전을/ })).toBeVisible()
    expect(sent).toBe(2)
    expect(errors.filter((e) => !e.startsWith('HTTP 503'))).toEqual([])
  })
})

const DEMO_GRAPH = {
  nodes: [
    { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 60 }, config: {} },
    { id: 'lookup', kind: 'http_tool', code: 'N-02', name: '주문 조회', position: { x: 260, y: 60 }, config: { method: 'GET', url: 'https://demo-api.flow.sandcorp.co.kr/orders/1' } },
  ],
  edges: [{ from: 'start', to: 'lookup' }],
}

/** 가짜 API 단계가 있는 초안 — 머리 「배포」가 확인 경고를 연다. */
async function prepareDemo(name) {
  const ctx = await prepare(name)
  expect((await ctx.api.put(`/api/tenant/flows/${ctx.flow.id}/draft/`, { data: { graph: DEMO_GRAPH } })).ok()).toBeTruthy()
  return ctx
}

test.describe('도착 초점(#633)', () => {
  test('키보드로 누른 머리 「배포」의 경고에 초점이 오고 낭독 트리에 경고가 있으며 Tab 으로 확인 단추에 닿는다', async ({ page }) => {
    const { tenant, flow } = await prepareDemo('Loop11 Head Deploy')
    await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
    await page.getByRole('button', { name: '배포', exact: true }).press('Enter')
    const warn = page.locator('#deploy-confirm-warn')
    await expect(warn).toBeFocused()
    await expect(page.getByRole('group', { name: '배포 확인' })).toMatchAriaSnapshot(`
      - group "배포 확인":
        - alert
        - paragraph: /전에 확인하세요/
    `)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '‘주문 조회’ 단계 열기' })).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)
    test('「배포」 경고와 「단계 열기」의 단계 제목에 초점이 있다(시트가 덮지 않는다)', async ({ page }) => {
      const { tenant, flow } = await prepareDemo('Loop11 Open Step')
      await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
      await page.getByRole('button', { name: '배포', exact: true }).tap()
      await expect(page.locator('#deploy-confirm-warn')).toBeFocused()
      await page.getByRole('button', { name: '‘주문 조회’ 단계 열기' }).tap()
      const sheet = page.getByRole('dialog', { name: '단계 설정' })
      const head = sheet.getByRole('heading', { name: '주문 조회' })
      await expect(head).toBeFocused()
      await expect(head).toBeInViewport()
      await page.keyboard.press('Tab')
      expect(await sheet.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el)).toBe(true)
    })
  })

  test('대화 상세에 닿으면 초점이 제목에 있고 Tab 이 이어진다', async ({ page }) => {
    const { tenant } = await prepare('Loop11 Session')
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/sessions/00000000-0000-0000-0000-000000000000')
    const head = page.getByRole('heading', { level: 1, name: '대화' })
    await expect(head).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '대화 내역' })).toBeFocused()
  })

  test('늦게 온 승인 거절은 그 사이 옮긴 초점을 두고 알린다', async ({ page }) => {
    const { tenant } = await prepare('Loop11 Approval')
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/api/tenant/config/', async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue()
      await held
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: '승인할 다른 관리자가 없습니다.', code: 'approval_needs_second_admin' }) })
    })
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=deploy')
    await page.getByLabel('배포에 관리자 승인 필요').press('Space')
    await page.getByRole('button', { name: '저장', exact: true }).press('Enter')
    const other = page.getByRole('tab', { name: '일반' })
    await other.press('Enter')
    await other.focus()
    release()
    await expect(page.getByRole('alert')).toHaveText('승인할 다른 관리자가 없습니다.')
    await expect(other).toBeFocused()
  })
})
