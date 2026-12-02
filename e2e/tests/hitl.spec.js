const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession, uniqueSlug } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const API_URL = process.env.API_URL || 'http://localhost:8000'

const HITL_SYSTEM_PROMPT =
  "You are a helpful customer service AI assistant. " +
  "When a user requests a human agent or uses the Korean word '상담원', " +
  "you MUST set needs_hitl=true. For all other requests respond helpfully with needs_hitl=false."

async function setupHitlTest() {
  const api = await request.newContext({ baseURL: API_URL })

  const tenant = await provisionTenant(`HITL E2E ${Date.now()}`)

  // 에이전트 로그인 후 HITL 유도 시스템 프롬프트 설정
  const agentToken = tenant.token

  await api.patch('/api/tenant/config/', {
    headers: { Authorization: `Bearer ${agentToken}` },
    data: {
      model_id: 'qwen2.5:3b',
      system_prompt: HITL_SYSTEM_PROMPT,
    },
  })

  // 공개 슬러그 설정 — 방문자는 /chatbot/{slug}/로 위젯에 연결한다(ADR-0011, embed_token 폐지)
  const slug = uniqueSlug('hitl-e2e')
  await api.patch('/api/tenant/slug/', {
    headers: { Authorization: `Bearer ${agentToken}` },
    data: { slug },
  })

  await api.dispose()

  return {
    slug,
    tenant,
  }
}

// 위젯으로 HITL을 트리거하고 시스템 메시지가 뜰 때까지 기다린다.
// E2E 스택의 LLM은 결정적 Fake이므로 '상담원' 메시지는 항상 escalation된다(재시도 불필요).
// 방문자별 visitor_id로 세션을 격리한다. 위젯 base가 /embed/라 경로에 /chatbot/{slug}/를 포함시킨다.
async function escalateViaWidget(page, slug) {
  const visitorId = `hitl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  await page.goto(`${WIDGET_URL}/embed/chatbot/${slug}/?visitor_id=${visitorId}`)
  const textarea = page.locator('textarea[placeholder="메시지를 입력하세요..."]')
  await expect(textarea).toBeEnabled({ timeout: 10000 })

  await textarea.fill('상담원 연결해 주세요')
  await page.click('button:has-text("전송")')
  await expect(page.locator('[data-role="system"]')).toBeVisible({ timeout: 20000 })
}

/**
 * 방문자 쪽을 화면 없이 API 로 만든다(앞 단계는 화면이 아니라 API 로 — 3초 한도). 위젯과 같은 길:
 * SSE 연결이 세션을 만들고(connected), 메시지를 POST 하면 대화 일꾼이 답하거나 상담으로 넘긴다.
 * waitEvent(이름)은 그 이름의 이벤트가 이미 왔거나 올 때까지 기다린다(시간 추측 없음).
 */
async function openVisitor(slug) {
  const visitorId = `hitl-api-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const ctl = new AbortController()
  const res = await fetch(`${API_URL}/api/chat/stream?slug=${slug}&visitor_id=${visitorId}`, { signal: ctl.signal })
  expect(res.status).toBe(200)
  const seen = []
  const waiters = []
  const push = (name, data) => {
    seen.push({ name, data })
    for (const w of waiters.splice(0)) w()
  }
  void (async () => {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const name = /^event: (.+)$/m.exec(block)?.[1] ?? 'message'
          const data = /^data: (.*)$/m.exec(block)?.[1]
          push(name, data ? JSON.parse(data) : null)
        }
      }
    } catch { /* 연결을 끊는 정리 */ }
  })()
  const waitEvent = async (name) => {
    for (;;) {
      const hit = seen.find((e) => e.name === name)
      if (hit) return hit.data
      await new Promise((resolve) => waiters.push(resolve))
    }
  }
  const { session_id: sessionId } = await waitEvent('connected')
  return {
    visitorId,
    waitEvent,
    async say(content) {
      const r = await fetch(`${API_URL}/api/chat/message`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, content }),
      })
      expect(r.ok).toBeTruthy()
    },
    close: () => ctl.abort(),
  }
}

/** 어드민 API 의 대기(pending) 상담 수. */
async function pendingEscalations(token) {
  const r = await fetch(`${API_URL}/api/tenant/escalations/`, { headers: { Authorization: `Bearer ${token}` } })
  return (await r.json()).filter((e) => e.status === 'pending').length
}

