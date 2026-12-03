// 11바퀴 어드민 화면: 폰 하단 시트와 진행 중 작업(#632). 배포·세션 같은 앞 단계는 화면이 아니라 시드·API 로 만든다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession, uniqueSlug } = require('./memberToken')
const { openVisitor } = require('./visitor')
const { watchConsoleErrors, settled } = require('./settle')
const { expectDocumentReady } = require('./documents')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

/** 새 조직의 기본 흐름. API 로 초안·버전을 만들 수 있게 api 도 함께 준다. */
async function prepare(name) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`, 15000, { defaultFlow: true })
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  const flows = await (await api.get('/api/tenant/flows/')).json()
  return { tenant, api, flow: flows.find((f) => f.is_public) }
}

test.describe('폰 시트와 진행 중 작업(#632)', () => {
  test.use(PHONE)

  test('버전 저장이 늦는 동안 시트를 닫았다 다시 열어도 요청은 1건이고, 실패하면 다시 저장된다', async ({ page }) => {
    const { tenant, flow } = await prepare('Loop11 Sheet')
    const errors = watchConsoleErrors(page)
    let sent = 0
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/api/tenant/flows/*/versions/', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent += 1
      if (sent > 1) return route.continue()
      await held
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"busy"}' })
    })
    await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
    const tabs = page.getByRole('navigation', { name: '하단 탭' })
    const sheet = page.getByRole('dialog', { name: '버전' })
    const save = sheet.getByRole('button', { name: '버전 저장' })
    await tabs.getByRole('button', { name: '버전' }).tap()
    await save.tap()
    await page.getByRole('button', { name: '시트 닫기' }).tap()
    await expect(sheet).toHaveCount(0)
    // 키보드로 다시 열고 눌러도 같은 작업은 가지 않는다 — 낭독에도 처리 중(aria-disabled)이다
    await tabs.getByRole('button', { name: '버전' }).press('Enter')
    const saving = sheet.getByRole('button', { name: '저장 중…' }) // 처리 중에는 이름이 바뀐다(#658)
    await expect(saving).toHaveAttribute('aria-disabled', 'true')
    await saving.press('Enter')
    release()
    await expect(sheet.getByRole('alert')).toHaveText('버전을 저장하지 못했습니다.')
    expect(sent).toBe(1)
    await save.press('Enter')
    await expect(sheet.getByRole('status').filter({ hasText: /버전을/ })).toBeVisible()
    expect(sent).toBe(2)
    expect(errors.filter((e) => !e.startsWith('HTTP 503'))).toEqual([])
  })
})

const DEMO_GRAPH = {
  nodes: [
    { id: 'start', kind: 'start', code: 'N-01', name: '시작', position: { x: 0, y: 60 }, config: {} },
    { id: 'lookup', kind: 'http_tool', code: 'N-02', name: '주문 조회', position: { x: 260, y: 60 }, config: { method: 'GET', url: 'https://demo-api.flow.sandcorp.co.kr/orders/1' } },
  ],
  edges: [{ from: 'start', to: 'lookup' }],
}

/** 가짜 API 단계가 있는 초안 — 머리 「배포」가 확인 경고를 연다. */
async function prepareDemo(name) {
  const ctx = await prepare(name)
  expect((await ctx.api.put(`/api/tenant/flows/${ctx.flow.id}/draft/`, { data: { graph: DEMO_GRAPH } })).ok()).toBeTruthy()
  return ctx
}

test.describe('도착 초점(#633)', () => {
  test('키보드로 누른 머리 「배포」의 경고에 초점이 오고 낭독 트리에 경고가 있으며 Tab 으로 확인 단추에 닿는다', async ({ page }) => {
    const { tenant, flow } = await prepareDemo('Loop11 Head Deploy')
    await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
    await page.getByRole('button', { name: '배포', exact: true }).press('Enter')
    const warn = page.locator('#deploy-confirm-warn')
    await expect(warn).toBeFocused()
    await expect(page.getByRole('group', { name: '배포 확인' })).toMatchAriaSnapshot(`
      - group "배포 확인":
        - alert
        - paragraph: /전에 확인하세요/
    `)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '‘주문 조회’ 단계 열기' })).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)
    test('「배포」 경고와 「단계 열기」의 단계 제목에 초점이 있다(시트가 덮지 않는다)', async ({ page }) => {
      const { tenant, flow } = await prepareDemo('Loop11 Open Step')
      await openMemberSession(page, ADMIN_URL, tenant.token, `tenant/flows/${flow.id}`)
      await page.getByRole('button', { name: '배포', exact: true }).tap()
      await expect(page.locator('#deploy-confirm-warn')).toBeFocused()
      await page.getByRole('button', { name: '‘주문 조회’ 단계 열기' }).tap()
      const sheet = page.getByRole('dialog', { name: '단계 설정' })
      const head = sheet.getByRole('heading', { name: '주문 조회' })
      await expect(head).toBeFocused()
      await expect(head).toBeInViewport()
      await page.keyboard.press('Tab')
      expect(await sheet.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el)).toBe(true)
    })
  })

  test('대화 상세에 닿으면 초점이 제목에 있고 Tab 이 이어진다', async ({ page }) => {
    const { tenant } = await prepare('Loop11 Session')
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/sessions/00000000-0000-0000-0000-000000000000')
    const head = page.getByRole('heading', { level: 1, name: '대화' })
    await expect(head).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '대화 내역' })).toBeFocused()
  })

  test('늦게 온 승인 거절은 그 사이 옮긴 초점을 두고 알린다', async ({ page }) => {
    const { tenant } = await prepare('Loop11 Approval')
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route('**/api/tenant/config/', async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue()
      await held
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: '승인할 다른 관리자가 없습니다.', code: 'approval_needs_second_admin' }) })
    })
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=deploy')
    await page.getByLabel('배포에 관리자 승인 필요').press('Space')
    await page.getByRole('button', { name: '저장', exact: true }).press('Enter')
    const other = page.getByRole('tab', { name: '일반' })
    await other.press('Enter')
    await other.focus()
    release()
    await expect(page.getByRole('alert')).toHaveText('승인할 다른 관리자가 없습니다.')
    await expect(other).toBeFocused()
  })
})

test.describe('설정 폼의 오류 신호와 부분 저장(#634)', () => {
  /** 공개 주소 저장을 거절당한 뒤 비밀 탭에서 비밀을 저장하고 돌아온다. `act` 가 누르는 길(키보드·터치)이다. */
  async function slugErrorThenSecret(page, act) {
    const tenant = await provisionTenant(`Loop11 Settings ${Date.now()}`)
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=security')
    const slug = page.getByLabel('조직 공개 주소')
    await slug.fill('Bad Slug!')
    await act(page.getByRole('button', { name: '공개 주소 저장' }))
    const panel = page.getByRole('tabpanel')
    await expect(panel.getByRole('alert')).toBeVisible()
    await act(page.getByRole('tab', { name: '비밀·허용 도메인' }))
    await page.getByLabel('비밀 이름').fill('CRM_TOKEN')
    await page.getByLabel('비밀 값').fill('12345678')
    await act(page.getByRole('button', { name: '비밀 저장' }))
    await expect(page.getByRole('region', { name: '비밀' }).getByText('CRM_TOKEN', { exact: true })).toBeVisible()
    await act(page.getByRole('tab', { name: '공개 주소·보안' }))
    await expect(slug).toBeVisible()
    await expect(slug).not.toHaveAttribute('aria-invalid')
    expect(await panel.ariaSnapshot()).not.toContain('alert')
  }

  test('키보드: 비밀을 저장하면 공개 주소의 앞 오류가 낭독 트리에서도 사라진다', async ({ page }) => {
    await slugErrorThenSecret(page, (target) => target.press('Enter'))
  })

  test.describe('폰', () => {
    test.use(PHONE)
    test('터치: 비밀을 저장하면 공개 주소의 앞 오류가 사라진다', async ({ page }) => {
      await slugErrorThenSecret(page, (target) => target.tap())
    })
  })

  test('두 관리자가 서로 다른 필드를 저장하면 함께 남고, 같은 필드는 나중 저장이 남는다', async ({ page, browser }) => {
    const { tenant, api } = await prepare('Loop11 Two Admins')
    const context = await browser.newContext()
    const other = await context.newPage()
    await Promise.all([
      openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config'),
      openMemberSession(other, ADMIN_URL, tenant.secondToken, 'tenant/config'),
    ])
    const brand = (p) => p.getByLabel('브랜드 텍스트')
    const save = async (p) => {
      await p.getByRole('button', { name: '저장', exact: true }).press('Enter')
      await expect(p.getByRole('button', { name: '✓ 저장됨' })).toBeVisible()
    }
    await expect(brand(other)).toBeVisible()
    await brand(page).fill('첫째의 상호')
    await save(page)
    await other.getByLabel('환영 메시지').fill('둘째의 인사')
    await save(other)

    const config = async () => (await api.get('/api/tenant/config/')).json()
    expect(await config()).toMatchObject({ brand_name: '첫째의 상호', welcome_message: '둘째의 인사' })
    await expect(brand(other)).toHaveValue('첫째의 상호')

    await brand(other).fill('둘째의 상호')
    await other.getByLabel('환영 메시지').fill('둘째의 새 인사')
    await other.getByRole('button', { name: /^(저장|✓ 저장됨)$/ }).press('Enter')
    await expect.poll(async () => (await config()).brand_name).toBe('둘째의 상호')
    await context.close()
  })
})

test.describe('붙이기 코드와 설치 도움(#637)', () => {
  /** 보안 탭의 붙이기 카드에서 코드를 읽고, `act` 로 설치 도움을 새 탭에 연다. */
  async function guide(page, context, act) {
    const { tenant, api } = await prepare('Loop11 Embed')
    const slug = `l11-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    expect((await api.patch('/api/tenant/slug/', { data: { slug } })).ok()).toBeTruthy()
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=security')
    const card = page.getByRole('region', { name: '내 사이트에 붙이기' })
    const code = card.getByRole('region', { name: '기본 흐름' })
    await expect(code).toContainText(`/chatbot/${slug}/`)
    expect(await code.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const tree = await card.ariaSnapshot()
    expect(tree).toContain('추가 흐름 없음')
    expect(tree).toContain('비어 있음 — 어디서나 허용')
    const opened = context.waitForEvent('page')
    await act(card.getByRole('link', { name: /설치 도움/ }))
    const help = await opened
    await expect(help.getByRole('heading', { level: 1, name: '붙이기 코드 설치 위치' })).toBeVisible()
    expect(await help.getByRole('main').ariaSnapshot()).toContain('워드프레스')
  }

  test('키보드: 기본 흐름 코드가 전부 보이고 설치 도움이 새 탭에 열린다', async ({ page, context }) => {
    await guide(page, context, (target) => target.press('Enter'))
  })

  test.describe('폰', () => {
    test.use(PHONE)
    test('터치: 390 에서도 코드가 잘리지 않고 설치 도움이 열린다', async ({ page, context }) => {
      await guide(page, context, (target) => target.tap())
    })
  })
})

