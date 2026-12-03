import { useEffect, useMemo, useRef, useState } from 'react'
import { memberLoginUrl, memberTenants, selectTenant } from '../api'
import { HttpError } from '../mutator'
import InfoTip from '../components/InfoTip'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import TenantOnboarding from './TenantOnboarding'
import FlowMark from '../components/FlowMark'
import { ACCOUNT_BLOCKED } from '../lib/accountNotices'
import { tenantMarkIfNeeded, duplicateNames, MANY_TENANTS_KEY, lastTenant, rememberTenant } from '@/lib/tenantMark'
import { useDocumentTitle } from '@/lib/useDocumentTitle'
import { focusSettled } from '@/lib/focus'

// 고객(팀원) 로그인(#56). 비밀번호 폼 없이 sandcorp-auth로 보낸다. 콜백이 돌려보낸 쿼리로 다음 걸음을 정한다:
// ?select_tenant=1 → 조직 선택, ?onboarding=1 → 조직 없음, ?login_error=<사유> → 사유별 문구.
const LOGIN_ERRORS: Record<string, string> = {
  invite_expired: '초대 링크가 만료되었습니다. 관리자에게 새 링크를 받으세요.',
  invite_used: '이미 사용된 초대 링크입니다. 관리자에게 새 링크를 받으세요.',
  invite_revoked: '관리자가 취소한 초대입니다. 새 링크를 받으세요.',
  invite_invalid: '유효하지 않은 초대 링크입니다. 링크가 끝까지 복사되었는지 확인하세요.',
  owner: '대표 계정은 고객 화면에 들어올 수 없습니다. 관리 화면(운영자)에서 로그인하세요.',
  denied: 'sandcorp 계정 로그인이나 동의를 취소했습니다.',
  state: '로그인 시도가 만료되었거나 다른 창에서 시작되었습니다. 다시 로그인하세요.',
  exchange: 'sandcorp 계정 응답을 확인하지 못했습니다. 다시 로그인하세요.',
  token: 'sandcorp 계정 응답을 확인하지 못했습니다. 다시 로그인하세요.',
  config: 'Flow가 아직 sandcorp 계정 로그인으로 설정되지 않았습니다. 관리자에게 알려 주세요.',
  // 조직이 정지되면 콜백이 사유를 준다(#527). 읽는 사람은 정지된 조직의 관리자 본인이다 — 「대표」는 서비스 운영자를 부르는 안쪽 말이라 쓰지 않는다.
  ...ACCOUNT_BLOCKED,
}
const UNKNOWN_ERROR = '로그인하지 못했습니다. 다시 시도하세요.'

const ROLE_LABEL: Record<string, string> = { admin: '관리자', member: '팀원' }

type Tenant = { tenant_id: string; tenant_name: string; tenant_slug?: string | null; role: string }

export default function TenantLogin({ onLogin }: { onLogin: (name: string, opts?: { created?: boolean }) => void }) {
  const params = new URLSearchParams(window.location.search)
  const loginError = params.get('login_error')
  const selecting = params.get('select_tenant') === '1'
  const onboarding = params.get('onboarding') === '1'
  const [tenants, setTenants] = useState<Tenant[] | null>(null)
  const [who, setWho] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!selecting) return
    memberTenants()
      .then((d) => { setTenants(d.tenants); setWho(d.name || d.email || '') })
      .catch(() => setError('로그인이 만료되었습니다. 다시 로그인하세요.'))
  }, [selecting])

  const choose = async (t: Tenant) => {
    setError('')
    try {
      await selectTenant(t.tenant_id)
      rememberTenant(t.tenant_id)
      try { sessionStorage.setItem(MANY_TENANTS_KEY, (tenants ?? []).some((o) => o.tenant_id !== t.tenant_id && o.tenant_name === t.tenant_name) ? '1' : '') } catch { /* 저장소 불가 — 표식만 빠진다 */ }
      onLogin(who)
    } catch (e) {
      // 일시 오류(서버 5xx·연결 끊김)를 권한 거절처럼 말하지 않는다(#544)
      const transient = e instanceof TypeError || (e instanceof HttpError && e.status >= 500)
      setError(transient ? '지금 조직에 들어가지 못했습니다. 잠시 뒤 다시 시도하세요.' : '이 조직에 들어갈 수 없습니다.')
    }
  }

  const showTenants = selecting && tenants !== null
  const title = showTenants ? '조직 선택' : onboarding ? '시작하기' : loginError ? '로그인할 수 없습니다' : '로그인'
  useDocumentTitle(title)
  // 마지막으로 들어간 조직을 맨 위에 두고 초점을 준다(#578) — 저장소는 한 번만 읽고, 초점은 목록이 그려진 뒤 한 번만 옮긴다(#606).
  // autoFocus 는 목록이 늦게 오면 그 사이 사용자가 옮긴 초점을 빼앗았다.
  const last = useMemo(() => lastTenant(), [])
  const dup = useMemo(() => duplicateNames((tenants ?? []).map((t) => t.tenant_name)), [tenants])
  const ordered = useMemo(() => (tenants ? [...tenants].sort((a, b) => Number(b.tenant_id === last) - Number(a.tenant_id === last)) : []), [tenants, last])
  const lastRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (showTenants) focusSettled(lastRef.current, null) }, [showTenants])

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <FlowMark className="mb-2 h-10 w-10" />
          <CardTitle as="h1" className="text-xl">{title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 break-keep">
          {loginError && (
            <p role="alert" className="text-sm leading-relaxed text-destructive">
              {LOGIN_ERRORS[loginError] ?? UNKNOWN_ERROR}
            </p>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

          {showTenants ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {who ? `${who}님, ` : ''}들어갈 조직을 고르세요.
              </p>
              {/* 마지막으로 들어간 조직이 맨 위에 놓이고 초점을 받는다(#578) — Enter 한 번이면 들어간다. */}
              {ordered.map((t) => (
                <Button key={t.tenant_id} ref={t.tenant_id === last ? lastRef : undefined} type="button" variant="outline" className="h-auto w-full justify-between py-3" onClick={() => choose(t)}>
                  <span className="min-w-0 text-left">
                    <span className="block truncate">{t.tenant_name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{tenantMarkIfNeeded({ id: t.tenant_id, name: t.tenant_name, slug: t.tenant_slug }, dup)}</span>
                  </span>
                  <span className="ml-3 shrink-0 text-xs text-muted-foreground">{ROLE_LABEL[t.role] ?? t.role}</span>
                </Button>
              ))}
            </div>
          ) : onboarding ? (
            <TenantOnboarding onCreated={(who) => onLogin(who, { created: true })} />
          ) : (
            <>
              <Button asChild className="w-full">
                <a href={memberLoginUrl()}>{loginError ? '다시 로그인' : 'sandcorp 계정으로 로그인'}</a>
              </Button>
              {!loginError && <InfoTip label="초대받았다면">팀 초대 링크를 받았다면 그 링크를 열어 로그인하세요.</InfoTip>}
            </>
          )}

          <p className="text-xs text-muted-foreground">
            <a className="underline underline-offset-4" href="/admin-ui/operator">운영자 로그인</a>
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
