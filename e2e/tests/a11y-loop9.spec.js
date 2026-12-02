// 9바퀴 어드민 화면(#572·#573·#578): 화면마다 h1 하나와 탭 제목, 사용량 기간의 눌림 상태(키보드 Space), 팀원 행 단추 이름, 팀원 메뉴.
// 낭독기 대신 접근성 트리(ariaSnapshot·역할 질의)와 document.title·activeElement 로 본다. SHOTS_DIR 이 있으면 데스크톱·390 사진도 남긴다.
const fs = require('fs')
const path = require('path')
const { test, expect } = require('@playwright/test')
const { memberToken, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page, name) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true })
}

const SCREENS = [
  ['documents', '문서'], ['graph', '지식'], ['visitors', '손님'], ['config', '설정'], ['agents', '팀원'], ['usage', '사용량'],
]

test.describe('화면 제목(#572)', () => {
  for (const [route, label] of SCREENS) {
    test(`${label}: h1 이 하나이고 탭 제목이 「${label} · 조직」이다`, async ({ page }) => {
      await openMemberSession(page, ADMIN_URL, memberToken(), `tenant/${route}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(label)
      await expect(page).toHaveTitle(`${label} · E2E 고객사`)
    })
  }

  test('메뉴로 옮기면 탭 제목이 따라 바뀐다', async ({ page }) => {
    await openMemberSession(page, ADMIN_URL, memberToken(), 'tenant/documents')
    await expect(page).toHaveTitle('문서 · E2E 고객사')
    await page.getByRole('link', { name: '사용량' }).click()
    await expect(page).toHaveTitle('사용량 · E2E 고객사')
  })
})

test.describe('낭독 이름(#573)', () => {
  test('사용량 기간: Space 로 바꾸면 눌림 상태가 따라간다', async ({ page }) => {
    await openMemberSession(page, ADMIN_URL, memberToken(), 'tenant/usage')
    const group = page.getByRole('group', { name: '기간' })
    await expect(group.getByRole('button', { name: '30일' })).toHaveAttribute('aria-pressed', 'true')
    await group.getByRole('button', { name: '7일' }).focus()
    await page.keyboard.press('Space')
    await expect(group.getByRole('button', { name: '7일' })).toHaveAttribute('aria-pressed', 'true')
    await expect(group.getByRole('button', { name: '30일' })).toHaveAttribute('aria-pressed', 'false')
    await expect(group).toMatchAriaSnapshot(`
      - group "기간":
        - button "7일" [pressed]
        - button "30일"
        - button "90일"
    `)
    await shot(page, 'usage-desktop')
  })

  test('팀원 행 단추 이름에 누구 것인지가 들어 있다', async ({ page }) => {
    await openMemberSession(page, ADMIN_URL, memberToken(), 'tenant/agents')
    const row = page.getByRole('row', { name: /E2E 관리자/ })
    await expect(row.getByRole('button', { name: /E2E 관리자 .*바꾸기$/ })).toHaveCount(1)
    await expect(row.getByRole('button', { name: 'E2E 관리자 내보내기' })).toHaveCount(1)
  })

  test('사용량 그래프는 낭독 트리에 없다(표가 같은 값을 준다)', async ({ page }) => {
    await openMemberSession(page, ADMIN_URL, memberToken(), 'tenant/usage')
    await expect(page.locator('.recharts-responsive-container').first()).toBeAttached()
    expect(await page.locator('.recharts-responsive-container').evaluateAll((els) => els.every((e) => e.closest('[aria-hidden="true"]') !== null))).toBe(true)
  })
})

test.describe('화면 낱말(#575)', () => {
  test('문서 올리기 단추의 이름은 「문서 올리기」이고 메뉴는 「손님」·「지식」이다', async ({ page }) => {
    await openMemberSession(page, ADMIN_URL, memberToken(), 'tenant/documents')
    await expect(page.getByRole('button', { name: '문서 올리기' })).toBeVisible()
    const nav = page.getByRole('navigation').first()
    await expect(nav.getByRole('link', { name: '손님' })).toBeVisible()
    await expect(nav.getByRole('link', { name: '지식', exact: true })).toBeVisible()
    await expect(nav.getByRole('link', { name: '방문자' })).toHaveCount(0)
  })
})

test.describe('스크린샷(SHOTS_DIR)', () => {
  test.skip(!SHOTS, 'SHOTS_DIR 이 있을 때만')
  for (const [width, label] of [[1366, 'desktop'], [390, 'phone']]) {
    for (const [route] of [['usage'], ['agents'], ['config'], ['documents'], ['visitors'], ['hitl']]) {
      test(`${route} ${label}`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 800 })
        await openMemberSession(page, ADMIN_URL, memberToken(), `tenant/${route}`)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await shot(page, `${route}-${label}`)
      })
    }
  }
})