test.describe('문서 상태와 전체 요약 상태(#640)', () => {
  test.use(PHONE)

  test('올린 문서는 「검색 가능」, 전체 요약은 따로 「갱신 필요」로 읽히고 키보드로 갱신한다', async ({ page }) => {
    const { tenant, api } = await prepare('Loop11 Summary')
    const res = await api.post('/api/tenant/documents/', {
      multipart: { file: { name: 'hours.txt', mimeType: 'text/plain', buffer: Buffer.from('The library opens at nine.') } },
    })
    await expectDocumentReady(api, tenant.token, (await res.json()).id)
    await openMemberSession(page, ADMIN_URL, tenant.token)

    await expect(page.getByRole('row', { name: /hours\.txt/ }).getByText('검색 가능', { exact: true })).toBeVisible()
    await expect(page.getByTestId('graph-freshness')).toMatchAriaSnapshot(`
      - text: 전체 요약 갱신 필요
      - button "요약 갱신이란?"
      - button "요약 갱신"
    `)
    const rebuild = page.getByRole('button', { name: '요약 갱신', exact: true })
    await rebuild.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status').filter({ hasText: '전체 요약' })).toBeAttached()
    await expect(rebuild).toHaveCount(0)
    await api.dispose()
  })
})

test.describe('체험 첫 진입(#641)', () => {
  test.use(PHONE)

  const enter = async (page) => {
    await page.goto(`${ADMIN_URL}/admin-ui/try?template=home`)
    const chat = page.getByRole('dialog', { name: '시험 대화' })
    await expect(chat).toBeFocused()
    return chat
  }
  /** 캔버스 밖으로 나간 단계 카드. */
  const outside = (page) => page.evaluate(() => {
    const c = document.querySelector('[data-testid="flow-canvas"]').getBoundingClientRect()
    return [...document.querySelectorAll('.react-flow__node')].filter((n) => {
      const r = n.getBoundingClientRect()
      return r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1
    }).map((n) => n.dataset.id)
  })
  const zoomOf = (page) => page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a)

  test('시험 대화가 먼저 열리고, 닫으면 흐름 전체가 보이며 그 뒤의 확대는 시트를 오가도 남는다', async ({ page }) => {
    const chat = await enter(page)
    await expect(chat.getByRole('textbox', { name: '시험 메시지' })).toBeVisible()
    await page.keyboard.press('Escape')
    const tab = page.getByRole('navigation', { name: '하단 탭' }).getByRole('button', { name: '시험 대화' })
    await expect(tab).toBeFocused()
    await expect.poll(() => outside(page)).toEqual([])
    const fitted = await zoomOf(page)
    await page.getByRole('button', { name: '확대' }).tap()
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(fitted)
    await settled(page)
    const zoomed = await zoomOf(page)
    await tab.tap()
    await page.getByRole('button', { name: '시트 닫기' }).tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await zoomOf(page)).toBeCloseTo(zoomed, 3)
  })

  test('키보드: 첫 질문 → 단계 편집 → 「흐름 가져오기」로 문서·연결 제외 화면에 닿는다', async ({ page }) => {
    await page.route(/\/api\/auth\/authorize\/member\?then=try_claim$/, (route) =>
      route.fulfill({ status: 302, headers: { location: `${ADMIN_URL}/admin-ui/try/claim` } }))
    await page.route('**/api/auth/member/tenants', (route) => route.fulfill({ json: { name: '손', email: '', tenants: [] } }))
    const chat = await enter(page)
    await chat.getByRole('textbox', { name: '시험 메시지' }).focus()
    await page.keyboard.type('안녕하세요')
    await page.keyboard.press('Enter')
    await expect(chat.locator('[data-reply], [data-handoff-bubble]').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('group', { name: '흐름 캔버스' }).focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    const config = page.getByRole('dialog', { name: '단계 설정' })
    await config.getByLabel('이름', { exact: true }).fill('첫 단계')
    await page.keyboard.press('Tab')
    await expect(page.getByText('초안 저장됨')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: '흐름 가져오기' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: '흐름 가져오기' })).toBeVisible()
    await expect(page.getByText('문서·연결 제외')).toBeVisible()
  })
})

