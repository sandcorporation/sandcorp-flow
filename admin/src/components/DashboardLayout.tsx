import FlowMark from './FlowMark'
import { ReactNode, useState } from 'react'
import { Menu, X } from 'lucide-react'
import { NavLink, Outlet } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import ThemeToggle from './ThemeToggle'
import { useIsNarrow } from '@/lib/useIsNarrow'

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
  // 머리띠 단추는 폰 폭에서 두 줄로 접혔다(#478) — 자주 안 쓰는 계정 단추는 폰에서 메뉴 안으로 옮긴다(한 곳에만 그린다).
  const accountButtons = (variant: 'head' | 'outline') => (
    <>
      {accountHref && (
        <Button asChild variant={variant} size="sm">
          <a href={accountHref} target="_blank" rel="noreferrer">내 계정</a>
        </Button>
      )}
      {onSwitch && <Button variant={variant} size="sm" onClick={onSwitch}>조직 바꾸기</Button>}
      <Button variant={variant} size="sm" onClick={onLogoutAll}>모든 기기에서 로그아웃</Button>
    </>
  )
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:h-screen md:flex-row">
      <aside className="flex flex-shrink-0 flex-col md:overflow-y-auto border-b border-border bg-surface md:w-60 md:border-b-0 md:border-r">
        <div className="flex min-h-12 items-center gap-2 border-b-2 border-ink bg-head px-5 font-cond text-base font-semibold tracking-[0.02em] text-head-foreground">
          <FlowMark />
          <span className="min-w-0 flex-1 break-words leading-tight [overflow-wrap:anywhere]">{brand}</span>
          {brandMark && <span className="shrink-0 font-mono text-xs font-normal opacity-70">{brandMark}</span>}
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
          {narrow && <div role="group" aria-label="계정" className="mt-1 flex flex-col items-stretch gap-1 border-t border-border pt-2">{accountButtons('outline')}</div>}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:min-h-0">
        <header className={cn('flex min-h-12 items-center gap-2 border-b-2 border-ink bg-head px-4 py-2 text-head-foreground md:px-6', narrow ? 'flex-nowrap justify-between' : 'flex-wrap justify-end')}>
          {user && <span className={cn('truncate font-mono text-xs text-head-foreground/70', narrow ? 'min-w-0 flex-1' : 'mr-2')}>{user}</span>}
          {!narrow && accountButtons('head')}
          <ThemeToggle />
          <Button variant="head" size="sm" className="shrink-0" onClick={onLogout}>
            로그아웃
          </Button>
        </header>
        <main className="flex min-h-0 flex-1 flex-col overflow-auto p-4 md:p-6">
          {alert && <p role="alert" className="mb-3 border-l-2 border-destructive pl-2 text-sm text-destructive">{alert}</p>}
          {banner}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
