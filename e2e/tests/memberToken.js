/**
 * E2E 멤버(고객) 자격증명(#56). 고객 로그인도 sandcorp-auth 콜백뿐이라 시드를 쓴다.
 * api-e2e가 시작할 때 `manage.py seed_e2e_member`가 멤버·조직·Admin 멤버십을 시드하고
 * Flow 세션 Access Token을 공유 볼륨에 써 둔다(member_token). 초대 수락 대역은 invite_token 파일에
 * 초대 원문이 떨어지길 기다렸다가 수락하고 invitee_token을 쓴다.
 */
const fs = require('fs')
const path = require('path')

const DIR = process.env.E2E_SHARED_DIR || '/e2e-shared'

const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8').trim()
const memberToken = () => read('member_token')
const inviteeToken = () => read('invitee_token')
/** 초대 원문을 수락 대역에 넘긴다(sandcorp-auth 로그인 → 콜백의 accept_invite 자리). */
const dropInvite = (raw) => fs.writeFileSync(path.join(DIR, 'invite_token'), raw)
/**
 * Operator 의 주인 없는 테넌트 Admin 초대는 따로 있는 수락 대역(E2E 주인 초대받은 사람)에 넘긴다(#343).
 * 팀원 탭 시험과 같은 대역·invitee_token 을 나눠 쓰면 워커가 나란히 돌 때 서로의 초대·토큰을 덮어썼다.
 */
const dropOwnerInvite = (raw) => fs.writeFileSync(path.join(DIR, 'owner_invite_token'), raw)

/** 멤버십 없는 새 사용자의 콜백 표(member_ticket)를 가져간다 — 가져가면 시드가 다음 사람 것을 채운다(#41). */
async function takeOnboardingTicket(timeoutMs = 15000) {
  const file = path.join(DIR, 'onboarding_ticket')
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8').trim()
      fs.unlinkSync(file)
      if (raw) return raw
    }
    await new Promise((r) => setTimeout(r, 50)) // wait-ok: 시드 프로세스가 파일을 쓰는 것을 알릴 사건이 없다(파일 인계) — 상한 있는 폴링
  }
  throw new Error('onboarding_ticket이 시드되지 않았습니다(api-e2e 로그 확인)')
}

/**
 * 스펙 전용 새 조직과 그 Admin 멤버 토큰을 받는다(#65). 조직 이름을 요청 파일로 떨구면 시드(--serve-tenants-from)가
 * 조직+Admin 멤버십을 만들고 토큰을 쓴다. 반환: { name, token, secondToken, embedKey }.
 * `sameAdminNames`면 두 Admin 의 표시 이름이 같다(#421).
 * `embedFlow`면 기본 흐름에 더해 임베드를 켠 배포 흐름을 두고 그 키를 `embedKey`로 준다(#246 — 켬 API는 E2 몫).
 */
async function provisionTenant(name, timeoutMs = 15000, { defaultFlow = false, embedFlow = false, sameAdminNames = false } = {}) {
  const dir = path.join(DIR, 'tenant_requests')
  fs.mkdirSync(dir, { recursive: true })
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const flag = embedFlow ? '\nembed-flow' : defaultFlow ? '\ndefault-flow' : ''
  fs.writeFileSync(path.join(dir, `${id}.req.tmp`), `${name}${flag}${sameAdminNames ? '\nsame-admin-names' : ''}`)
  fs.renameSync(path.join(dir, `${id}.req.tmp`), path.join(dir, `${id}.req`))
  const tokenFile = path.join(dir, `${id}.token`)
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (fs.existsSync(tokenFile)) {
      // 같은 조직의 두 번째 Admin(배포 승인은 요청자와 다른 Admin 이 한다, #31) — 첫 토큰보다 먼저 쓰여 있다.
      const second = path.join(dir, `${id}.admin2.token`)
      const embed = path.join(dir, `${id}.embed`) // 임베드 흐름 키도 토큰보다 먼저 쓰여 있다
      return {
        name,
        token: fs.readFileSync(tokenFile, 'utf8').trim(),
        secondToken: fs.existsSync(second) ? fs.readFileSync(second, 'utf8').trim() : null,
        embedKey: fs.existsSync(embed) ? fs.readFileSync(embed, 'utf8').trim() : null,
      }
    }
    await new Promise((r) => setTimeout(r, 10)) // wait-ok: 위와 같다(조직 요청 파일 인계)
  }
  throw new Error('조직 요청이 처리되지 않았습니다(api-e2e 로그 확인)')
}

/** 관리 화면을 고객(멤버)으로 연 상태로 만든다(access는 sessionStorage `agent_access`, ADR-0013). */
// 기본 도착지는 문서 화면이다 — 고객 화면의 첫 화면은 역할로 갈리지만(관리자는 흐름, #544) 시험은 문서를 기준으로 쓴다.
async function openMemberSession(page, adminUrl, token, route = 'tenant/documents') {
  await page.addInitScript((t) => sessionStorage.setItem('agent_access', t), token)
  await page.goto(`${adminUrl}/admin-ui/${route}`)
}

/** 조직 공개 주소(slug)는 전체에서 하나다. 워커들이 같은 밀리초에 출발하면 `Date.now()` 만으로는 겹쳐 409(slug_taken)가 난다. */
const uniqueSlug = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

module.exports = { memberToken, inviteeToken, dropInvite, dropOwnerInvite, openMemberSession, takeOnboardingTicket, provisionTenant, uniqueSlug }
