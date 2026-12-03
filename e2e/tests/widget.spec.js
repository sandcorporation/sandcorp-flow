const http = require('node:http')
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const API_URL = process.env.API_URL || 'http://localhost:8000'

// 테넌트 생성 + 모델/슬러그 설정 후 공개 슬러그를 반환한다(ADR-0011, embed_token 폐지).
async function setupWidgetTenant(config = {}) {
  const apiContext = await request.newContext({ baseURL: API_URL })

  const tenant = await provisionTenant(`Widget E2E Tenant ${Date.now()}`)

  const agentToken = tenant.token

  await apiContext.patch('/api/tenant/config/', {
    headers: { Authorization: `Bearer ${agentToken}` },
    data: { model_id: 'qwen2.5:3b', ...config },
  })

  const slug = `widget-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  await apiContext.patch('/api/tenant/slug/', {
    headers: { Authorization: `Bearer ${agentToken}` },
    data: { slug },
  })

  await apiContext.dispose()
  return { slug, token: agentToken }
}

// 위젯 base가 /embed/라 경로에 /chatbot/{slug}/를 포함시켜 slug·assets를 둘 다 만족시킨다.
function widgetUrl(slug, visitorId) {
  return `${WIDGET_URL}/embed/chatbot/${slug}/?visitor_id=${visitorId}`
}

// 시험 안의 작은 HTTP 서버. cut 은 열린 TCP 연결을 모두 끊는다.
async function listen(handler) {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    cut: () => server.closeAllConnections(),
    close: () => { server.closeAllConnections(); server.close() },
  }
}

// 실제 연결 끊김: 위젯 앞에 프록시를 두고 열린 연결(SSE)을 끊는다 — 브라우저·EventSource 는 손대지 않는다.
function openCuttableProxy() {
  const target = new URL(WIDGET_URL)
  return listen((req, res) => {
    const upstream = http.request(
      { host: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } },
      (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res) },
    )
    upstream.on('error', () => res.destroy())
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
}

test.describe('Widget 다시 연결·초점(#579)', () => {
  test('사람 상담 중 끊긴 사이 AI 에게 넘기면, 다시 연결 뒤 AI 답이 보인다', async ({ page }) => {
    const { slug, token } = await setupWidgetTenant()
    const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${token}` } })
    const proxy = await openCuttableProxy()
    try {
      await page.goto(`${proxy.url}/embed/chatbot/${slug}/?visitor_id=e2e-widget-handback`)
      const textbox = page.getByRole('textbox', { name: '메시지' })
      await expect(textbox).toBeEnabled()
      await textbox.fill('상담원 연결해 주세요')
      await textbox.press('Enter')
      await expect(page.getByRole('heading', { level: 1 }).locator('..')).toContainText('상담원 연결 중')

      const pending = async () => (await (await api.get('/api/tenant/escalations/')).json()).find((e) => e.status === 'pending')
      await expect.poll(pending).toBeTruthy()
      const { id } = await pending()
      expect((await api.post(`/api/tenant/escalations/${id}/claim`)).ok()).toBeTruthy()

      proxy.cut()
      await expect(page.getByRole('alert')).toContainText('연결이 끊겼습니다.')
      expect((await api.post(`/api/tenant/escalations/${id}/resolve`)).ok()).toBeTruthy()

      await page.getByRole('button', { name: '다시 연결' }).click()
      await expect(textbox).toBeEnabled()
      await expect(page.getByRole('heading', { level: 1 }).locator('..')).toContainText('AI 상담')
      await textbox.fill('안녕하세요')
      await textbox.press('Enter')
      await expect(page.getByRole('log').locator('[data-role="assistant"]')).toContainText('궁금한 점을 조금 더 알려 주세요')
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/579-reconnect-desktop.png` })
    } finally {
      proxy.close()
      await api.dispose()
    }
  })

  test('붙인 페이지의 입력칸에 초점이 있으면 위젯이 처음 열려도 초점·스크롤을 뺏지 않는다', async ({ browser }) => {
    const { slug } = await setupWidgetTenant()
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    // 손님 사이트 자리: 위젯과 다른 origin 의 실제 페이지(시험 컨테이너의 loopback 서버 — page.route 의 가짜 응답은 Chromium 의
    // Local Network Access 검사가 시험망 iframe 을 막는다). 바깥 입력칸에 초점을 둔 뒤에 위젯 iframe 을 화면 아래에 붙인다.
    const host = await listen((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><meta name="viewport" content="width=device-width"><input id="outer" aria-label="바깥 입력"><div style="height:1500px"></div>')
    })
    try {
      await page.goto(host.url)
      await page.getByLabel('바깥 입력').tap()
      await page.evaluate((src) => {
        const frame = document.createElement('iframe')
        frame.src = src
        frame.title = '상담'
        frame.style.cssText = 'width:100%;height:600px;border:0'
        document.body.appendChild(frame)
      }, widgetUrl(slug, 'e2e-widget-embed-focus'))
      const widget = page.frameLocator('iframe')
      await expect(widget.getByRole('textbox', { name: '메시지' })).toBeEditable()

      await expect(page.getByLabel('바깥 입력')).toBeFocused()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/579-embed-focus-390.png` })
    } finally {
      host.close()
      await context.close()
    }
  })
})

