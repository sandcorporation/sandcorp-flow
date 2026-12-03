const { test, expect } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'

// 폰(390px) 대시보드 머리띠는 조직 이름·☰ 한 줄이다(#478, #497) — 사람·테마·로그아웃·계정 단추는 메뉴 안에 있다.
test('390폭: 머리띠가 한 줄이고 사람·로그아웃·계정 단추는 메뉴에서 쓴다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const tenant = await provisionTenant(`Header Narrow ${Date.now()}`)
  await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/flows')
  await expect(page.getByRole('banner')).toHaveCount(0) // 두 번째 줄(사람·로그아웃)이 없다
  const brandRow = page.locator('aside > div').first()
  const box = await brandRow.boundingBox()
  expect(box.height).toBeLessThanOrEqual(64) // 한 줄 = 최소 높이 48 + 여백. 두 줄이면 90 안팎
  await page.getByRole('button', { name: '메뉴' }).click()
  const account = page.getByRole('group', { name: '계정' })
  await expect(account.getByRole('button', { name: '로그아웃', exact: true })).toBeVisible()
  await expect(account.getByRole('button', { name: '모든 기기에서 로그아웃' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
