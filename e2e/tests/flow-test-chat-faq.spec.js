// 시험 대화에서 FAQ 문의가 사람 넘김이 아닌 답으로 끝난다(#513) — 실제 스택(Fake LLM 이 「의도 분류」 구조화 출력을 안다).
// 쇼핑몰 예제 흐름: 「배송비는 얼마인가요?」는 정책 찾기(지식 검색)를 거쳐 답하고, 「상담원 연결해 주세요」는 사람 넘김으로 간다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'

async function openShopFlow(page) {
  const tenant = await provisionTenant(`Flow Test Chat FAQ ${Date.now()}`)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  const graph = (await (await api.get('/api/try/templates/shop_support/')).json()).graph
  const made = await (await api.post('/api/tenant/flows/', { data: { name: '쇼핑몰 시험', graph } })).json()
  await api.dispose()
  await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${made.id}`)
  await page.setViewportSize({ width: 1600, height: 900 })
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  const aside = page.locator('aside#editor-panel')
  await aside.getByRole('tab', { name: '시험 대화' }).click()
  return aside
}

// 키보드 길: 입력칸에 글을 넣고 Enter 로 보낸다(보내기 버튼을 누르지 않는다)
async function sayWithKeyboard(aside, text) {
  const box = aside.getByLabel('시험 메시지')
  await box.fill(text)
  await box.press('Enter')
}

test.describe('시험 대화 — FAQ 는 답으로, 상담원 요청은 사람 넘김으로', () => {
  test('「배송비는 얼마인가요?」는 정책 찾기를 거쳐 답으로 끝난다', async ({ page }) => {
    const aside = await openShopFlow(page)
    await sayWithKeyboard(aside, '배송비는 얼마인가요?')
    const chat = aside.getByRole('region', { name: '시험 대화' })
    await expect(chat.locator('li').first().locator('[data-reply]')).toBeVisible({ timeout: 60_000 })
    await expect(chat.getByText('사람 넘김 단계에 닿았습니다')).toHaveCount(0)

    await aside.getByRole('tab', { name: '판단 기록' }).click()
    const log = aside.getByRole('region', { name: '판단 기록' })
    await expect(log.getByText('정책 찾기', { exact: true })).toBeVisible()
    await expect(log.getByText('배송·반품 안내', { exact: true })).toBeVisible()
    await expect(log.getByText('사람 넘김', { exact: true })).toHaveCount(0) // N-코드는 화면에 없다(#501) — 이름으로 본다
  })

  test('「상담원 연결해 주세요」는 사람 넘김으로 끝난다', async ({ page }) => {
    const aside = await openShopFlow(page)
    await sayWithKeyboard(aside, '상담원 연결해 주세요')
    const chat = aside.getByRole('region', { name: '시험 대화' })
    await expect(chat.getByText('사람 넘김 단계에 닿았습니다')).toBeVisible({ timeout: 60_000 })
    await expect(chat.locator('[data-reply]')).toHaveCount(0)
  })
})
