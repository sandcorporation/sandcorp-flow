// 랜딩·약관·처리방침의 작은 링크·단추 터치 목표(#669): 390 터치에서 눌리는 높이 24px 이상.
// 줄이 넘어간 링크는 줄 상자마다 잰다. SHOTS_DIR 이 있으면 사진을 남긴다.
const fs = require('fs')
const path = require('path')
const { test, expect } = require('@playwright/test')

const WIDGET_URL = process.env.WIDGET_URL || 'http://localhost:5173'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page, name) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true })
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const PAGES = [
  ['landing', 'landing.html', ['Sandcorp Flow', '체험', '로그인', '다크 테마', '운영자', '홈', '이용약관', '개인정보처리방침', 'Made by Sandcorp']],
  ['terms', 'terms.html', ['← Sandcorp Flow', '다크 테마', '홈', '이용약관', '개인정보처리방침', 'Made by Sandcorp']],
  ['privacy', 'privacy.html', ['← Sandcorp Flow', '다크 테마', 'Sandcorp 서비스 오류 기록', '홈', '이용약관', '개인정보처리방침', 'Made by Sandcorp']],
]

for (const [name, file, expected] of PAGES) {
  test(`${name}: 390 터치에서 링크·단추 높이가 24px 이상이다`, async ({ page }) => {
    await page.goto(`${WIDGET_URL}/embed/${file}`)
    await expect(page.locator('h1')).toBeVisible()
    await shot(page, `${name}-touch-390`)

    const targets = await page.locator('a, button, summary').evaluateAll(els => els.map(el => ({
      label: (el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' '),
      height: Math.min(...[...el.getClientRects()].map(r => Math.round(r.height))),
    })))
    // 재야 할 것이 화면에 실제로 있는지 먼저 본다 — 목록이 비면 아래 단언은 저절로 통과한다.
    for (const label of expected) expect(targets.map(t => t.label)).toContain(label)
    expect(targets.filter(t => t.height < 24)).toEqual([])
  })
}