test.describe('HITL 전체 플로우', () => {

  let ctx

  test.beforeAll(async () => {
    ctx = await setupHitlTest()
  })

  test('방문자가 상담원 요청 시 HITL 시작 메시지가 위젯에 표시된다', async ({ page }) => {
    // escalateViaWidget이 [data-role="system"] 가시성을 보장하므로 별도 단언 불필요
    await escalateViaWidget(page, ctx.slug)
    await expect(page.locator('[data-role="system"]')).toBeVisible()
  })

  test('어드민 에이전트가 에스컬레이션을 확인하고 클레임할 수 있다', async ({ page }) => {
    // 이 테스트는 자체 escalation을 만들어 다른 테스트에 의존하지 않는다 (독립성).
    // 위젯 화면 흐름은 위 시험이 맡고, 여기는 API 방문자로 상담을 만든 뒤 콘솔의 수락만 본다.
    const visitor = await openVisitor(ctx.slug)
    await visitor.say('상담원 연결해 주세요')
    await visitor.waitEvent('hitl_start')
    // 방문자에게 알림이 간 시점에 상담 행이 목록에 보이는지는 별개의 사건이다 — 목록에 대기 상담이 생길 때까지 기다린 뒤 콘솔을 연다.
    await expect.poll(() => pendingEscalations(ctx.tenant.token)).toBeGreaterThan(0)

    await openMemberSession(page, ADMIN_URL, ctx.tenant.token, 'tenant/hitl')

    // 여러 escalation이 있을 수 있으므로 first()로 하나를 claim한다
    const claimBtn = page.getByRole('button', { name: '수락하기' }).first()
    await expect(claimBtn).toBeVisible()
    const claimed = page.waitForResponse((r) => r.url().includes('/claim') && r.request().method() === 'POST')
    await claimBtn.click()
    expect((await claimed).ok()).toBeTruthy()

    await expect(page.getByRole('button', { name: 'AI에게 넘기기' }).first()).toBeVisible()
    visitor.close()
  })

  test('상담원이 escalation 없는 임의 세션을 직접 takeover할 수 있다', async ({ page }) => {
    // 방문자가 일반 메시지로 세션을 연다(escalation 아님) — '상담원' 단어를 쓰지 않는다.
    // say 가 메시지 POST 의 성공을 확인한 뒤에야 콘솔을 연다.
    const visitor = await openVisitor(ctx.slug)
    await visitor.say('안녕하세요, 영업시간이 궁금해요')

    await openMemberSession(page, ADMIN_URL, ctx.tenant.token, 'tenant/hitl')

    // "다른 대화" 목록에서 해당 방문자 행의 "상담 시작"으로 takeover — 행은 「손님 · 시각」으로 보이므로 방문자 id 속성으로 찾는다(#505)
    const row = page.locator(`li[data-visitor-id="${visitor.visitorId}"]`)
    await expect(row).toBeVisible()
    const taken = page.waitForResponse((r) => r.url().includes('/takeover') && r.request().method() === 'POST')
    await row.getByRole('button', { name: /^상담 시작/ }).click()
    expect((await taken).ok()).toBeTruthy()

    // takeover → escalation 카드로 승격 → AI에게 넘기기(resolve) 노출
    await expect(page.getByRole('button', { name: 'AI에게 넘기기' }).first()).toBeVisible()
    visitor.close()
  })
})

test.describe('HITL 대기 배지(#467)', () => {
  test('방문자가 사람을 찾으면 다른 화면에서도 메뉴 배지가 1이 된다', async ({ page }) => {
    // 시험마다 새 조직 — 다른 시험의 대기 상담이 수를 바꾸지 않는다.
    const t = await setupHitlTest()
    await openMemberSession(page, ADMIN_URL, t.tenant.token, 'tenant/config')
    await expect(page.getByRole('link', { name: '설정' })).toBeVisible()
    await expect(page.getByRole('link', { name: /대기 \d+건/ })).toHaveCount(0)

    const visitor = await openVisitor(t.slug)
    await visitor.say('상담원 연결해 주세요')

    await expect(page.getByRole('link', { name: /대기 1건/ })).toBeVisible()
    visitor.close()
  })
})

