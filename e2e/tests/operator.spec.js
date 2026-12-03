const { test, expect } = require('@playwright/test')
const { openOperatorSession } = require('./operatorToken')
const { dropOwnerInvite } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'

// Operator 로그인은 sandcorp-auth 콜백뿐이다(#21). 실제 sandcorp-auth를 부를 수 없으므로
// 로그인 화면은 버튼·거절 화면까지만 보고, 들어간 뒤의 흐름은 시드한 세션(seed_e2e_operator)으로 연다.
test.describe('운영자 플로우', () => {
  test('로그인 화면은 비밀번호 대신 sandcorp 로그인 버튼을 보여 준다', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/admin-ui/operator`)

    await expect(page.getByRole('button', { name: 'sandcorp 계정으로 로그인' })).toBeVisible()
    await expect(page.locator('input[type="password"]')).toHaveCount(0)
  })

  test('콜백이 거절하면 거절 화면을 보여 준다', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/admin-ui/operator?login_error=member`)

    await expect(page.locator('text=로그인할 수 없습니다')).toBeVisible()
    await expect(page.getByRole('button', { name: '다시 로그인' })).toBeVisible()
  })

  test('운영자가 새 조직을 생성할 수 있다', async ({ page }) => {
    await openOperatorSession(page, ADMIN_URL)
    await expect(page.locator('text=조직 목록')).toBeVisible()

    const tenantName = `E2E 테스트 조직 ${Date.now()}`
    await page.fill('input[placeholder="조직 이름"]', tenantName)
    await page.click('button:has-text("추가")')

    await expect(page.locator(`text=${tenantName}`).first()).toBeVisible({ timeout: 5000 })
  })

  // #684: Enter 와 「추가」 두 길 모두 한 번만 보이는 키 카드로 초점이 가고 낭독 줄이 뜬다.
  for (const how of ['Enter', '추가 단추']) {
    test(`조직을 ${how}로 추가하면 초점이 키 카드로 가고 알린다`, async ({ page }) => {
      await openOperatorSession(page, ADMIN_URL)
      await expect(page.getByRole('heading', { name: '조직 목록' })).toBeVisible()
      const name = `E2E 키 카드 ${how} ${Date.now()}`
      const input = page.getByRole('textbox', { name: '조직 이름' })
      await input.fill(name)
      if (how === 'Enter') await input.press('Enter')
      else await page.getByRole('button', { name: '추가', exact: true }).press('Enter')
      await expect(page.getByTestId('created-key')).toBeFocused()
      await expect(page.getByRole('status').filter({ hasText: name })).toHaveText(`「${name}」 조직을 추가했습니다. 키와 첫 관리자 링크는 한 번만 보입니다.`)
    })
  }

  // #424: 서버가 「모든 기기 로그아웃」을 거절하면 화면에 남아 알린다 — 다른 기기 세션이 끊겼다고 믿게 두지 않는다.
  test('모든 기기 로그아웃이 서버에서 실패하면 화면에 남아 알린다', async ({ page }) => {
    await page.route('**/api/operator/auth/logout-all', (route) => route.fulfill({ status: 503, body: '{}' }))
    await openOperatorSession(page, ADMIN_URL)
    await expect(page.locator('text=조직 목록')).toBeVisible()

    const answered = page.waitForResponse((r) => r.url().endsWith('/api/operator/auth/logout-all'))
    await page.getByRole('button', { name: '계정' }).click()
    await page.getByRole('button', { name: '모든 기기에서 로그아웃' }).click()
    await answered
    await expect(page.getByRole('alert')).toContainText('모든 기기에서 로그아웃하지 못했습니다')
    await expect(page.getByRole('button', { name: '계정' })).toBeFocused()
  })

  // #66: 멤버 없이 만든 테넌트는 「주인 없음」이다. 목록에서 Admin 초대를 내 수락시키면 배지가 사라진다.
  test('주인 없는 조직에 Admin 초대를 내고 수락되면 「주인 없음」이 사라진다', async ({ page }) => {
    await openOperatorSession(page, ADMIN_URL)
    const name = `Orphan E2E ${Date.now()}`
    await page.fill('input[placeholder="조직 이름"]', name)
    await page.click('button:has-text("추가")')
    const row = page.locator('tr', { hasText: name })
    await expect(row.getByText('주인 없음')).toBeVisible({ timeout: 5000 })

    await row.getByRole('button', { name: '관리자 초대 링크 만들기' }).click()
    const url = await page.locator('code', { hasText: 'invite=' }).last().innerText()
    const raw = new URL(url).searchParams.get('invite')
    dropOwnerInvite(raw)

    await expect(async () => {
      await page.reload()
      await expect(page.locator('tr', { hasText: name }).getByText('주인 없음')).toHaveCount(0, { timeout: 1000 })
    }).toPass({ timeout: 20000 })
  })
})
