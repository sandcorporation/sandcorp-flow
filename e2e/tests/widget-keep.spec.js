const http = require('node:http')
const { test, expect, request } = require('@playwright/test')
const { provisionTenant } = require('./memberToken')

const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const WELCOME = '어서 오세요, 무엇을 도와드릴까요?'

async function setupWidgetTenant() {
  const api = await request.newContext({ baseURL: API_URL })
  const { token } = await provisionTenant(`Widget Keep E2E ${Date.now()}`)
  const headers = { Authorization: `Bearer ${token}` }
  await api.patch('/api/tenant/config/', { headers, data: { model_id: 'qwen2.5:3b', welcome_message: WELCOME } })
  const slug = `widget-keep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  await api.patch('/api/tenant/slug/', { headers, data: { slug } })
  await api.dispose()
  return slug
}

// 실제 연결 끊김: 위젯 앞에 프록시를 두고 열린 연결(SSE)을 끊는다 — 브라우저·EventSource 는 손대지 않는다.
async function openCuttableProxy() {
  const target = new URL(WIDGET_URL)
  const server = http.createServer((req, res) => {
    const upstream = http.request(
      { host: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } },
      (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res) },
    )
    upstream.on('error', () => res.destroy())
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    cut: () => server.closeAllConnections(),
    close: () => { server.closeAllConnections(); server.close() },
  }
}

test.describe('Widget 다시 붙어도 남는 것(#612)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('끊기면 초점이 「다시 연결」에 있어 Enter 로 붙고, 환영 인사는 다시 붙거나 새로고침해도 남는다', async ({ page }) => {
    const slug = await setupWidgetTenant()
    const proxy = await openCuttableProxy()
    try {
      await page.goto(`${proxy.url}/embed/chatbot/${slug}/?visitor_id=e2e-widget-keep`)
      const log = page.getByRole('log')
      const textbox = page.getByRole('textbox', { name: '메시지' })
      await expect(textbox).toBeEditable()
      await textbox.fill('영업 시간이 궁금해요')
      await textbox.press('Enter')
      await expect(page.locator('[data-role="assistant"]')).toHaveCount(2) // 환영 인사 + 답

      proxy.cut()
      const retry = page.getByRole('button', { name: '다시 연결' })
      await expect(retry).toBeFocused()
      await page.keyboard.press('Enter')

      await expect(textbox).toBeEditable()
      await expect(textbox).toBeFocused()
      await expect(log).toContainText(WELCOME)
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/612-reconnected-390.png` })

      await page.reload()
      await expect(textbox).toBeEditable()
      await expect(log.locator('[data-role="assistant"]').first()).toContainText(WELCOME)
    } finally {
      proxy.close()
    }
  })
})
