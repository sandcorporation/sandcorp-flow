// 10바퀴 어드민 화면(#606): 로그인 전 화면의 탭 제목, 새 화면에 닿았을 때·오류 뒤 키보드 초점, 편집기의 id 한 개.
// 낭독기 대신 document.title·activeElement·접근성 트리로 본다. 배포·세션 같은 앞 단계는 화면이 아니라 시드·API 로 만든다.
const { test, expect } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'

test.describe('탭 제목(#606)', () => {
  for (const [path, title] of [
    ['tenant', '로그인 · Sandcorp Flow'],
    ['operator', '운영자 로그인 · Sandcorp Flow'],
    ['try', '체험 · Sandcorp Flow'],
  ]) {
    test(`/${path} 의 탭 제목은 「${title}」`, async ({ page }) => {
      await page.goto(`${ADMIN_URL}/admin-ui/${path}`)
      await expect(page).toHaveTitle(title)
    })
  }
})

test.describe('초점(#606)', () => {
  test('흐름 목록에서 Enter 로 편집기에 닿으면 초점이 제목(h1)에 있고, 편집기 패널 id 는 하나다', async ({ page }) => {
    const tenant = await provisionTenant(`A11y10 Arrive ${Date.now()}`, 15000, { defaultFlow: true })
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/flows')
    const link = page.getByRole('main').getByRole('link').first()
    const name = (await link.innerText()).trim()
    await link.focus()
    await page.keyboard.press('Enter')
    const h1 = page.getByRole('heading', { level: 1, name })
    await expect(h1).toBeVisible()
    await expect(h1).toBeFocused()
    await expect(page.locator('#editor-panel')).toHaveCount(1)
  })

  test('흐름 이름이 겹쳐 「만들기」가 거절되면 초점이 오류 알림에 있다', async ({ page }) => {
    const tenant = await provisionTenant(`A11y10 Dup ${Date.now()}`, 15000, { defaultFlow: true })
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/flows')
    const name = (await page.getByRole('main').getByRole('link').first().innerText()).trim()
    const input = page.getByLabel('새 흐름 이름')
    await input.fill(name)
    await input.press('Enter')
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).toBeFocused()
  })
})

// SHOTS_DIR 이 있을 때만 — 고친 화면의 데스크톱·390 사진.
const fs = require('fs')
const path = require('path')
const SHOTS = process.env.SHOTS_DIR
test.describe('스크린샷(SHOTS_DIR)', () => {
  test.skip(!SHOTS, 'SHOTS_DIR 이 있을 때만')
  for (const [label, width, height] of [['desktop', 1366, 800], ['phone390', 390, 844]]) {
    test(`${label}: 로그인·문서·손님·흐름 목록·배포 확인`, async ({ page }) => {
      fs.mkdirSync(SHOTS, { recursive: true })
      await page.setViewportSize({ width, height })
      const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`) })
      await page.goto(`${ADMIN_URL}/admin-ui/tenant`)
      await expect(page).toHaveTitle('로그인 · Sandcorp Flow')
      await shot('login')
      const tenant = await provisionTenant(`A11y10 Shots ${label} ${Date.now()}`, 15000, { defaultFlow: true })
      for (const [route, name] of [['tenant/documents', 'documents'], ['tenant/visitors', 'visitors'], ['tenant/flows', 'flows'], ['tenant/hitl', 'hitl']]) {
        await openMemberSession(page, ADMIN_URL, tenant.token, route)
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
        await shot(name)
      }
    })
  }
})