test.describe('HITL 대화 끝내기(#471)', () => {
  test('상담원이 대화를 끝내면 방문자에게 끝났다는 신호가 간다', async ({ page }) => {
    const t = await setupHitlTest() // 시험마다 새 조직 — 다른 시험의 대기 상담과 섞이지 않는다
    const visitor = await openVisitor(t.slug)
    await visitor.say('상담원 연결해 주세요')
    await visitor.waitEvent('hitl_start')
    await expect.poll(() => pendingEscalations(t.tenant.token)).toBeGreaterThan(0)

    await openMemberSession(page, ADMIN_URL, t.tenant.token, 'tenant/hitl')
    const claimed = page.waitForResponse((r) => r.url().includes('/claim') && r.request().method() === 'POST')
    await page.getByRole('button', { name: '수락하기' }).click()
    expect((await claimed).ok()).toBeTruthy()

    await page.getByRole('button', { name: '대화 끝내기' }).click()
    // 끝내기 확인은 브라우저 창이 아니라 화면 안 대화상자다(#506)
    const closed = page.waitForResponse((r) => r.url().includes('/close') && r.request().method() === 'POST')
    await page.getByRole('alertdialog').getByRole('button', { name: '대화 끝내기' }).click()
    expect((await closed).ok()).toBeTruthy()

    await visitor.waitEvent('hitl_closed')
    visitor.close()
  })
})

test.describe('긴 상담의 최근 질문과 답변칸(#642)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const SHOTS = process.env.SHOTS_DIR
  const FIRST = '상담원 연결해 주세요'
  const LATEST = '환불은 언제 되나요'

  /** 상담으로 넘어간 손님을 API 로 만든다. 넘어간 뒤의 말은 AI 를 거치지 않는다. */
  async function escalated() {
    const t = await setupHitlTest() // 시험마다 새 조직 — 다른 시험의 대기 상담과 섞이지 않는다
    const visitor = await openVisitor(t.slug)
    await visitor.say(FIRST)
    await visitor.waitEvent('hitl_start')
    await expect.poll(() => pendingEscalations(t.tenant.token)).toBeGreaterThan(0)
    return { t, visitor }
  }

  const open = async (page, t) => {
    await openMemberSession(page, ADMIN_URL, t.tenant.token, 'tenant/hitl')
    return { card: page.getByRole('article'), recent: page.getByRole('group', { name: '최근 대화' }), input: page.getByRole('textbox', { name: /손님에게 보낼 답/ }) }
  }

  test('키보드로 수락하면 담당·최근 질문·답변칸이 한 화면에 있고 그대로 답한다', async ({ page }) => {
    const { t, visitor } = await escalated()
    await visitor.say(LATEST)
    const { card, recent, input } = await open(page, t)
    await page.getByRole('button', { name: /수락하기/ }).press('Enter')
    await expect(input).toBeFocused()
    await expect(card.getByTestId('claimed-by')).toBeInViewport()
    await expect(recent.getByText(LATEST)).toBeInViewport()
    await expect(input).toBeInViewport()
    expect(await recent.ariaSnapshot()).toContain(LATEST)
    await page.keyboard.type('바로 도와드릴게요')
    await page.keyboard.press('Enter')
    await expect(recent.getByText('바로 도와드릴게요')).toBeVisible()
    await expect(input).toBeFocused()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/642-390.png`, fullPage: true })
    visitor.close()
  })

  test('이전 대화를 펼쳐 읽어도 초점이 남고, 끝내면 손님에게 신호가 간다', async ({ page }) => {
    const { t, visitor } = await escalated()
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${t.tenant.token}` }
    const [esc] = await (await fetch(`${API_URL}/api/tenant/escalations/`, { headers })).json()
    const post = async (path, body) => {
      const r = await fetch(`${API_URL}/api/tenant/escalations/${esc.id}/${path}`, { method: 'POST', headers, body })
      expect(r.ok).toBeTruthy()
    }
    await post('claim')
    await post('message', JSON.stringify({ content: '무엇을 도와드릴까요' }))
    await visitor.say(LATEST)

    const { card, recent } = await open(page, t)
    await expect(recent.getByText(LATEST)).toBeVisible()
    await expect(recent.getByText(FIRST)).toHaveCount(0)
    const toggle = card.getByRole('button', { name: /이전 대화 \d+개/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toBeFocused()
    const earlier = card.getByRole('group', { name: '이전 대화' })
    await expect(earlier.getByText(FIRST)).toBeVisible()
    await expect(earlier.getByText('무엇을 도와드릴까요')).toBeVisible()
    await card.getByRole('button', { name: /대화 끝내기/ }).press('Enter')
    await page.getByRole('alertdialog').getByRole('button', { name: '대화 끝내기' }).press('Enter')
    await visitor.waitEvent('hitl_closed')
    await expect(card).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBeTruthy()
    visitor.close()
  })
})
