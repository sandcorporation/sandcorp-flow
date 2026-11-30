import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import FlowMark from '../components/FlowMark'
import { Button } from '../components/ui/button'

// 문구는 nginx 정적 404(widget/public/404.html)·API JSON 404(backend config/urls.py)와 같다(#368).
const MESSAGE = '페이지를 찾을 수 없습니다'

/** /admin-ui 아래 없는 경로. 인증 게이트·대시보드 셸 밖이다. */
export default function NotFoundPage() {
  useEffect(() => {
    const before = document.title
    document.title = `${MESSAGE} — Sandcorp Flow`
    return () => { document.title = before }
  }, [])

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-background p-4 text-center text-foreground">
      <FlowMark />
      <h1 className="break-keep font-cond text-2xl font-semibold text-ink">{MESSAGE}</h1>
      <div className="flex flex-wrap justify-center gap-2">
        {/* 홈(랜딩)은 SPA(basename /admin-ui) 밖이라 문서 이동이다 */}
        <Button asChild><a href="/">홈으로 가기</a></Button>
        <Button asChild variant="outline"><Link to="/tenant">로그인으로 가기</Link></Button>
      </div>
    </main>
  )
}
