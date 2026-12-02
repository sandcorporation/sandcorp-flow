const { test, expect } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'

// 폰(390px) 대시보드 머리띠는 한 줄이다(#478) — 계정 단추는 메뉴 안에 있다.
test('390폭: 머리띠가 두 줄로 접히지 않고 계정 단추는 메뉴에서 쓴다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const tenant = await provisionTenant(`Header Narrow ${Date.now()}`)
  await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/flows')
  const header = page.getByRole('banner')
  await expect(header.getByRole('button', { name: '로그아웃' })).toBeVisible()
  const box = await header.boundingBox()
  expect(box.height).toBeLessThanOrEqual(64) // 한 줄 = 최소 높이 48 + 여백. 두 줄이면 90 안팎
  await expect(header.getByRole('button', { name: '모든 기기에서 로그아웃' })).toHaveCount(0)
  await page.getByRole('button', { name: '메뉴' }).click()
  await expect(page.getByRole('group', { name: '계정' }).getByRole('button', { name: '모든 기기에서 로그아웃' })).toBeVisible()
})
