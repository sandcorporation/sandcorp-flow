const fs = require('fs')
const path = require('path')
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, uniqueSlug } = require('./memberToken')

const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page, name) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

const WELCOME = '안녕하세요, 무엇을 도와드릴까요?'
const QUESTION = '상담원 연결해 주세요'
const AGENT_REPLY = '네, 상담원입니다. 말씀해 주세요.'
const WAITING = '잠시만 기다려 주세요. 상담원과 연결 중입니다.'
const JOINED = '상담원이 들어왔어요'
const HANDED_BACK = 'AI 상담으로 전환되었습니다.'

// 환영 인사가 있고 '상담원' 말은 결정적 Fake LLM 이 늘 상담으로 넘긴다(hitl.spec.js 와 같다). 시험마다 새 조직.
async function setupTenant() {
  const api = await request.newContext({ baseURL: API_URL })
  const tenant = await provisionTenant(`Reconnect order ${Date.now()}`)
  const headers = { Authorization: `Bearer ${tenant.token}` }
  const slug = uniqueSlug('reconnect-order')
  await api.patch('/api/tenant/config/', { headers, data: { welcome_message: WELCOME } })
  await api.patch('/api/tenant/slug/', { headers, data: { slug } })
  await api.dispose()
  return { tenant, slug }
}

/** 화면 없는 방문자: SSE 로 세션을 만들고 말을 한 번 건다. waitEvent 는 이벤트가 이미 왔거나 올 때까지 기다린다. */
async function openVisitor(slug, visitorId) {
  const ctl = new AbortController()
  const res = await fetch(`${API_URL}/api/chat/stream?slug=${slug}&visitor_id=${visitorId}`, { signal: ctl.signal })
  expect(res.status).toBe(200)
  const seen = []
  const waiters = []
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
          seen.push({ name, data: data ? JSON.parse(data) : null })
          for (const w of waiters.splice(0)) w()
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

async function adminJson(token, path, init = {}) {
  const r = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  })
  expect(r.ok, `${path} → ${r.status}`).toBeTruthy()
  return r.json()
}

/** 방문자가 사람을 찾고 → 상담원이 수락하고 → 답한다. 방문자 쪽이 그 답을 받을 때까지 기다린다. */
async function converse(t, visitorId) {
  const visitor = await openVisitor(t.slug, visitorId)
  await visitor.say(QUESTION)
  await visitor.waitEvent('hitl_start')
  let esc
  await expect.poll(async () => {
    esc = (await adminJson(t.tenant.token, '/api/tenant/escalations/')).find((e) => e.visitor_id === visitorId)
    return !!esc
  }).toBe(true)
  await adminJson(t.tenant.token, `/api/tenant/escalations/${esc.id}/claim`, { method: 'POST' })
  await adminJson(t.tenant.token, `/api/tenant/escalations/${esc.id}/message`, { method: 'POST', body: JSON.stringify({ content: AGENT_REPLY }) })
  await visitor.waitEvent('hitl_message')
  return { visitor, esc }
}

/** 낭독 log 의 말풍선 글을 위에서 아래로(화자 라벨은 뗀다). */
const logOrder = (page) => page.getByRole('log').locator('[data-role]').evaluateAll(
  (els) => els.map((el) => (el.textContent || '').replace(/^(나|AI|상담원|안내):\s*/, '')),
)

const IN_ORDER = [WELCOME, QUESTION, WAITING, JOINED, AGENT_REPLY]

// 상담을 AI 에게 넘겨 끝낸 뒤 새로고침해도 대기·입장·전환 안내가 제자리에 있다(#670) — 데스크톱과 390 터치.
for (const [name, screen] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['touch-390', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
]) {
  test.describe(`AI 에게 넘긴 뒤 새로고침(${name})`, () => {
    test.use(screen)

    test('낭독 log 에 환영→질문→대기→입장→직원 답→전환 순서로 남는다', async ({ page }) => {
      const t = await setupTenant()
      const visitorId = `handed-back-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const { visitor, esc } = await converse(t, visitorId)
      await adminJson(t.tenant.token, `/api/tenant/escalations/${esc.id}/resolve`, { method: 'POST' })
      await visitor.waitEvent('hitl_end')
      visitor.close()

      await page.goto(`${WIDGET_URL}/embed/chatbot/${t.slug}/?visitor_id=${visitorId}`)
      await expect(page.getByRole('log').getByText(HANDED_BACK)).toBeVisible()
      expect(await logOrder(page)).toEqual([...IN_ORDER, HANDED_BACK])
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('AI 상담')
      await shot(page, `widget-handed-back-${name}`)
    })
  })
}

test.describe('재연결 때 대기·입장 안내의 자리(#643)', () => {
  test('상담 중에 끊고 다시 붙어도(거듭) 환영→질문→대기→입장→직원 답 순서다', async ({ page }) => {
    const t = await setupTenant()
    const visitorId = `reconnect-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const { visitor } = await converse(t, visitorId)
    visitor.close() // 끊김

    const url = `${WIDGET_URL}/embed/chatbot/${t.slug}/?visitor_id=${visitorId}`
    await page.goto(url)
    await expect(page.getByRole('log').getByText(AGENT_REPLY)).toBeVisible()
    expect(await logOrder(page)).toEqual(IN_ORDER)

    await page.reload() // 다시 붙기를 한 번 더
    await expect(page.getByRole('log').getByText(AGENT_REPLY)).toBeVisible()
    expect(await logOrder(page)).toEqual(IN_ORDER)
  })

  test('상담원이 대화를 끝낸 뒤 다시 열면 앞 상담의 안내가 새 대화에 끼지 않는다', async ({ page }) => {
    const t = await setupTenant()
    const visitorId = `reconnect-end-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const { visitor, esc } = await converse(t, visitorId)
    await adminJson(t.tenant.token, `/api/tenant/escalations/${esc.id}/close`, { method: 'POST' })
    await visitor.waitEvent('hitl_closed')
    visitor.close()

    await page.goto(`${WIDGET_URL}/embed/chatbot/${t.slug}/?visitor_id=${visitorId}`)
    await expect(page.getByRole('log').getByText(WELCOME)).toBeVisible()
    expect(await logOrder(page)).toEqual([WELCOME])
  })
})
