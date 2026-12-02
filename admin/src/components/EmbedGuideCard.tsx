import { useState, useEffect, useRef } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import type { FlowOut } from '../generated/model'
import { Button } from '@/components/ui/button'
import EmbedOriginsField from './EmbedOriginsField'
import CopyFailed from './CopyFailed'
import CopiedStatus from './CopiedStatus'
import InfoTip from './InfoTip'
import { copyText, selectContents } from '../lib/clipboard'

// 운영에서 쓰는 방식(docs/deployment.md 의 바깥 사이트 주소 표)과 같은 iframe 문자열. 비밀은 없다.
export function buildIframeCode(origin: string, slug: string): string {
  return iframeFor(`${origin}/chatbot/${slug}/`)
}

function iframeFor(src: string): string {
  return `<iframe title="채팅 상담" src="${src}" width="400" height="600" style="border:none" allow="microphone"></iframe>`
}

/** 흐름의 키 주소(``/chatbot/<slug>/<key>/``, 서버가 준 ``embed_path``)로 붙일 iframe 코드. */
export function buildKeyIframeCode(origin: string, embedPath: string): string {
  return iframeFor(`${origin}${embedPath}`)
}

const hint = 'mt-1 text-xs text-muted-foreground'
// 코드는 가로 스크롤 없이 줄을 바꿔 전부 보인다(#637). 복사는 문자열 그대로라 줄바꿈이 섞이지 않는다.
const codeBox = 'max-w-full whitespace-pre-wrap break-all rounded bg-muted p-3 text-xs leading-relaxed'

type Props = {
  origin: string
  slug: string
  isAdmin: boolean
  /** 흐름 목록 — 임베드를 켠 흐름의 키 주소 코드를 보인다(#247). 없으면 그 칸을 그리지 않는다. */
  flows?: FlowOut[]
  /** 테넌트 허용 사이트(#248) — 기본 흐름 주소와 자기 목록이 없는 흐름에 쓴다. 없으면 그 칸을 그리지 않는다. */
  embedOrigins?: string[]
  /** 테넌트 목록 저장(정규화된 목록을 돌려준다). */
  onSaveOrigins?: (origins: string[]) => Promise<string[]>
}

// 「내 사이트에 붙이기」 — slug 기반 위젯 embed 코드 복사·미리보기. 읽기 전용 안내라 Member도 볼 수 있다.
export default function EmbedGuideCard({ origin, slug, isAdmin, flows, embedOrigins, onSaveOrigins }: Props) {
  const inRouter = useInRouterContext()
  const [copied, setCopied] = useState<string>('')
  const embedded = (flows ?? []).filter((f) => f.embed_enabled && !f.is_public && f.embed_path)
  const publicUrl = slug ? `${origin}/chatbot/${slug}/` : ''
  const code = slug ? buildIframeCode(origin, slug) : ''

  // 실패한 복사. 임베드 코드는 이미 보이는 칸을, URL·흐름 코드는 알림 아래에 꺼낸 칸을 선택한다.
  const [failed, setFailed] = useState<{ which: string; text: string } | null>(null)
  const codeRef = useRef<HTMLPreElement>(null)
  const fallbackRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    if (failed) selectContents(failed.which === 'iframe' ? codeRef.current : fallbackRef.current)
  }, [failed])

  const copy = async (text: string, which: string) => {
    setFailed(null)
    if (!(await copyText(text))) {
      setCopied('')
      setFailed({ which, text })
      return
    }
    setCopied(which)
    setTimeout(() => setCopied(''), 2000)
  }

  const failure = failed && (
    <div className="space-y-1">
      <CopyFailed />
      {failed.which !== 'iframe' && (
        <pre ref={fallbackRef} tabIndex={0} className={codeBox}>{failed.text}</pre>
      )}
    </div>
  )
  const topFailed = failed?.which === 'iframe' || failed?.which === 'url'

  return (
    <section aria-label="내 사이트에 붙이기" className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">내 사이트에 붙이기</h3>
        <InfoTip label="붙이는 법">아래 코드를 내 사이트 HTML의 원하는 자리에 붙여 넣으면 공개 챗봇이 뜹니다. 이 코드는 기본 흐름을 엽니다 — 기본 흐름은 「흐름」 화면에서 바꿀 수 있어요. 입력창의 공개 주소 기준이니, 바꿨다면 먼저 공개 주소를 저장하세요.</InfoTip>
        <a href="/admin-ui/help/embed" target="_blank" rel="noopener noreferrer"
          className="ml-auto text-sm text-primary underline-offset-4 hover:underline">설치 도움 ↗</a>
      </div>
      {slug ? (
        <>
          <h4 id="embed-default-flow" className="text-sm font-semibold">기본 흐름</h4>
          <pre ref={codeRef} data-testid="embed-code" tabIndex={0} aria-labelledby="embed-default-flow" role="region" className={codeBox}>{code}</pre>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" type="button" onClick={() => copy(code, 'iframe')}>
              {copied === 'iframe' ? '✓ 복사됨' : '사이트에 붙이기 코드 복사'}
            </Button>
            <Button size="sm" variant="outline" type="button" onClick={() => copy(publicUrl, 'url')}>
              {copied === 'url' ? '✓ 복사됨' : '주소 복사'}
            </Button>
            <a href={publicUrl} target="_blank" rel="noopener noreferrer"
              className="text-sm text-primary underline-offset-4 hover:underline">미리보기 열기 ↗</a>
          </div>
          <CopiedStatus copied={copied !== ''} />
          {topFailed && failure}
          <p className={`${hint} flex items-center gap-1`}>
            <InfoTip label="손님 신원 확인 안내">손님 신원 확인을 쓴다면 확인 값은 내 서버에서 만들어 주세요 — 비밀 키를 브라우저 코드에 넣지 마세요.</InfoTip>
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {isAdmin
            ? '공개 주소가 아직 없어요. 위에서 공개 주소를 먼저 정하고 저장하면 여기에 붙일 코드가 나타납니다.'
            : '공개 주소가 아직 없어요. 관리자가 공개 주소를 정하면 여기에 붙일 코드가 나타납니다.'}
        </p>
      )}
      {flows && (
        <div className="space-y-2 border-t border-border pt-3">
          <h4 className="text-sm font-semibold">추가 흐름</h4>
          {embedded.length === 0 ? (
            <p className={hint}>추가 흐름 없음</p>
          ) : (
            <ul className="space-y-2">
              {embedded.map((f) => (
                <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 break-words font-medium">{f.name}</span>
                  <Button size="sm" variant="outline" type="button" aria-label={`${f.name} 코드 복사`}
                    onClick={() => copy(buildKeyIframeCode(origin, f.embed_path!), f.id)}>{copied === f.id ? '✓ 복사됨' : '코드 복사'}</Button>
                </li>
              ))}
            </ul>
          )}
          {!topFailed && failure}
          {inRouter
            ? <Link to="/tenant/flows" className="text-sm text-primary underline-offset-4 hover:underline">흐름 목록으로 ›</Link>
            : <a href="/tenant/flows" className="text-sm text-primary underline-offset-4 hover:underline">흐름 목록으로 ›</a>}
        </div>
      )}
      {embedOrigins && onSaveOrigins && (
        <div className="border-t border-border pt-3">
          <EmbedOriginsField origins={embedOrigins} canManage={isAdmin} onSave={onSaveOrigins}
            emptyHint="비어 있음 — 어디서나 허용" />
        </div>
      )}
    </section>
  )
}
