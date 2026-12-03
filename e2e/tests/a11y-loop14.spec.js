// 14바퀴 어드민 화면: 읽기 전용(저장된 버전 보기) 시험 대화에서 「새 대화」 뒤의 초점(#680).
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const SHOTS = process.env.SHOTS_DIR
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

const GRAPH = {
  nodes: [
    { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 40 }, config: {} },
    { id: 'ai', kind: 'ai_answer', code: 'N-02', name: '답변', position: { x: 260, y: 40 }, config: { instructions: '짧게 답한다.' } },
  ],
  edges: [{ from: 'start', to: 'ai' }],
}

/** 저장 버전 v1 과 시험 대화 한 건이 있는 흐름의 편집기. 시험 대화는 API 로 만들고 브라우저에 세션을 기억시킨다. */
async function openWithChat(page, name) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  const flow = await (await api.post('/api/tenant/flows/', { data: { name: '시험 흐름', graph: GRAPH } })).json()
  expect((await api.post(`/api/tenant/flows/${flow.id}/versions/`, { data: { note: '첫 버전' } })).ok()).toBeTruthy()
  const res = await api.post(`/api/tenant/flows/${flow.id}/test/`, { data: { message: '안녕하세요' } })
  expect(res.ok()).toBeTruthy()
  const sessionId = /"session_id":\s*"([^"]+)"/.exec(await res.text())?.[1] // SSE 본문 — 스트림이 끝나야 돌아온다
  expect(sessionId).toBeTruthy()
  await api.dispose()
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`flow-test-session:${flow.id}`, sessionId])
  await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
}

/** 초점이 있는 곳이 이름으로 읽히는 「시험 대화」 구역이다(낭독기에 위치가 전해진다 — 실제 음성은 확인하지 않는다). */
async function expectChatFocused(chat) {
  await expect(chat.locator('li')).toHaveCount(0)
  await expect(chat.getByLabel('시험 메시지')).toBeDisabled()
  await expect(chat.getByText(/관리자만 시험 대화/)).toHaveCount(0) // 관리자가 버전을 보는 중이다 — 권한 탓이 아니다
  await expect(chat).toBeFocused()
  await expect(chat).toHaveRole('region')
  await expect(chat).toHaveAccessibleName('시험 대화')
}

test.describe('읽기 전용 시험 대화의 「새 대화」 뒤 초점(#680)', () => {
  test('버전 보기에서 키보드로 비우면 「시험 대화」 구역에, 초안에서는 입력칸에 있다', async ({ page }) => {
    await openWithChat(page, 'Loop14 Chat')
    const aside = page.locator('aside#editor-panel')
    const chat = aside.getByRole('region', { name: '시험 대화' })
    await page.getByRole('button', { name: 'v1 보기' }).press('Enter')
    await expect(page.getByText('v1 보는 중')).toBeVisible()
    await aside.getByRole('tab', { name: '시험 대화' }).press('Enter')
    await expect(chat.locator('li')).toHaveCount(1)
    await chat.getByRole('button', { name: '새 대화' }).press('Enter')
    await expectChatFocused(chat)
    await shot(page, '680-desktop-readonly')

    // 초안: 한 턴을 돌린 뒤 비우면 입력칸으로 돌아온다
    await page.getByRole('button', { name: '초안으로 돌아가기' }).press('Enter')
    const input = chat.getByLabel('시험 메시지')
    await input.fill('다시 안녕하세요')
    await input.press('Enter')
    const reset = chat.getByRole('button', { name: '새 대화' })
    await expect(reset).toBeEnabled()
    await reset.press('Enter')
    await expect(input).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('시트에서 터치로 비워도 「시험 대화」 구역에 있다', async ({ page }) => {
      await openWithChat(page, 'Loop14 Chat Phone')
      const tabs = page.getByRole('navigation', { name: '하단 탭' })
      await tabs.getByRole('button', { name: '버전' }).tap()
      await page.getByRole('button', { name: 'v1 보기' }).tap()
      await expect(page.getByText('v1 보는 중')).toBeVisible()
      await tabs.getByRole('button', { name: '시험 대화' }).tap()
      const chat = page.getByRole('dialog').getByRole('region', { name: '시험 대화' })
      await expect(chat.locator('li')).toHaveCount(1)
      await chat.getByRole('button', { name: '새 대화' }).tap()
      await expectChatFocused(chat)
      await shot(page, '680-390-readonly')
    })
  })
})
