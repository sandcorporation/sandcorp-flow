import { Routes, Route, Navigate } from 'react-router-dom'
import CreatedNotice from './components/CreatedNotice'
import { MANY_TENANTS_KEY } from './lib/tenantMark'
import { useAgentRole } from './lib/useAgentRole'
import { lazy, Suspense, useState, useEffect, useRef, useMemo, type ComponentProps, type ReactNode } from 'react'
import { FileText, Network, Users, Settings, UserCog, Headphones, Building2, BarChart3, Workflow } from 'lucide-react'
import OperatorLogin from './pages/OperatorLogin'
import OperatorTenants from './pages/OperatorTenants'
import TenantLogin from './pages/TenantLogin'
import TrySignupPage from './pages/TrySignupPage'
import TryClaimPage from './pages/TryClaimPage'
import NotFoundPage from './pages/NotFoundPage'
import EmbedHelpPage from './pages/EmbedHelpPage'
import TrialBanner from './components/TrialBanner'
import DashboardLayout, { NavItem } from './components/DashboardLayout'
import DocumentsTab from './components/DocumentsTab'
import VisitorsTab from './components/VisitorsTab'
import ConfigTab from './components/ConfigTab'
import AgentsTab from './components/AgentsTab'
import FlowsTab from './components/FlowsTab'
import { getAccess, bootSilentRefresh, refreshEndCode } from './auth'
import { setRole, reloadRole } from './roleStore'
import { SESSION_ENDED } from './mutator'
import { tenantMark } from './lib/tenantMark'
import ForbiddenScreen from './components/ForbiddenScreen'
import JoinedNotice from './components/JoinedNotice'
import { failureMessage, settle } from './lib/failure'
import LogoutFailedNotice from './components/LogoutFailedNotice'
import SessionEndedNotice from './components/SessionEndedNotice'
import { usePendingEscalationCount } from './lib/usePendingEscalationCount'
import { operatorLogout, operatorLogoutAll, agentLogout, agentLogoutAll, memberMe, memberLoginUrl, ACCOUNT_URL } from './api'

import { SCREEN } from './lib/screenNames'

// 무거운 화면(recharts·xyflow·force-graph·markdown)은 쪽을 열 때만 받는다 — 로그인·표 화면이 번들 전체를 파싱하지 않게 한다.
const TryPage = lazy(() => import('./pages/TryPage'))
const TryFlowPage = lazy(() => import('./pages/TryFlowPage'))
const TryViewRedirect = lazy(() => import('./pages/TryFlowPage').then((m) => ({ default: m.TryViewRedirect })))
const PublicFlowPage = lazy(() => import('./pages/PublicFlowPage'))
const SessionDetailPage = lazy(() => import('./components/SessionDetailPage'))
const HitlTab = lazy(() => import('./components/HitlTab'))
const FlowEditorPage = lazy(() => import('./components/FlowEditorPage'))
const TenantUsageTab = lazy(() => import('./components/TenantUsageTab'))
const OperatorUsageTab = lazy(() => import('./components/OperatorUsageTab'))
const KnowledgeGraphTab = lazy(() => import('./components/KnowledgeGraphTab'))

function Later({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div aria-busy="true" />}>{children}</Suspense>
}

const ICON = 'h-4 w-4'
const LOGOUT_FAILED = '서버에서 로그아웃하지 못했습니다.'
const LOGOUT_FAILED_LEFT = `${LOGOUT_FAILED} 이 기기의 로그인 정보는 지웠지만, 새로고침하면 다시 로그인될 수 있습니다.`
const logoutAllFailed = (error: unknown) =>
  `모든 기기에서 로그아웃하지 못했습니다. 다른 기기의 로그인이 남아 있을 수 있습니다. ${failureMessage(error, '연결을 확인하고 다시 시도하세요.')}`
