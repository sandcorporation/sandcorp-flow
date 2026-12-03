// 13바퀴 어드민 화면: 눌린 단추가 사라지거나 비활성이 되는 동작 뒤의 초점(#677·#678). 키보드(Enter)로만 누른다.
const { test, expect, request } = require('@playwright/test')
const { provisionTenant, openMemberSession } = require('./memberToken')

const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174'
const API_URL = process.env.API_URL || 'http://localhost:8000'
const SHOTS = process.env.SHOTS_DIR
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

async function openRoute(page, name, route) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`)
  await openMemberSession(page, ADMIN_URL, tenant.token, route)
}

test.describe('팀원 역할 바꾸기 뒤 초점(#677)', () => {
  test('바꾼 뒤 초점은 바뀐 역할을 읽는 그 행의 단추에 있다', async ({ page }) => {
    await openRoute(page, 'Loop13 Role', 'tenant/agents')
    const row = page.getByRole('row').filter({ hasText: '둘째' })
    await row.getByRole('button', { name: /팀원으로 바꾸기$/ }).press('Enter')
    const promote = row.getByRole('button', { name: /관리자로 바꾸기$/ })
    await expect(promote).toBeFocused()
    await shot(page, '677-desktop-role')
    await page.keyboard.press('Enter')
    await expect(row.getByRole('button', { name: /팀원으로 바꾸기$/ })).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('터치로 바꿔도 초점은 바뀐 단추에 있다', async ({ page }) => {
      await openRoute(page, 'Loop13 Role Phone', 'tenant/agents')
      const row = page.getByRole('row').filter({ hasText: '둘째' })
      await row.getByRole('button', { name: /팀원으로 바꾸기$/ }).tap()
      const promote = row.getByRole('button', { name: /관리자로 바꾸기$/ })
      await expect(promote).toBeFocused()
      await promote.scrollIntoViewIfNeeded()
      await shot(page, '677-390-role')
    })
  })
})

/** 비밀 `CRM_TOKEN` 과 허용 도메인 하나가 이미 있는 조직의 「비밀·허용 도메인」 화면. */
async function openSecrets(page, name) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  expect((await api.put('/api/tenant/secrets/CRM_TOKEN', { data: { value: 'sk-live-ABCDEFGH-12345678' } })).ok()).toBeTruthy()
  expect((await api.post('/api/tenant/allowed-domains/', { data: { pattern: 'api.example.com' } })).ok()).toBeTruthy()
  await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/config?section=secrets')
  await expect(page.getByRole('button', { name: 'CRM_TOKEN 삭제' })).toBeVisible()
}

test.describe('설정 비밀·허용 도메인 뒤 초점(#678)', () => {
  test('「비밀 저장」 뒤에는 이름 칸에 있다', async ({ page }) => {
    await openSecrets(page, 'Loop13 Save')
    await page.getByLabel('비밀 이름').fill('NEW_TOKEN')
    await page.getByLabel('비밀 값').fill('sk-live-ABCDEFGH-12345678')
    await page.getByRole('button', { name: '비밀 저장' }).press('Enter')
    await expect(page.getByRole('button', { name: 'NEW_TOKEN 삭제' })).toBeVisible()
    await expect(page.getByLabel('비밀 이름')).toBeFocused()
    await shot(page, '678-desktop-saved')
  })

  test('「삭제」는 확인 문구를 읽는 「삭제 확인」으로, 취소하면 「삭제」, 지우면 이름 칸으로 간다', async ({ page }) => {
    await openSecrets(page, 'Loop13 Delete')
    const remove = page.getByRole('button', { name: 'CRM_TOKEN 삭제' })
    await remove.press('Enter')
    const confirm = page.getByRole('button', { name: '삭제 확인' })
    await expect(confirm).toBeFocused()
    await expect(confirm).toHaveAccessibleDescription(/CRM_TOKEN 을\(를\) 지울까요\?/)
    await shot(page, '678-desktop-confirm')
    await page.getByRole('button', { name: '취소' }).press('Enter')
    await expect(remove).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('등록된 비밀이 없습니다.')).toBeVisible()
    await expect(page.getByLabel('비밀 이름')).toBeFocused()
  })

  test('교체를 열고 닫고 끝내도, 허용 도메인을 지워도 초점이 남는다', async ({ page }) => {
    await openSecrets(page, 'Loop13 Replace')
    const open = page.getByRole('button', { name: 'CRM_TOKEN 값 바꾸기' })
    const value = page.getByLabel('CRM_TOKEN 새 값')
    await open.press('Enter')
    await expect(value).toBeFocused()
    await page.getByRole('button', { name: '취소' }).press('Enter')
    await expect(open).toBeFocused()
    await page.keyboard.press('Enter')
    await value.fill('sk-live-NEWVALUE-87654321')
    await page.getByRole('button', { name: '교체' }).press('Enter')
    await expect(value).toHaveCount(0)
    await expect(open).toBeFocused()
    await page.getByRole('button', { name: 'api.example.com 삭제' }).press('Enter')
    await expect(page.getByText('등록된 도메인이 없습니다.')).toBeVisible()
    await expect(page.getByLabel('허용 도메인 패턴')).toBeFocused()
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('터치로 「삭제」를 눌러도 「삭제 확인」에 초점이 있다', async ({ page }) => {
      await openSecrets(page, 'Loop13 Delete Phone')
      await page.getByRole('button', { name: 'CRM_TOKEN 삭제' }).tap()
      const confirm = page.getByRole('button', { name: '삭제 확인' })
      await expect(confirm).toBeFocused()
      await expect(confirm).toBeInViewport()
      await shot(page, '678-390-confirm')
    })
  })
})

// 같은 꼴의 남은 자리(#659): 요청 동안 비활성이 되거나 사라지는 단추.
const headingOf = (page, name) => page.getByRole('heading', { name, exact: true })

async function inviteThenClose(page, press) {
  const make = page.getByRole('button', { name: '초대 링크 만들기' })
  await press(make)
  await expect(page.getByLabel('초대 링크', { exact: true })).toBeFocused()
  await press(page.getByRole('button', { name: '닫기', exact: true }))
  await expect(make).toBeFocused()
}

test.describe('팀원 초대·내보내기 뒤 초점(#659)', () => {
  test('링크 카드를 닫으면 「초대 링크 만들기」, 「초대 취소」 뒤에는 초대 목록 제목에 있다', async ({ page }) => {
    await openRoute(page, 'Loop13 Invite', 'tenant/agents')
    await inviteThenClose(page, (button) => button.press('Enter'))
    await page.getByRole('button', { name: '팀원 초대 취소' }).press('Enter')
    await expect(page.getByText('대기 중인 초대가 없습니다.')).toBeVisible()
    await expect(headingOf(page, '대기 중인 초대')).toBeFocused()
    await shot(page, '659-desktop-revoked')
  })

  test('「내보내기」가 거절되면 그 단추에 있다', async ({ page }) => {
    const tenant = await provisionTenant(`Loop13 Remove ${Date.now()}`)
    const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
    await openMemberSession(page, ADMIN_URL, tenant.token, 'tenant/agents')
    const mine = page.getByRole('row').filter({ hasText: '(나)' }).getByRole('button', { name: /내보내기$/ })
    await expect(mine).toBeEnabled()
    // 화면을 연 뒤 다른 관리자가 팀원이 됐다 — 이제 내가 마지막 관리자라 서버가 막는다.
    const second = (await (await api.get('/api/tenant/members/')).json()).find((m) => m.name.includes('둘째'))
    expect((await api.patch(`/api/tenant/members/${second.id}/role`, { data: { role: 'member' } })).ok()).toBeTruthy()
    await mine.press('Enter')
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: '내보내기', exact: true }).press('Enter')
    await expect(page.getByText(/마지막 관리자는 내보낼 수 없습니다. 다른/)).toBeVisible()
    await expect(mine).toBeFocused()
    await shot(page, '659-desktop-remove-refused')
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('터치로 「초대 취소」를 눌러도 초대 목록 제목에 있다', async ({ page }) => {
      await openRoute(page, 'Loop13 Invite Phone', 'tenant/agents')
      await inviteThenClose(page, (button) => button.tap())
      await page.getByRole('button', { name: '팀원 초대 취소' }).tap()
      await expect(headingOf(page, '대기 중인 초대')).toBeFocused()
      await shot(page, '659-390-revoked')
    })
  })
})

/** 문서 하나(`memo.txt`)가 있는 조직의 「문서」 화면. */
async function openDocument(page, name) {
  const tenant = await provisionTenant(`${name} ${Date.now()}`)
  const api = await request.newContext({ baseURL: API_URL, extraHTTPHeaders: { Authorization: `Bearer ${tenant.token}` } })
  expect((await api.post('/api/tenant/documents/', {
    multipart: { file: { name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('The library opens at nine.') } },
  })).ok()).toBeTruthy()
  await openMemberSession(page, ADMIN_URL, tenant.token)
}

test.describe('문서 이름 고치기 뒤 초점(#659)', () => {
  test('취소해도 저장해도 그 문서의 「이름 수정」에 있다', async ({ page }) => {
    await openDocument(page, 'Loop13 Rename')
    const edit = page.getByRole('button', { name: 'memo.txt 이름 수정' })
    await edit.press('Enter')
    await page.getByRole('button', { name: '취소', exact: true }).press('Enter')
    await expect(edit).toBeFocused()
    await page.keyboard.press('Enter')
    await page.getByLabel('문서 이름 수정').fill('hours.txt')
    await page.getByRole('button', { name: '저장', exact: true }).press('Enter')
    await expect(page.getByRole('button', { name: 'hours.txt 이름 수정' })).toBeFocused()
    await shot(page, '659-desktop-renamed')
  })

  test.describe('폰', () => {
    test.use(PHONE)

    test('터치로 저장해도 「이름 수정」에 있다', async ({ page }) => {
      await openDocument(page, 'Loop13 Rename Phone')
      await page.getByRole('button', { name: 'memo.txt 이름 수정' }).tap()
      await page.getByLabel('문서 이름 수정').fill('hours.txt')
      await page.getByRole('button', { name: '저장', exact: true }).tap()
      const renamed = page.getByRole('button', { name: 'hours.txt 이름 수정' })
      await expect(renamed).toBeFocused()
      await renamed.scrollIntoViewIfNeeded()
      await shot(page, '659-390-renamed')
    })
  })
})

test.describe('설정에서 사라지는 단추 뒤 초점(#659)', () => {
  test('휴일을 지우면 「휴일 추가」 칸에 있다', async ({ page }) => {
    await openRoute(page, 'Loop13 Holiday', 'tenant/config?section=handoff')
    const day = page.getByLabel('휴일 추가')
    await day.fill('2026-12-25')
    await page.getByRole('button', { name: '추가', exact: true }).press('Enter')
    await page.getByRole('button', { name: '휴일 2026-12-25 삭제' }).press('Enter')
    await expect(day).toBeFocused()
  })

  test('키 재발급 취소·완료는 「재발급」, 재발급 직후는 「복사」에 있다', async ({ page }) => {
    await openRoute(page, 'Loop13 Key', 'tenant/config?section=security')
    const reissue = page.getByRole('button', { name: '서버 연동 키 재발급' })
    await reissue.press('Enter')
    await page.getByRole('button', { name: '취소', exact: true }).press('Enter')
    await expect(reissue).toBeFocused()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: /^정말 재발급/ }).press('Enter')
    await expect(page.getByRole('button', { name: '복사', exact: true })).toBeFocused()
    await shot(page, '659-desktop-new-key')
    await page.getByRole('button', { name: '확인 완료' }).press('Enter')
    await expect(reissue).toBeFocused()
  })
})
