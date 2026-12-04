// 「흐름 가져오기」(#42): /try 고쳐 보기 → 가입 → (로그인 대역) → /try/claim → 옮긴 흐름이 테넌트 편집기에 초안으로.
// sandcorp-auth 왕복(authorize → 동의 → callback)은 외부 경계라 대역이다: 콜백이 하는 일(member_ticket 쿠키 + /try/claim 착지)을
// 시드 표(takeOnboardingTicket)와 authorize 주소 가로채기로 대신한다. 콜백 자체(then=try_claim → 표·착지)는 백엔드 시험 몫.
// 옮기기(/api/try/claim/)·온보딩·편집기는 실제 스택이다. SHOTS_DIR 이 있으면 증거 사진을 남긴다.
const fs = require('fs')
const path = require('path')
const { test, expect } = require('@playwright/test')
const { takeOnboardingTicket, provisionTenant } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page, name, clip) => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...(clip ? { clip } : {}) })
}
const noOverflow = async (page) => {
  const wide = await page.evaluate(() => {
    const doc = document.documentElement
    const out = doc.scrollWidth > doc.clientWidth ? [`document ${doc.scrollWidth}>${doc.clientWidth}`] : []
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el)
      if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName}.${el.className} ${el.scrollWidth}>${el.clientWidth}`)
    }
    return out
  })
  expect(wide).toEqual([])
}

/** 「흐름 가져오기」: 세션이 없으면 중간 페이지(/try/signup)로, 있으면 곧바로 로그인으로 가는 링크(#198). */
const signupControl = (page) => page.getByRole('link', { name: '흐름 가져오기' })

/** 「흐름 가져오기」 → (sandcorp-auth·콜백 대역) → /try/claim. */
async function signUpVia(page, onLoginRoute) {
  await page.route(/\/api\/auth\/authorize\/member\?then=try_claim$/, (route) =>
    route.fulfill({ status: 302, headers: { location: `${ADMIN_URL}/admin-ui/try/claim` } }))
  if (onLoginRoute) await onLoginRoute()
  await signupControl(page).click()
  await expect(page).toHaveURL(/\/admin-ui\/try\/claim$/)
}

async function startTry(page, width) {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
  await page.goto(`${ADMIN_URL}/admin-ui/try?template=shop_support`) // 방문 즉시 편집기(#195) — 아직 세션 없음
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
}

/** 고친 사본 세션을 화면이 아니라 API 로 만든다(#708). 쿠키(sf_try)는 context 가 받아 다음 방문에 싣는다. */
async function seedTrySession(context, template, rename) {
  const { graph } = await (await context.request.get(`${ADMIN_URL}/api/try/templates/${template}/`)).json()
  if (rename) graph.nodes[1].name = rename
  const res = await context.request.post(`${ADMIN_URL}/api/try/sessions/`, { data: { template, graph }, headers: { Origin: ADMIN_URL } })
  expect(res.ok(), `${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()).flow_id
}

for (const [label, width, scheme] of [['1600-light', 1600, 'light'], ['390-dark', 390, 'dark']]) {
  test(`가입 전: 편집 없이는 세션이 없고 가입 링크는 /try/signup 으로 간다(${label})`, async ({ page }) => {
    await page.addInitScript((th) => localStorage.setItem('admin_theme', th), scheme)
    await startTry(page, width)
    const link = signupControl(page)
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', '/admin-ui/try/signup?template=shop')
    await expect(link).toHaveAttribute('rel', 'nofollow')
    expect(await page.evaluate(async () => (await (await fetch('/api/try/session/')).json()))).toBeNull() // 가입을 누르기 전엔 세션이 없다
    if (width < 600) await noOverflow(page)
    await shot(page, `signup-head-${label}`, { x: 0, y: 0, width, height: 120 })
  })

  test(`새 가입자: 편집 없이 가입(세션 없음 → /try/signup 이 세션을 만든다) → 새 조직 → 옮긴 흐름이 초안으로(${label})`, async ({ page, context }) => {
    await page.addInitScript((th) => localStorage.setItem('admin_theme', th), scheme)
    await startTry(page, width)
    await expect(signupControl(page)).toBeVisible()

    const ticket = await takeOnboardingTicket()
    await signUpVia(page, () => context.addCookies([
      { name: 'member_ticket', value: ticket, domain: new URL(ADMIN_URL).hostname, path: '/api/auth/member' },
    ]))
    const orgName = `E2E 옮기기 ${Date.now().toString(36)}`
    await expect(page.getByLabel('조직 이름')).toBeFocused() // 시작 화면은 조직 이름 칸에서 시작한다(#571)
    await page.getByLabel('조직 이름').fill(orgName)
    await expect(page.getByRole('radio')).toHaveCount(0) // Admin 테넌트가 없는 새 가입자는 고르지 않는다
    if (width < 600) await noOverflow(page)
    await shot(page, `claim-new-${label}`)
    await page.getByRole('button', { name: '만들고 흐름 옮기기' }).click()

    await expect(page).toHaveURL(/\/admin-ui\/tenant\/flows\/[0-9a-f-]+\?claimed=1$/)
    await expect(page.getByRole('heading', { name: '쇼핑몰 배송·반품 상담' })).toBeVisible()
    const note = page.getByTestId('claimed-notice')
    await expect(note).toBeFocused() // 옮기기가 끝나도 초점이 body 로 빠지지 않는다(#571)
    await expect(note).toContainText('체험에서 옮긴 흐름')
    await expect(note).toContainText('체험 예제 문서는 옮기지 않았습니다')
    await expect(note).toContainText('가짜 API')
    await expect(page.getByText(/v\d+ 배포 중/)).toHaveCount(0) // 초안만 — 배포하지 않았다
    if (width < 600) await noOverflow(page)
    await shot(page, `claimed-editor-${label}`)

    if (width < 600) return // 목록·세션 정리 확인은 폭과 무관하다 — 1600 시험이 맡는다(#276: 시험당 2초)
    // 테넌트 흐름 목록: 기본 흐름(위젯) 옆에 옮긴 흐름 — 화면을 다시 열지 않고 목록 API로 본다(#257: 3초 한도. 목록 화면은 flow-editor 시험 몫)
    const flows = await page.evaluate(async () => (await (await fetch('/api/tenant/flows/', { headers: { Authorization: `Bearer ${sessionStorage.getItem('agent_access')}` } })).json()))
    expect(flows.map((f) => f.name)).toContain('쇼핑몰 배송·반품 상담')
    expect(flows.length).toBeGreaterThanOrEqual(2)
    // 체험 세션은 지워졌다
    const gone = await page.evaluate(async () => (await fetch('/api/try/session/', { credentials: 'include' })).status)
    expect(gone).toBe(200)
    expect(await page.evaluate(async () => (await (await fetch('/api/try/session/', { credentials: 'include' })).json()))).toBeNull()
  })
}