test.describe('승인할 관리자가 없는 대기 요청(#635)', () => {
  const REASON = '요청자 말고 승인할 관리자가 없습니다.'
  /** 승인 필요를 켜고 요청한 뒤 다른 관리자를 팀원으로 내린 조직. */
  async function stuck(name) {
    const ctx = await prepareDemo(name)
    const ok = async (res) => { expect((await res).ok()).toBeTruthy(); return (await res).json() }
    await ok(ctx.api.patch('/api/tenant/config/', { data: { deploy_requires_approval: true } }))
    const saved = await ok(ctx.api.post(`/api/tenant/flows/${ctx.flow.id}/versions/`, { data: { note: '승인 받을 버전' } }))
    const { request: pending } = await ok(ctx.api.post(`/api/tenant/flows/${ctx.flow.id}/deploy/`, { data: { version: saved.version.number } }))
    const members = await ok(ctx.api.get('/api/tenant/members/'))
    const second = members.find((m) => m.name.includes('둘째'))
    await ok(ctx.api.patch(`/api/tenant/members/${second.id}/role`, { data: { role: 'member' } }))
    return { ...ctx, pending, version: saved.version.number }
  }

  /** 이유를 듣고 → 설정에서 끄고 → 다시 배포한다. `act` 가 누르는 길(키보드·터치)이다. */
  async function recover(page, act, ctx) {
    await openMemberSession(page, ADMIN_URL, ctx.tenant.token, 'tenant/flows')
    const approve = page.getByRole('button', { name: '승인', exact: true })
    await expect(approve).toHaveAccessibleDescription(REASON)
    await expect(approve).toHaveAttribute('aria-disabled', 'true')
    await act(page.getByRole('link', { name: '「승인 필요」 설정 열기' }))
    const box = page.getByLabel('배포에 관리자 승인 필요')
    await expect(box).toHaveAccessibleDescription(new RegExp(REASON))
    await act(box, 'Space')
    await act(page.getByRole('button', { name: '저장', exact: true }))
    await expect(page.getByText(REASON)).toHaveCount(0)
    await page.goto(`${ADMIN_URL}/admin-ui/tenant/flows/${ctx.flow.id}`)
    await act(page.getByRole('button', { name: '배포', exact: true }))
    await act(page.getByRole('button', { name: '가짜 API 그대로 배포' }))
    await expect.poll(async () => (await (await ctx.api.get(`/api/tenant/flows/${ctx.flow.id}/`)).json()))
      .toMatchObject({ flow: { deployed_version: ctx.version }, pending_request: null })
  }

  test('키보드: 이유를 듣고 설정을 끈 뒤 다시 배포한다 — 본인 승인은 계속 거절된다', async ({ page }) => {
    const ctx = await stuck('Loop11 Shortage Keys')
    expect((await ctx.api.post(`/api/tenant/deploy-requests/${ctx.pending.id}/approve/`, { data: {} })).status()).toBe(403)
    await recover(page, (target, key = 'Enter') => target.press(key), ctx)
  })

  test.describe('폰', () => {
    test.use(PHONE)
    test('터치: 이유를 알고 설정을 끈 뒤 다시 배포한다', async ({ page }) => {
      await recover(page, (target) => target.tap(), await stuck('Loop11 Shortage Touch'))
    })
  })
})

