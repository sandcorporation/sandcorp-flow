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
