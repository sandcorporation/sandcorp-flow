// 나중에 받는 화면(#724): 파일을 못 받으면 한 번 더 받고, 또 실패하면 그 화면 자리에만 안내를 보인다.
// 저절로 새로고침하지 않는다 — 쓰던 글을 잃고, 계속 실패하면 새로고침이 되풀이된다.
import { Component, lazy, Suspense, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/button'

/** 화면 파일을 두 번 다 못 받았다. 받은 화면 안에서 난 오류와 가르는 표지다. */
class ScreenLoadError extends Error {
  constructor(readonly original: unknown) {
    super('screen load failed')
  }
}

/** `React.lazy` 와 같은 모양 — 못 받으면 한 번 더 받는다. */
export const lazyScreen: typeof lazy = (load) =>
  lazy(() => load().catch(() => load().catch((error: unknown) => { throw new ScreenLoadError(error) })))

class ScreenBoundary extends Component<{ path: string; children: ReactNode }, { error: unknown; path: string }> {
  state = { error: null as unknown, path: this.props.path }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  // 화면마다의 Route 는 같은 자리의 같은 컴포넌트라 React 가 이 경계를 이어 쓴다 — 주소가 바뀌면 실패를 잊는다.
  static getDerivedStateFromProps(props: { path: string }, state: { path: string }) {
    return props.path === state.path ? null : { error: null, path: props.path }
  }

  componentDidCatch(error: unknown) {
    // 경계가 잡으면 전역 오류가 되지 않는다 — Sentry 가 듣는 길로 원래 오류를 그대로 내보낸다.
    if (error instanceof ScreenLoadError) window.reportError?.(error.original)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (!(error instanceof ScreenLoadError)) throw error
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        <span>화면을 불러오지 못했습니다. 연결을 확인하고 새로고침하세요.</span>
        <Button type="button" size="sm" variant="outline" onClick={() => window.location.reload()}>새로고침</Button>
      </div>
    )
  }
}

export function Later({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <ScreenBoundary path={pathname}>
      <Suspense fallback={<div aria-busy="true" />}>{children}</Suspense>
    </ScreenBoundary>
  )
}
