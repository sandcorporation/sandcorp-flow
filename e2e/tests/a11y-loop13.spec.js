// 13바퀴 어드민 화면: 눌린 단추가 사라지거나 비활성이 되는 동작 뒤의 초점(#677·#678). 키보드(Enter)로만 누른다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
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

/** 비밀 `CRM_TOKEN` 과 허용 도메인 하나가 이미 있는 조직의 「비밀·허용 도메인」 화면. */
async function openSecrets(page, name) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  expect((await api.put('/api/tenant/secrets/CRM_TOKEN', { data: { value: 'sk-live-ABCDEFGH-12345678' } })).ok()).toBeTruthy()
  expect((await api.post('/api/tenant/allowed-domains/', { data: { pattern: 'api.example.com' } })).ok()).toBeTruthy()
  await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=secrets')
  await expect(page.getByRole('button', { name: 'CRM_TOKEN 삭제' })).toBeVisible()
}

test.describe('설정 비밀·허용 도메인 뒤 초점(#678)', () => {
  test('「비밀 저장」 뒤에는 이름 칸에 있다', async ({ page }) => {
    await openSecrets(page, 'Loop13 Save')
    await page.getByLabel('비밀 이름').fill('NEW_TOKEN')
    await page.getByLabel('비밀 값').fill('sk-live-ABCDEFGH-12345678')
    await page.getByRole('button', { name: '비밀 저장' }).press('Enter')
    await expect(page.getByRole('button', { name: 'NEW_TOKEN 삭제' })).toBeVisible()
    await expect(page.getByLabel('비밀 이름')).toBeFocused()
    await shot(page, '678-desktop-saved')
  })

  test('「삭제」는 확인 문구를 읽는 「삭제 확인」으로, 취소하면 「삭제」, 지우면 이름 칸으로 간다', async ({ page }) => {
    await openSecrets(page, 'Loop13 Delete')
    const remove = page.getByRole('button', { name: 'CRM_TOKEN 삭제' })
    await remove.press('Enter')
    const confirm = page.getByRole('button', { name: '삭제 확인' })
    await expect(confirm).toBeFocused()
    await expect(confirm).toHaveAccessibleDescription(/CRM_TOKEN 을\(를\) 지울까요\?/)
    await shot(page, '678-desktop-confirm')
    await page.getByRole('button', { name: '취소' }).press('Enter')
    await expect(remove).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('등록된 비밀이 없습니다.')).toBeVisible()
    await expect(page.getByLabel('비밀 이름')).toBeFocused()
  })

  test('교체를 열고 닫고 끝내도, 허용 도메인을 지워도 초점이 남는다', async ({ page }) => {
    await openSecrets(page, 'Loop13 Replace')
    const open = page.getByRole('button', { name: 'CRM_TOKEN 값 바꾸기' })
    const value = page.getByLabel('CRM_TOKEN 새 값')
    await open.press('Enter')
    await expect(value).toBeFocused()
    await page.getByRole('button', { name: '취소' }).press('Enter')
    await expect(open).toBeFocused()
    await page.keyboard.press('Enter')
    await value.fill('sk-live-NEWVALUE-87654321')
    await page.getByRole('button', { name: '교체' }).press('Enter')
    await expect(value).toHaveCount(0)
    await expect(open).toBeFocused()
    await page.getByRole('button', { name: 'api.example.com 삭제' }).press('Enter')
    await expect(page.getByText('등록된 도메인이 없습니다.')).toBeVisible()
    await expect(page.getByLabel('허용 도메인 패턴')).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('터치로 「삭제」를 눌러도 「삭제 확인」에 초점이 있다', async ({ page }) => {
      await openSecrets(page, 'Loop13 Delete Phone')
      await page.getByRole('button', { name: 'CRM_TOKEN 삭제' }).tap()
      const confirm = page.getByRole('button', { name: '삭제 확인' })
      await expect(confirm).toBeFocused()
      await expect(confirm).toBeInViewport()
      await shot(page, '678-390-confirm')
    })
  })
})
