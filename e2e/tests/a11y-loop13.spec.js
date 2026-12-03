// 13바퀴 어드민 화면: 눌린 단추가 사라지거나 비활성이 되는 동작 뒤의 초점(#677·#678). 키보드(Enter)로만 누른다.
const { test, expect } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const SHOTS = process.env.SHOTS_DIR
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

async function openRoute(page, name, route) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`)
  await openMemberSession(page, ADMIN_URL, tenant.token, route)
}

test.describe('팀원 역할 바꾸기 뒤 초점(#677)', () => {
  test('바꾼 뒤 초점은 바뀐 역할을 읽는 그 행의 단추에 있다', async ({ page }) => {
    await openRoute(page, 'Loop13 Role', 'tenant/agents')
    const row = page.getByRole('row').filter({ hasText: '둘째' })
    await row.getByRole('button', { name: /팀원으로 바꾸기$/ }).press('Enter')
    const promote = row.getByRole('button', { name: /관리자로 바꾸기$/ })
    await expect(promote).toBeFocused()
    await shot(page, '677-desktop-role')
    await page.keyboard.press('Enter')
    await expect(row.getByRole('button', { name: /팀원으로 바꾸기$/ })).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('터치로 바꿔도 초점은 바뀐 단추에 있다', async ({ page }) => {
      await openRoute(page, 'Loop13 Role Phone', 'tenant/agents')
      const row = page.getByRole('row').filter({ hasText: '둘째' })
      await row.getByRole('button', { name: /팀원으로 바꾸기$/ }).tap()
      const promote = row.getByRole('button', { name: /관리자로 바꾸기$/ })
      await expect(promote).toBeFocused()
      await promote.scrollIntoViewIfNeeded()
      await shot(page, '677-390-role')
    })
  })
})
