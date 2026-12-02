import FlowMark from './FlowMark'
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Menu, X } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import ThemeToggle from './ThemeToggle'
import { useIsNarrow } from '@/lib/useIsNarrow'
import { personName } from '@/lib/personName'

export interface NavItem {
  to: string
  label: string
  icon?: ReactNode
  /** 0 보다 크면 메뉴 옆에 수를 보인다. 낭독 이름은 「대기 N건」. */
  badge?: number
}

// 공유 대시보드 셸(ADR-0017): 좌측 사이드바 + 상단 바 + <Outlet/>. Operator/Tenant가 nav만 달리해 공유.
export default function DashboardLayout({
  brand,
  brandMark,
  navItems,
  user,
  accountHref,
  onSwitch,
  onLogout,
  onLogoutAll,
  banner,
  alert,
}: {
  brand: string
  brandMark?: string  // 같은 이름 조직을 가르는 표시(#478, lib/tenantMark)
  navItems: NavItem[]
  user?: string | null
  accountHref?: string  // sandcorp-auth 계정 화면(이름·이메일은 거기서 바꾼다)
  onSwitch?: () => void  // 다른 조직으로 들어가기
  onLogout: () => void
  onLogoutAll: () => void
  banner?: ReactNode  // 본문 위 안내(체험 한도 등, #41)
  alert?: string  // 셸 동작(모든 기기 로그아웃·조직 바꾸기) 실패 문구(#424)
}) {
  const [menuOpen, setMenuOpen] = useState(false)  // 좁은 폭에서만 쓰는 메뉴 접힘(햄버거, #90)
  const narrow = useIsNarrow()
  // 탭 제목은 화면을 옮길 때마다 「<화면> · <조직 이름>」 — 낭독기가 화면 이동을 알린다(#572). 가장 긴 접두 일치가 이 화면이다.
  const { pathname } = useLocation()
  const here = navItems.filter(i => pathname === i.to || pathname.startsWith(`${i.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]
  useEffect(() => {
    const before = document.title
    document.title = here ? `${here.label} · ${brand}` : brand
    return () => { document.title = before }
  }, [here?.label, brand]) // eslint-disable-line react-hooks/exhaustive-deps
  // 인증 서비스가 이름 앞에 붙여 보내는 「회원 」 머리말은 가게 주인에게도 어색하다 — 이름만 보인다(#497).
  const who = user ? personName(user) : user
  const [accountOpen, setAccountOpen] = useState(false)  // 넓은 폭의 계정 메뉴(내 계정·조직 바꾸기·모든 기기에서 로그아웃)
  const accountRef = useRef<HTMLDivElement>(null)
  const accountBtnRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!accountOpen) return
    const away = (e: PointerEvent) => { if (!accountRef.current?.contains(e.target as Node)) setAccountOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAccountOpen(false); accountBtnRef.current?.focus() } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [accountOpen])
  // 눌린 항목이 사라지면 초점이 body 로 빠진다 — 메뉴를 닫을 때 초점을 「계정」 단추로 돌린다(#475).
  const closeAccount = () => { setAccountOpen(false); accountBtnRef.current?.focus() }
  // 계정 단추는 폭마다 한 곳에만 그린다 — 폰에서는 ☰ 메뉴 안, 넓은 폭에서는 머리띠의 「계정」 메뉴 안.
  const accountItems = (after?: () => void) => (
    <>
      {accountHref && (
        <Button asChild variant="outline" size="sm">
          <a href={accountHref} target="_blank" rel="noreferrer" onClick={after}>내 계정</a>
        </Button>
      )}
      {onSwitch && <Button variant="outline" size="sm" onClick={() => { after?.(); onSwitch() }}>조직 바꾸기</Button>}
      <Button variant="ghost" size="sm" className="justify-start text-muted-foreground" onClick={() => { after?.(); onLogoutAll() }}>모든 기기에서 로그아웃</Button>
    </>
  )
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:h-screen md:flex-row">
      {/* 첫 Tab 은 본문 건너뛰기 — 화면마다 메뉴 11~13번을 지나지 않게(#545) */}
      <a href="#main-content" className="fixed left-2 top-0 z-50 -translate-y-full bg-raised px-3 py-1.5 text-sm text-ink shadow-md focus-visible:translate-y-2"
        onClick={(e) => { e.preventDefault(); document.getElementById('main-content')?.focus() }}>본문으로 건너뛰기</a>
      <aside className="flex flex-shrink-0 flex-col md:overflow-y-auto border-b border-border bg-surface md:w-60 md:border-b-0 md:border-r">
        <div className="flex min-h-12 items-center gap-2 border-b-2 border-ink bg-head px-5 font-cond text-base font-semibold tracking-[0.02em] text-head-foreground">
          <FlowMark />
          <span className="min-w-0 flex-1 break-words leading-tight [overflow-wrap:anywhere]">{brand}</span>
          {brandMark && (
            <span role="img" aria-label={`같은 이름 조직 구분 표시 ${brandMark}`} title="같은 이름 조직 구분 표시" className="shrink-0 font-mono text-xs font-normal opacity-70">
              {brandMark}
            </span>
          )}
          <button type="button" aria-label="메뉴" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}
            className="flex h-8 w-8 flex-none items-center justify-center border border-head-foreground/40 md:hidden">
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
        <nav className={cn('flex-col gap-1 px-3 py-2 md:flex md:py-3', menuOpen ? 'flex' : 'hidden')} aria-label="주 메뉴">
          {navItems.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              onClick={() => setMenuOpen(false)}
              className={({ isActive }) =>
                cn(
                  'flex shrink-0 items-center gap-2 rounded-md border border-transparent border-l-[3px] px-3 py-2 text-sm text-muted-foreground transition-colors hover:border-border hover:bg-raised hover:text-ink',
                  isActive && 'border-border border-l-primary bg-raised font-semibold text-ink',
                )
              }
            >
              {item.icon}
              {item.label}
              {!!item.badge && (
                <span className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-semibold leading-5 text-destructive-foreground">
                  <span aria-hidden="true">{item.badge}</span>
                  <span className="sr-only">대기 {item.badge}건</span>
                </span>
              )}
            </NavLink>
          ))}
          {narrow && (
            <div role="group" aria-label="계정" className="mt-1 flex flex-col items-stretch gap-1 border-t border-border pt-2">
              {who && <span className="truncate font-mono text-xs text-muted-foreground">{who}</span>}
              {accountItems()}
              <div className="flex items-center gap-2">
                <ThemeToggle variant="outline" />
                <Button variant="outline" size="sm" className="flex-1" onClick={onLogout}>로그아웃</Button>
              </div>
            </div>
          )}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:min-h-0">
        {/* 폰 폭에서는 머리띠가 조직 이름 한 줄뿐이다 — 사람·테마·로그아웃은 ☰ 메뉴 안(#497). */}
        {!narrow && (
          <header className="flex min-h-12 flex-wrap items-center justify-end gap-2 border-b-2 border-ink bg-head px-4 py-2 text-head-foreground md:px-6">
            {who && <span className="mr-2 truncate font-mono text-xs text-head-foreground/70">{who}</span>}
            <div ref={accountRef} className="relative">
              <Button ref={accountBtnRef} variant="head" size="sm" aria-expanded={accountOpen} aria-controls="account-menu" onClick={() => setAccountOpen(o => !o)}>
                계정
              </Button>
              {accountOpen && (
                <div id="account-menu" role="group" aria-label="계정" className="absolute right-0 top-full z-20 mt-1 flex min-w-48 flex-col items-stretch gap-1 border border-border bg-surface p-2 text-foreground shadow-md">
                  {accountItems(closeAccount)}
                </div>
              )}
            </div>
            <ThemeToggle />
            <Button variant="head" size="sm" className="shrink-0" onClick={onLogout}>
              로그아웃
            </Button>
          </header>
        )}
        <main id="main-content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col overflow-auto p-4 outline-none md:p-6">
          {alert && <p role="alert" className="mb-3 border-l-2 border-destructive pl-2 text-sm text-destructive">{alert}</p>}
          {banner}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
