// 10바퀴 어드민 화면(#607): 편집기 캔버스의 단계 글자는 어느 폭에서도 12px 이상으로 읽히고, 390 에서는 아래 탭 바가 확대·축소 단추를
// 가리지 않으며 체험 머리 띠는 한 줄이다. 글자 크기는 화면에 그려진 크기(글꼴 크기 × 캔버스 배율)로 잰다.
const fs = require('fs')
const path = require('path')
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')
const { NIGHTLY } = require('./nightly')
const { settled } = require('./settle')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page, name) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

async function openShowcase(page, width, height) {
  const tenant = await provisionTenant(`Canvas Readable ${width} ${Date.now()}`)
  const graph = JSON.parse(fs.readFileSync(path.join(__dirname, 'flow-showcase.json'), 'utf8'))
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  const made = await (await api.post('/api/tenant/flows/', { data: { name: '읽기', graph } })).json()
  await page.route('**/api/tenant/trial/', (r) => r.fulfill({ json: { state: 'trial', remaining: 200, limit: 200 } }))
  await page.setViewportSize({ width, height })
  await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${made.id}`)
  await expect(page.locator('.react-flow__node')).toHaveCount(graph.nodes.length)
  await settled(page)
}

for (const [label, width, height] of [['1366', 1366, 768], ['390', 390, 844]]) {
  test(`${label}: 단계 카드의 글자는 화면에서 12px 이상이다${label === '390' ? NIGHTLY : ''}`, async ({ page }) => {
    await openShowcase(page, width, height)
    const small = await page.evaluate(() => {
      const scale = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a
      const out = []
      for (const el of document.querySelectorAll('.react-flow__node h5, .react-flow__node p, .react-flow__node [data-exit], .react-flow__node > div:first-of-type span')) {
        if (!el.textContent?.trim()) continue
        const px = parseFloat(getComputedStyle(el).fontSize) * scale
        if (px < 11.95) out.push(`${el.tagName}.${el.textContent.trim().slice(0, 12)} ${px.toFixed(1)}px`)
      }
      return out
    })
    expect(small).toEqual([])
    await shot(page, `canvas-readable-${label}`)
  })
}

test('390: 아래 탭 바가 캔버스 확대·축소 단추를 가리지 않고 머리 띠는 한 줄이다', async ({ page }) => {
  await openShowcase(page, 390, 844)
  const m = await page.evaluate(() => {
    const controls = document.querySelector('.react-flow__controls').getBoundingClientRect()
    const nav = document.querySelector('nav[aria-label="하단 탭"]').getBoundingClientRect()
    const banner = document.querySelector('[data-testid="trial-banner"]').getBoundingClientRect()
    return { controlsBottom: controls.bottom, navTop: nav.top, bannerHeight: banner.height }
  })
  expect(m.controlsBottom).toBeLessThanOrEqual(m.navTop)
  expect(m.bannerHeight).toBeLessThan(48) // 한 줄(글 한 줄 + 위아래 여백)
  await expect(page.getByTestId('trial-banner')).toContainText('체험 · 무료 200/200번')
  await page.getByRole('button', { name: '확대' }).click() // 눌린다 — 탭 바가 가로채지 않는다
  await shot(page, 'canvas-controls-390')
})