test.describe('Widget 채팅 플로우', () => {
  let slug

  test.beforeAll(async () => {
    ;({ slug } = await setupWidgetTenant())
  })

  test('위젯이 로드되고 연결 대기 상태로 시작한다', async ({ page }) => {
    await page.goto(widgetUrl(slug, 'e2e-widget-load'))
    const textarea = page.locator('textarea[placeholder="메시지를 입력하세요..."]')
    await expect(textarea).toBeVisible({ timeout: 10000 })
  })

  test('SSE 연결 후 메시지 입력이 활성화된다', async ({ page }) => {
    await page.goto(widgetUrl(slug, 'e2e-widget-sse'))
    const textarea = page.locator('textarea[placeholder="메시지를 입력하세요..."]')
    await expect(textarea).toBeEnabled({ timeout: 10000 })
  })

  test('메시지 전송 후 AI 응답이 표시된다', async ({ page }) => {
    await page.goto(widgetUrl(slug, 'e2e-widget-msg'))
    const textarea = page.locator('textarea[placeholder="메시지를 입력하세요..."]')
    await expect(textarea).toBeEnabled({ timeout: 10000 })

    await textarea.fill('안녕하세요')
    await page.click('button:has-text("전송")')

    await expect(page.locator('[data-role="user"]')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('[data-role="assistant"]')).toBeVisible({ timeout: 30000 })
  })

  // 서버의 `event: error` 는 실제 브라우저에서 onerror 도 부른다 — 연결 끊김으로 다루면 입력이 막힌다(#384).
  test('턴이 실패하면 문구를 알리고 입력이 다시 열린다', async ({ page }) => {
    await page.goto(widgetUrl(slug, 'e2e-widget-fail'))
    const textarea = page.getByRole('textbox', { name: '메시지' })
    await expect(textarea).toBeEnabled({ timeout: 10000 })
    await expect(page).toHaveTitle('AI 상담')

    await textarea.fill('안녕하세요 [[fail]]')
    await textarea.press('Enter')

    await expect(page.getByRole('alert')).toHaveText('응답 생성 중 오류가 발생했습니다. 다시 시도해 주세요.')
    await expect(page.getByText('AI가 응답 중')).toHaveCount(0)
    await expect(textarea).toBeEnabled()
  })

  // 접히지 않으면 말풍선 밖이 잘려 방문자가 주소·번호 끝을 못 읽는다(#400). 환영 문구가 AI 답과 같은 Markdown 길을 탄다.
  test('390폭에서 긴 낱말은 말풍선 안에서 줄이 바뀐다', async ({ page }) => {
    const long = (ch) => ch.repeat(120)
    const { slug: ownSlug } = await setupWidgetTenant({
      welcome_message: `주문번호 ${long('7')}\n\n\`${long('c')}\`\n\nhttps://example.com/${long('a')}`,
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(widgetUrl(ownSlug, 'e2e-widget-long'))
    const textarea = page.getByRole('textbox', { name: '메시지' })
    await expect(textarea).toBeEnabled()

    await textarea.fill(long('u'))
    await textarea.press('Enter')

    for (const role of ['assistant', 'user']) {
      const bubble = page.locator(`[data-role="${role}"]`).first()
      await expect(bubble).toBeVisible()
      // 말풍선 자신과 그 안의 문단·링크·인라인 코드가 말풍선 오른쪽 끝을 넘지 않는다.
      const overflow = await bubble.evaluate((el) => {
        const right = el.getBoundingClientRect().right
        const outside = [...el.querySelectorAll('p, a, code')].filter((n) => n.getBoundingClientRect().right > right + 1)
        return { scroll: el.scrollWidth - el.clientWidth, outside: outside.map((n) => n.tagName) }
      })
      expect(overflow, role).toEqual({ scroll: 0, outside: [] })
    }
    const logOverflow = await page.getByRole('log').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(logOverflow).toBe(0)
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/widget-long-word-390.png` })
  })
})