const operatorNav: NavItem[] = [
  { to: '/operator/tenants', label: SCREEN.operatorTenants, icon: <Building2 className={ICON} /> },
  { to: '/operator/usage', label: SCREEN.operatorUsage, icon: <BarChart3 className={ICON} /> },
]
const tenantNav: NavItem[] = [
  { to: '/tenant/documents', label: SCREEN.documents, icon: <FileText className={ICON} /> },
  { to: '/tenant/graph', label: SCREEN.graph, icon: <Network className={ICON} /> },
  { to: '/tenant/visitors', label: SCREEN.visitors, icon: <Users className={ICON} /> },
  { to: '/tenant/config', label: SCREEN.config, icon: <Settings className={ICON} /> },
  { to: '/tenant/agents', label: SCREEN.agents, icon: <UserCog className={ICON} /> },
  { to: '/tenant/flows', label: SCREEN.flows, icon: <Workflow className={ICON} /> },
  { to: '/tenant/hitl', label: SCREEN.hitl, icon: <Headphones className={ICON} /> },
  { to: '/tenant/usage', label: SCREEN.usage, icon: <BarChart3 className={ICON} /> },
]

/** 팀원에게는 관리자 전용 메뉴(설정·팀원)를 보이지 않는다(#578) — 들어가도 「관리자만」으로 막히던 메뉴다. 역할을 읽기 전에는 다 보인다(관리자가 깜빡이지 않게). */
const ADMIN_ONLY_NAV = new Set(['/tenant/config', '/tenant/agents'])
function TenantShell(props: ComponentProps<typeof DashboardLayout>) {
  const role = useAgentRole()
  const navItems = role === 'member' ? props.navItems.filter(i => !ADMIN_ONLY_NAV.has(i.to)) : props.navItems
  return <DashboardLayout {...props} navItems={navItems} />
}

/** 팀원 메뉴에 없는 화면(설정·팀원)은 주소로 열어도 막는다 — 서버가 같은 일을 403 으로 막고 화면은 안내를 보인다(#611). 역할을 읽는 동안은 비워 둔다. */
function AdminOnly({ children }: { children: ReactNode }) {
  const role = useAgentRole()
  if (!role) return <div aria-busy="true" />
  return role === 'member' ? <ForbiddenScreen /> : <>{children}</>
}

/** 고객 화면의 첫 화면: 관리자는 흐름, 팀원은 사람 상담(대기 상담이 있어도 문서가 아니다, #544). 역할을 읽는 동안은 비워 둔다. */
function TenantHome() {
  const role = useAgentRole()
  if (!role) return <div aria-busy="true" />
  return <Navigate to={role === 'admin' ? 'flows' : 'hitl'} replace />
}