test('고친 뒤 가입: 첫 쓰기로 세션이 생긴 뒤에는 중간 페이지 없이 곧바로 로그인으로, 고친 이름이 옮겨진다', async ({ page, context }) => {
  await seedTrySession(context, 'shop_support', 'E2E 고친 단계') // 고치는 일은 try-flow 시험 몫 — 여기선 고친 사본에서 시작한다
  await startTry(page, 1600)
  await expect(page.getByText('E2E 고친 단계').first()).toBeVisible()
  await expect(signupControl(page)).toHaveAttribute('href', /\/api\/auth\/authorize\/member\?then=try_claim$/)
  const ticket = await takeOnboardingTicket()
  await signUpVia(page, () => context.addCookies([
    { name: 'member_ticket', value: ticket, domain: new URL(ADMIN_URL).hostname, path: '/api/auth/member' },
  ]))
  await page.getByLabel('조직 이름').fill(`E2E 고친뒤 ${Date.now().toString(36)}`)
  await page.getByRole('button', { name: '만들고 흐름 옮기기' }).click()
  await expect(page).toHaveURL(/\/admin-ui\/tenant\/flows\/[0-9a-f-]+\?claimed=1$/)
  await expect(page.getByText('E2E 고친 단계').first()).toBeVisible()
})

test('기존 Admin 조직에 추가: 「기존 조직에 추가」를 골라 그 조직 편집기로', async ({ page }) => {
  const { name, token } = await provisionTenant(`E2E 기존 ${Date.now().toString(36)}`)
  await startTry(page, 1600)
  // 콜백 표의 테넌트 목록·선택은 대역(이 사용자는 시드 조직의 Admin) — 선택이 그 조직의 실제 세션 토큰을 준다.
  await signUpVia(page, async () => {
    await page.route('**/api/auth/member/tenants', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ name: 'E2E 고객', email: null, tenants: [{ tenant_id: 't-admin', tenant_name: name, role: 'admin' }, { tenant_id: 't-member', tenant_name: '남의 가게', role: 'member' }] }),
    }))
    await page.route('**/api/auth/member/select', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token }),
    }))
  })
  await page.getByRole('radio', { name: '기존 조직에 추가' }).check()
  await expect(page.getByRole('radio', { name: '남의 가게' })).toHaveCount(0) // Member 테넌트는 고를 수 없다
  await shot(page, 'claim-existing-1600-light')
  await page.getByRole('button', { name: '이 조직으로 옮기기' }).click()

  await expect(page).toHaveURL(/\/admin-ui\/tenant\/flows\/[0-9a-f-]+\?claimed=1$/)
  await expect(page.getByRole('heading', { name: '쇼핑몰 배송·반품 상담' })).toBeVisible()
  await expect(page.getByTestId('claimed-notice')).toBeVisible()
})

test('체험에서 시험 대화를 한 뒤 옮기면 머리 「배포」 확인에 「시험 기록 없음」 경고가 없다(#601)', async ({ page, context }) => {
  const flowId = await seedTrySession(context, 'shop_support') // 시험 대화 한 턴은 화면 대신 API 로 치른다(#708)
  const turn = await context.request.post(`${ADMIN_URL}/api/try/flows/${flowId}/test/`, { data: { message: '안녕하세요' }, headers: { Origin: ADMIN_URL } })
  expect(turn.ok()).toBeTruthy()
  expect(await turn.text()).toContain('event: done')
  await startTry(page, 1600)
  const ticket = await takeOnboardingTicket()
  await signUpVia(page, () => context.addCookies([
    { name: 'member_ticket', value: ticket, domain: new URL(ADMIN_URL).hostname, path: '/api/auth/member' },
  ]))
  await page.getByLabel('조직 이름').fill(`E2E 시험수 ${Date.now().toString(36)}`)
  await page.getByRole('button', { name: '만들고 흐름 옮기기' }).click()
  await expect(page).toHaveURL(/\/admin-ui\/tenant\/flows\/[0-9a-f-]+\?claimed=1$/)
  await expect(page.getByRole('heading', { name: '쇼핑몰 배송·반품 상담' })).toBeVisible()

  const head = page.getByRole('button', { name: '배포', exact: true })
  await head.focus()
  await page.keyboard.press('Enter')
  const confirm = page.getByRole('group', { name: '배포 확인' })
  await expect(confirm).toBeVisible() // 가짜 API 경고는 남는다
  await expect(confirm).toContainText('가짜 API')
  await expect(confirm).not.toContainText('시험 대화를 한 기록이 없습니다')
})