test.describe('익명 손님 식별과 좁은 상세(#638)', () => {
  test.use(PHONE)

  /** 첫 말이 다른 익명 손님 둘. */
  async function twoVisitors(name) {
    const { tenant, api } = await prepare(name)
    expect((await api.patch('/api/tenant/slug/', { data: { slug: uniqueSlug('visitors') } })).ok()).toBeTruthy()
    const { slug } = await (await api.get('/api/tenant/config/')).json()
    const tail = () => Math.random().toString(36).slice(2, 10)
    for (const [id, text] of [[`anon-${tail()}1111`, '환불 문의'], [`anon-${tail()}2222`, '예약 변경']]) {
      const visitor = await openVisitor(slug, id)
      await visitor.say(text)
      visitor.close()
    }
    await expect.poll(async () => (await (await api.get('/api/tenant/visitors/')).json()).filter((v) => v.first_message).length).toBe(2)
    return tenant
  }

  /** 둘을 첫 말로 가리고 → 상세(전체 폭) → 목록의 그 줄로 돌아온다. */
  async function walk(page, act, tenant) {
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/visitors')
    const refund = page.getByRole('button', { name: /손님 · \d\d:\d\d.*첫 방문.*첫 말 「환불 문의」/ })
    const booking = page.getByRole('button', { name: /손님 · \d\d:\d\d.*첫 방문.*첫 말 「예약 변경」/ })
    await expect(refund).toBeVisible()
    await act(booking)
    const head = page.getByRole('heading', { level: 2, name: /^손님 · \d\d:\d\d( · 2222)?$/ }) // 같은 분에 온 손님이면 꼬리표
    await expect(head).toBeFocused()
    await expect(head.locator('..').getByText('첫 말 「예약 변경」')).toBeVisible()
    await expect(refund).toBeHidden()
    expect((await head.boundingBox()).width).toBeGreaterThan(300)
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/638-detail-390.png`, fullPage: true })
    await act(page.getByRole('button', { name: '손님 목록' }))
    await expect(booking).toBeFocused()
  }

  test('키보드: 두 손님을 첫 말로 가리고 상세에서 돌아오면 그 줄에 초점이 있다', async ({ page }) => {
    await walk(page, (target) => target.press('Enter'), await twoVisitors('Loop11 Visitors Keys'))
  })

  test('터치: 상세가 전체 폭이고 목록으로 돌아온다', async ({ page }) => {
    await walk(page, (target) => target.tap(), await twoVisitors('Loop11 Visitors Touch'))
  })
})
