// FAQ(질문/답) 자료를 올린 조직의 손님이 같은 질문을 하면 질문이 아니라 답(금액)을 받는다(#645).
// 업로드 → 사용 가능 → 배포 → 위젯(390 터치 화면, 키보드로 보내기, 낭독 영역 role="log"). LLM·임베딩만 결정적 가짜다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, uniqueSlug } = require('./memberToken')
const { expectDocumentReady } = require('./documents')

const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const API_URL = process.env.API_URL || 'http://localhost:8000'

const QUESTION = '배송비는 얼마인가요?'
const ANSWER = '배송비는 3200원이며 5만원 이상 주문하면 무료입니다.'
const FAQ = `질문: ${QUESTION}\n답변: ${ANSWER}\n`

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

let slug

test.beforeAll(async () => {
  const { token } = await provisionTenant(`FAQ Answer E2E ${Date.now()}`, 15000, { defaultFlow: true })
  const headers = { Authorization: `Bearer ${token}` }
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: headers })
  slug = uniqueSlug('faq-answer')
  await api.patch('/api/tenant/slug/', { data: { slug } })

  const upload = await api.post('/api/tenant/documents/', {
    multipart: { file: { name: '자주 묻는 질문.txt', mimeType: 'text/plain', buffer: Buffer.from(FAQ) } },
  })
  await expectDocumentReady(api, token, (await upload.json()).id)

  const [flow] = await (await api.get('/api/tenant/flows/')).json()
  const saved = await (await api.post(`/api/tenant/flows/${flow.id}/versions/`, { data: {} })).json()
  const deployed = await api.post(`/api/tenant/flows/${flow.id}/deploy/`, { data: { version: saved.version.number } })
  expect(deployed.status()).toBe(200)
  await api.dispose()
})

test('손님이 FAQ 와 같은 질문을 하면 문서의 금액을 답한다', async ({ page }) => {
  await page.goto(`${WIDGET_URL}/embed/chatbot/${slug}/?visitor_id=${uniqueSlug('faq-visitor')}`)
  const textbox = page.getByRole('textbox', { name: '메시지' })
  await expect(textbox).toBeEditable()
  await textbox.tap()
  await textbox.fill(QUESTION)
  await textbox.press('Enter')

  const log = page.getByRole('log', { name: '대화' })
  const answer = log.locator('[data-role="assistant"]').filter({ hasText: '3200원' })
  await expect(answer).toContainText('5만원 이상 주문하면 무료')
  await expect(answer).not.toContainText('얼마인가요')
})
