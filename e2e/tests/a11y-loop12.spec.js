// 12바퀴 어드민 화면: 낭독 알림(#658). 앞 단계(손님·상담·초안)는 화면이 아니라 API 로 만든다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession, uniqueSlug } = require('./memberToken')
const { openVisitor } = require('./visitor')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const SHOTS = process.env.SHOTS_DIR
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

/** 새 조직. 두 번째 관리자(secondToken)도 함께 있다. */
async function prepare(name, options = {}) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`, 15000, options)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  return { tenant, api }
}

/** 상담원 연결 낱말에 사람으로 넘기는 조직(가짜 LLM)과 공개 주소. */
async function prepareChat(name) {
  const ctx = await prepare(name)
  expect((await ctx.api.patch('/api/tenant/config/', { data: { model_id: 'qwen2.5:3b' } })).ok()).toBeTruthy()
  const slug = uniqueSlug('loop12')
  expect((await ctx.api.patch('/api/tenant/slug/', { data: { slug } })).ok()).toBeTruthy()
  return { ...ctx, slug }
}

test.describe('낭독 알림(#658)', () => {
  test('사람 상담을 연 채 손님의 요청·새 말·내 답이 polite 줄로 알려지고 초점은 그대로다', async ({ page }) => {
    const { tenant, slug } = await prepareChat('Loop12 Live')
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/hitl')
    await expect(page.getByText('진행 중인 상담이 없습니다.')).toBeVisible()
    const live = page.getByTestId('hitl-live')
    await expect(live).toHaveAttribute('aria-live', 'polite')
    const refresh = page.getByRole('button', { name: '새로고침' })
    await refresh.focus()

    const visitor = await openVisitor(slug)
    await visitor.say('상담원 연결해 주세요')
    await expect(live).toHaveText('새 상담 요청 1건')
    await expect(refresh).toBeFocused()

    const card = page.getByRole('article')
    await expect(card.getByText('상담원 연결해 주세요')).toBeVisible()
    await visitor.say('빨리요')
    await expect(live).toHaveText(/새 말$/)

    await card.getByRole('button', { name: '수락하기' }).press('Enter')
    const input = card.getByRole('textbox', { name: /손님에게 보낼 답/ })
    await expect(input).toBeFocused()
    await page.keyboard.type('바로 도와드릴게요')
    await page.keyboard.press('Enter')
    await expect(live).toHaveText('보냈습니다')
    await expect(input).toBeFocused()
    visitor.close()
  })

  test('비밀 저장과 팀원 역할 바꾸기는 말로 알려진다', async ({ page }) => {
    const { tenant } = await prepare('Loop12 Saved')
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=secrets')
    await page.getByLabel('비밀 이름').fill('CRM_TOKEN')
    await page.getByLabel('비밀 값').fill('sk-live-ABCDEFGH-12345678')
    await page.getByRole('button', { name: '비밀 저장' }).press('Enter')
    await expect(page.getByRole('region', { name: '비밀' }).locator('[aria-live="polite"]')).toHaveText('비밀을 저장했습니다.')

    await page.getByRole('link', { name: '팀원' }).click()
    await page.getByRole('button', { name: /팀원으로 바꾸기/ }).first().press('Enter')
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: /팀원으로 바꿨습니다\.$/ })).toHaveCount(1)
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('버전 시트를 닫은 사이 저장이 거절되면 편집기 머리와 「버전」 탭에 알린다', async ({ page }) => {
      const { tenant, api } = await prepare('Loop12 Closed Sheet', { defaultFlow: true })
      const flow = (await (await api.get('/api/tenant/flows/')).json()).find((f) => f.is_public)
      let release
      const held = new Promise((resolve) => { release = resolve })
      await page.route('**/api/tenant/flows/*/versions/', async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        await held
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"busy"}' })
      })
      await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
      const tab = page.getByRole('navigation', { name: '하단 탭' }).getByRole('button', { name: '버전' })
      await tab.tap()
      const sheet = page.getByRole('dialog', { name: '버전' })
      await sheet.getByRole('button', { name: '버전 저장' }).tap()
      await expect(sheet.getByRole('button', { name: '저장 중…' })).toHaveAttribute('aria-disabled', 'true')
      await page.getByRole('button', { name: '시트 닫기' }).tap()
      await expect(sheet).toHaveCount(0)
      release()
      const head = page.getByTestId('editor-job-result')
      await expect(head.getByRole('alert')).toHaveText('버전을 저장하지 못했습니다.')
      await expect(head.getByRole('alert')).toBeInViewport()
      await expect(tab).toHaveAccessibleDescription('버전을 저장하지 못했습니다.')
      await expect(page.getByRole('alert')).toHaveCount(1)
      await expect(tab).toBeFocused() // 알림이 초점을 옮기지 않는다 — 시트를 연 「버전」 탭 그대로다
      await shot(page, '658-390-editor-head')
    })
  })
})
