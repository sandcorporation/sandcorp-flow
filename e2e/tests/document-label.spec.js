const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')
const { expectDocumentReady } = require('./documents')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'

async function setup() {
  const api = await request.newContext({ baseURL: API_URL })
  const tenant = await provisionTenant(`Document Label E2E ${Date.now()}`)
  await api.dispose()
  return { tenant }
}

async function agentToken(tenant) {
  return tenant.token
}

async function loginAsTenantAgent(page, tenant) {
  await openMemberSession(page, ADMIN_URL, tenant.token)
  await expect(page.locator('a:has-text("문서")')).toBeVisible({ timeout: 10000 })
}

test.describe('Document Label', () => {
  let tenant

  test.beforeAll(async () => {
    const ctx = await setup()
    tenant = ctx.tenant
  })

  // ── 키보드: 「문서 올리기」 → 파일을 고르면 이름 칸 없이 파일 이름으로 바로 올라간다(#609) ─────────────
  test('키보드로 파일을 고르면 파일 이름으로 바로 올라가고 초점이 「문서 올리기」로 돌아온다', async ({ page }) => {
    await loginAsTenantAgent(page, tenant)

    // 키보드 진입(#396): 버튼에 초점을 두고 Enter 로 파일 고르기 창을 연다
    // filechooser 구독은 탭 이동 전에 건다(#410). Playwright 클라이언트는 구독(가로채기 켜기)을 기다리지 않고 보내므로,
    // Enter 와 나란히 걸면 가로채기가 켜지기 전에 파일 창이 열려 사건이 오지 않는다 — 앞선 동작들의 왕복이 구독을 먼저 끝낸다.
    const chooserOpened = page.waitForEvent('filechooser')
    await page.locator('a:has-text("문서")').click()
    const uploadButton = page.getByRole('button', { name: /문서 올리기/ })
    await uploadButton.focus()
    await expect(uploadButton).toBeFocused()
    await page.keyboard.press('Enter')
    const chooser = await chooserOpened
    const name = `ZX900PRO-manual-${Date.now()}.txt`
    await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('The unit offers ten assignable footswitches.') })

    await expect(page.locator('tr', { has: page.locator(`text=${name}`) })).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('textbox', { name: /문서 이름/ })).toHaveCount(0)
    await expect(uploadButton).toBeFocused()
  })

  // ── 올린 문서의 이름은 파일 이름이고, 바꾸기는 목록에서 한다 ───────────────
  test('파일을 고르면 파일 이름의 문서가 바로 생긴다', async ({ page }) => {
    await loginAsTenantAgent(page, tenant)

    const ts = Date.now()
    await page.setInputFiles('#file-upload', {
      name: `rawfile-${ts}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from('FCB1010 power supply requires 9V DC adapter.'),
    })

    await expect(page.locator('tr', { has: page.locator(`text=rawfile-${ts}.txt`) })).toBeVisible({ timeout: 10000 })
  })

  // ── 목록에서 레이블을 수정하면 새 이름으로 갱신된다 ───────────────────────────
  test('목록에서 레이블을 수정하면 새 이름이 표시되고 재인덱싱된다', async ({ page }) => {
    const token = await agentToken(tenant)
    const ts = Date.now()
    const api = await request.newContext({ baseURL: API_URL })
    const upload = await api.post('/api/tenant/documents/', {
      headers: { Authorization: `Bearer ${token}` },
      multipart: {
        file: {
          name: `editme-${ts}.txt`,
          mimeType: 'text/plain',
          buffer: Buffer.from('Expression pedal calibration procedure for the device.'),
        },
      },
    })
    // 색인은 서버 비동기 작업이라 알릴 사건이 없다 — API 로 ready 를 다시 보고, 화면은 ready 인 채로 연다
    // (화면 목록은 3초 주기로 새로고침해 3초 한도 안에 ready 를 기다릴 수 없다, #257).
    const docId = (await upload.json()).id
    await expectDocumentReady(api, token, docId)
    await api.dispose()

    await loginAsTenantAgent(page, tenant)
    const docRow = page.locator('tr', { has: page.locator(`text=editme-${ts}.txt`) })
    await expect(docRow).toBeVisible({ timeout: 10000 })
    await expect(docRow.getByText('검색 가능', { exact: true })).toBeVisible()

    await docRow.locator('[data-testid="edit-label"]').click()
    // 편집 모드에서는 셀의 파일명 텍스트가 input으로 대체되므로 페이지 레벨로 찾는다
    // (한 번에 한 행만 편집되므로 input은 페이지에 하나뿐)
    const editInput = page.locator('[data-testid="edit-label-input"]')
    await expect(editInput).toBeVisible()
    await editInput.fill(`ZX900PRO-${ts}`)
    await page.locator('[data-testid="save-label"]').click()

    await expect(page.locator('tr', { has: page.locator(`text=ZX900PRO-${ts}`) })).toBeVisible({ timeout: 10000 })
  })
})
