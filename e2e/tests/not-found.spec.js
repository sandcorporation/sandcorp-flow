const { test, expect } = require('@playwright/test')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'

// 404 화면은 390폭 라우트 목록(narrow-routes.json)에서 빠지므로 넘침도 여기서 본다(#368).
test('없는 /admin-ui/ 경로는 404 화면이다(390폭)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto(`${ADMIN_URL}/admin-ui/no-such-page`)

  await expect(page.getByRole('heading', { name: '페이지를 찾을 수 없습니다' })).toBeVisible()
  await expect(page).toHaveTitle('페이지를 찾을 수 없습니다 — Sandcorp Flow')
  await expect(page.getByRole('link', { name: '홈으로 가기' })).toHaveAttribute('href', '/')
  await expect(page.getByRole('link', { name: '로그인으로 가기' })).toHaveAttribute('href', '/admin-ui/tenant')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
})
