import { useEffect } from 'react'
import FlowMark from '../components/FlowMark'

const TITLE = '붙이기 코드 설치 위치'

const PLACES: { name: string; value: string; code?: string }[] = [
  { name: 'HTML 파일', value: '상담창을 둘 자리 (예: </body> 바로 위)', code: '<body>\n  …\n  <iframe title="채팅 상담" …></iframe>\n</body>' },
  { name: '워드프레스', value: '블록 추가 → 「사용자 정의 HTML」' },
  { name: '사이트 만들기 도구', value: '「HTML」 또는 「코드 넣기」 블록' },
  { name: '개발자에게 맡길 때', value: '복사한 붙이기 코드 + 상담창을 둘 페이지 주소' },
]

/** 「내 사이트에 붙이기」의 설치 도움(#637) — 설정 화면 밖의 문서. 새 탭에서 로그인 없이 열린다. */
export default function EmbedHelpPage() {
  useEffect(() => {
    const before = document.title
    document.title = `${TITLE} — Sandcorp Flow`
    return () => { document.title = before }
  }, [])

  return (
    <main className="mx-auto min-h-screen max-w-2xl space-y-6 bg-background p-4 text-foreground">
      <FlowMark />
      <h1 className="break-keep font-cond text-2xl font-semibold text-ink">{TITLE}</h1>
      <dl className="space-y-4">
        {PLACES.map((p) => (
          <div key={p.name} className="space-y-1 border-t border-border pt-3">
            <dt className="text-sm font-semibold">{p.name}</dt>
            <dd className="space-y-1.5 text-sm">
              <p className="break-keep">{p.value}</p>
              {p.code && <pre className="max-w-full whitespace-pre-wrap break-all rounded bg-muted p-3 text-xs leading-relaxed">{p.code}</pre>}
            </dd>
          </div>
        ))}
      </dl>
    </main>
  )
}