export default function App() {
  // Operator: access는 sessionStorage, refresh는 httpOnly 쿠키(ADR-0013).
  const [operatorAuthed, setOperatorAuthed] = useState(() => !!getAccess('operator'))
  const [operatorBooting, setOperatorBooting] = useState(true)

  // 멤버(고객, #40): operator와 동일하게 access=sessionStorage, refresh=httpOnly 쿠키.
  const [agentAuthed, setAgentAuthed] = useState(() => !!getAccess('agent'))
  const [agentBooting, setAgentBooting] = useState(true)
  const [agentUsername, setAgentUsername] = useState(() => localStorage.getItem('agent_username'))
  const [tenantName, setTenantName] = useState<string | null>(null)
  const [myRole, setMyRole] = useState<string | null>(null)
  const [tenantId, setTenantId] = useState<string | null>(null)
  const endAgentSessionRef = useRef<() => void>(() => {})
  // 메뉴 「사람 상담」 옆 대기 수 — 어느 화면에 있어도 갱신된다(#467).
  const pendingCount = usePendingEscalationCount(agentAuthed)
  const tenantNavWithBadge = useMemo(
    () => tenantNav.map(item => (item.to === '/tenant/hitl' ? { ...item, badge: pendingCount } : item)),
    [pendingCount],
  )

  useEffect(() => {
    // 새로고침으로 sessionStorage access가 사라져도 refresh 쿠키로 무중단 복구.
    // sandcorp-auth 로그인 콜백(#21)이 심은 Operator refresh 쿠키도 여기서 access로 바뀐다.
    Promise.all([
      bootSilentRefresh('operator').then((ok) => setOperatorAuthed(ok)).finally(() => setOperatorBooting(false)),
      bootSilentRefresh('agent').then((ok) => {
        setAgentAuthed(ok)
        // 쿠키는 있는데 서버가 사유를 주며 거절하면(조직 정지·팀원 비활성) 새로고침해도 이유 없이 로그인 화면이지 않게 안내한다.
        // 쿠키가 아예 없던 첫 방문은 사유 코드가 없어 아무것도 보이지 않는다.
        const code = refreshEndCode('agent')
        if (!ok && (code === 'tenant_suspended' || code === 'membership_inactive')) { setSessionEnded('agent'); setEndedReason(code) }
      }).finally(() => setAgentBooting(false)),
    ])
  }, [])

  // 서버가 세션을 끝냈다(만료·폐기·조직 정지)는 신호(#477): 화면이 새로고침 전까지 그대로 남지 않고 로그인 화면으로 간다.
  const [sessionEnded, setSessionEnded] = useState<'agent' | 'operator' | null>(null)
  const [endedReason, setEndedReason] = useState('')
  useEffect(() => {
    const onEnded = (e: Event) => {
      const kind = (e as CustomEvent<{ kind: 'agent' | 'operator' }>).detail?.kind
      if (kind === 'operator') { setOperatorAuthed(false); setSessionEnded('operator') }
      else if (kind === 'agent') { endAgentSessionRef.current(); setSessionEnded('agent'); setEndedReason(refreshEndCode('agent')) }
    }
    window.addEventListener(SESSION_ENDED, onEnded)
    return () => window.removeEventListener(SESSION_ENDED, onEnded)
  }, [])

  // 초대로 합류한 직후(콜백이 ?joined=1 을 붙인다)에만 한 번 「○○ 조직에 합류했어요」를 보인다. 인증 게이트가 쿼리를 지우기 전에 읽는다.
  // 조직 구분 표식(#e8fd0ec4)은 고를 조직이 둘 이상일 때만 머리띠에 보인다 — 조직이 하나면 뜻 모를 표식일 뿐이다(#545).
  // 조직 선택 화면(TenantLogin)이 고른 뒤 이 탭에 표시를 남긴다. 조직 목록 API 는 부르지 않는다 — 로그인 표(쿠키)용이라 세션 중에 부르면 401 이 와 세션을 흔든다.
  const manyTenants = (() => { try { return sessionStorage.getItem(MANY_TENANTS_KEY) === '1' } catch { return false } })()
  const [justCreated, setJustCreated] = useState(false) // 조직을 막 만들었다 — 첫 화면에서 한 번 알린다(#544)
  const [joined, setJoined] = useState(() => new URLSearchParams(window.location.search).get('joined') === '1')

  // 콜백으로 바로 들어오면 이름을 모른다 — 세션이 열리면 /me 로 조직 이름과 내 이름을 채운다.
  useEffect(() => {
    if (!agentAuthed) return
    memberMe()
      .then((me) => {
        setTenantName(me.tenant_name)
        setMyRole(me.role)
        setTenantId(me.tenant_id)
        if (me.role === 'admin' || me.role === 'member') setRole(me.role)
        const who = me.name || me.email
        if (who) { localStorage.setItem('agent_username', who); setAgentUsername(who) }
      })
      .catch(() => {}) // failure-ok: 조직·내 이름 표시만 빠진다 — 역할은 roleStore 가 쓰기 403 때 다시 읽는다
  }, [agentAuthed])

  // 로그아웃 계열은 서버 결과를 본다(#424). api 는 결과와 무관하게 이 기기 access 를 지운다(#413).
  // - 로그아웃: 실패해도 로그인 화면으로 가되, refresh 쿠키가 남아 새로고침하면 다시 들어올 수 있다고 알리고 다시 시도하게 한다.
  // - 모든 기기·조직 바꾸기: 실패하면 화면에 남아 알린다 — 다른 기기 세션이 끊겼다고 믿게 두지 않는다. 다시 누르면 refresh 로 이어 간다.
  const [operatorAlert, setOperatorAlert] = useState('')
  const [operatorLogoutLeft, setOperatorLogoutLeft] = useState(false)
  const [agentAlert, setAgentAlert] = useState('')
  const [agentLogoutLeft, setAgentLogoutLeft] = useState(false)

  const handleOperatorLogout = async () => {
    const r = await settle(operatorLogout)
    setOperatorAlert('')
    setOperatorLogoutLeft(!r.ok)
    setOperatorAuthed(false)
  }
  const handleOperatorLogoutAll = async () => {
    const r = await settle(operatorLogoutAll)
    if (!r.ok) { setOperatorAlert(logoutAllFailed(r.error)); return }
    setOperatorAlert('')
    setOperatorLogoutLeft(false)
    setOperatorAuthed(false)
  }

  const handleTenantLogin = (username: string, opts?: { created?: boolean }) => {
    setSessionEnded(null)
    if (opts?.created) setJustCreated(true)
    localStorage.setItem('agent_username', username)
    setAgentUsername(username)
    setAgentAuthed(true)
  }
  const endAgentSession = () => {
    try { sessionStorage.removeItem(MANY_TENANTS_KEY) } catch { /* 저장소 불가 */ }
    setRole(null)
    localStorage.removeItem('agent_username')
    setAgentAuthed(false)
    setAgentUsername(null)
    setTenantName(null)
    setMyRole(null)
    setTenantId(null)
  }
  endAgentSessionRef.current = endAgentSession
  // 조직 바꾸기: 이 세션을 닫고 고객 진입으로 다시 간다. sandcorp 계정 세션이 살아 있어 곧장 조직 선택으로 돌아온다.
  // api 가 지운 역할은 화면에 남을 때 서버에서 다시 읽는다(쓰기 컨트롤이 숨은 채 남지 않게).
  const stayAgent = (message: string) => { setAgentAlert(message); void reloadRole() }
  const handleTenantSwitch = async () => {
    const r = await settle(agentLogout)
    if (!r.ok) { stayAgent(`${LOGOUT_FAILED} 조직을 바꾸려면 다시 시도하세요. ${failureMessage(r.error, '')}`.trim()); return }
    setAgentAlert('')
    endAgentSession()
    window.location.assign(memberLoginUrl())
  }
  const handleTenantLogout = async () => {
    const r = await settle(agentLogout)
    setAgentAlert('')
    setAgentLogoutLeft(!r.ok)
    endAgentSession()
  }
  const handleTenantLogoutAll = async () => {
    const r = await settle(agentLogoutAll)
    if (!r.ok) { stayAgent(logoutAllFailed(r.error)); return }
    setAgentAlert('')
    setAgentLogoutLeft(false)
    endAgentSession()
  }
  // 로그인 화면의 「로그아웃 다시 시도」: refresh 쿠키를 서버에서 지우는 같은 요청을 다시 보낸다.
  const retryOperatorLogout = async () => setOperatorLogoutLeft(!(await settle(operatorLogout)).ok)
  const retryAgentLogout = async () => setAgentLogoutLeft(!(await settle(agentLogout)).ok)

  // 인증 게이트: booting이면 null, 미인증이면 로그인(셸 없음), 인증되면 셸(Outlet으로 섹션 렌더).
  // 부팅 중에도 null이 아닌 요소를 둔다 — null이면 라우터가 Outlet을 그려 index의 Navigate가
  // 먼저 돌고, 콜백이 붙여 보낸 ?login_error가 사라진다(#21).
  const operatorEl = operatorBooting
    ? <div aria-busy="true" />
    : operatorAuthed
      ? <DashboardLayout brand="운영자" navItems={operatorNav} onLogout={handleOperatorLogout} onLogoutAll={handleOperatorLogoutAll} alert={operatorAlert} />
      : <>{operatorLogoutLeft && <LogoutFailedNotice message={LOGOUT_FAILED_LEFT} onRetry={retryOperatorLogout} />}{sessionEnded === 'operator' && <SessionEndedNotice />}<OperatorLogin /></>

  const tenantEl = agentBooting
    ? <div aria-busy="true" />
    : agentAuthed
      ? <TenantShell brand={tenantName ?? '내 조직'} brandMark={tenantId && manyTenants ? tenantMark(tenantId) : undefined} navItems={tenantNavWithBadge} user={agentUsername} accountHref={ACCOUNT_URL} onSwitch={handleTenantSwitch} onLogout={handleTenantLogout} onLogoutAll={handleTenantLogoutAll} banner={<>{justCreated && <CreatedNotice onClose={() => setJustCreated(false)} />}{joined && tenantName && myRole && <JoinedNotice tenantName={tenantName} role={myRole} onClose={() => setJoined(false)} />}<TrialBanner /></>} alert={agentAlert} />
      : <>{agentLogoutLeft && <LogoutFailedNotice message={LOGOUT_FAILED_LEFT} onRetry={retryAgentLogout} />}{sessionEnded === 'agent' && <SessionEndedNotice reason={endedReason} />}<TenantLogin onLogin={handleTenantLogin} /></>

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/tenant" replace />} />

      {/* 로그인 없는 체험(#37): 인증 게이트·대시보드 셸 밖이다 */}
      <Route path="/try" element={<Later><TryPage /></Later>} />
      <Route path="/try/flow/:id" element={<Later><TryFlowPage /></Later>} />
      {/* 「흐름 가져오기」(#42): 고객 로그인 뒤 체험 사본을 내 테넌트로 옮긴다 */}
      {/* 세션 없이 「흐름 가져오기」(#198): 세션을 만든 뒤 로그인으로 — 색인 제외 */}
      <Route path="/try/signup" element={<TrySignupPage />} />
      <Route path="/try/claim" element={<TryClaimPage onLogin={handleTenantLogin} />} />
      {/* 예전 「흐름 보기」 주소(#199): 같은 템플릿 편집기로 */}
      <Route path="/try/view/:id" element={<Later><TryViewRedirect /></Later>} />
      {/* 공개 흐름 보기(#39): 테넌트가 켠 공개 흐름의 배포 버전, 읽기 전용(:id = 테넌트 slug) */}
      <Route path="/flows/:id" element={<Later><PublicFlowPage /></Later>} />
      <Route path="/help/embed" element={<EmbedHelpPage />} />

      <Route path="/operator" element={operatorEl}>
        <Route index element={<Navigate to="tenants" replace />} />
        <Route path="tenants" element={<OperatorTenants />} />
        <Route path="usage" element={<Later><OperatorUsageTab /></Later>} />
      </Route>

      <Route path="/tenant" element={tenantEl}>
        <Route index element={<TenantHome />} />
        <Route path="documents" element={<DocumentsTab />} />
        <Route path="graph" element={<Later><KnowledgeGraphTab /></Later>} />
        <Route path="visitors" element={<VisitorsTab />} />
        <Route path="visitors/:visitorId" element={<VisitorsTab />} />
        <Route path="sessions/:sessionId" element={<Later><SessionDetailPage /></Later>} />
        <Route path="config" element={<AdminOnly><ConfigTab /></AdminOnly>} />
        <Route path="agents" element={<AdminOnly><AgentsTab /></AdminOnly>} />
        <Route path="hitl" element={<Later><HitlTab /></Later>} />
        <Route path="hitl/:escalationId" element={<Later><HitlTab /></Later>} />
        <Route path="flows" element={<FlowsTab />} />
        <Route path="flows/:id" element={<Later><FlowEditorPage /></Later>} />
        <Route path="usage" element={<Later><TenantUsageTab /></Later>} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
