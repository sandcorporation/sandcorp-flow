import { useState, useRef, useEffect } from 'react'
import { appsFlowsApiFlowsSetDefault, appsFlowsApiFlowsSetEmbed, appsFlowsApiFlowsSetEmbedOrigins } from '../generated/endpoints/flows/flows'
import type { FlowOut } from '../generated/model'
import { HttpError } from '../mutator'
import { buildKeyIframeCode } from './EmbedGuideCard'
import EmbedOriginsField from './EmbedOriginsField'
import CopyFailed from './CopyFailed'
import CopiedStatus from './CopiedStatus'
import { copyText, selectContents } from '../lib/clipboard'
import { focusSettled } from '../lib/focus'
import { Button } from './ui/button'
import InfoTip from './InfoTip'

const hint = 'text-xs text-muted-foreground'

type Props = {
  flow: FlowOut
  /** 배포 중인 버전이 있는가(편집기에서는 방금 배포한 것까지 반영한 값). */
  deployed: boolean
  /** 켬/끔·기본 흐름 바꾸기 권한(flow.deploy, Admin). 코드 복사·미리보기는 권한과 상관없다. */
  canManage: boolean
  origin: string
  onChange: (flow: FlowOut) => void
}

/**
 * 흐름 하나의 「임베드」 패널 — 켬/끔 · iframe 코드 복사 · 미리보기 · 「기본 흐름으로」(#247, ADR-0034).
 * 흐름 목록 행과 편집기 머리가 같이 쓴다. 허용 사이트 칸(#248)은 이 흐름의 키 주소에만 쓰이고, 비면 테넌트 목록을 따른다.
 */
export default function FlowEmbedPanel({ flow, deployed, canManage, origin, onChange }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const codeRef = useRef<HTMLPreElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLInputElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  // 동작 결과 알림. n 이 바뀔 때마다 초점을 둔다(#475) — 켜기/끄기는 그 칸에 그대로, 기본 흐름으로(단추가 사라짐)는 알림에.
  const [notice, setNotice] = useState<{ text: string; n: number; focus: 'toggle' | 'notice' | HTMLElement } | null>(null)
  useEffect(() => {
    if (!notice) return
    const f = notice.focus
    focusSettled(f === 'toggle' ? toggleRef.current : f === 'notice' ? noticeRef.current : f, panelRef.current)
  }, [notice])
  const open = flow.embed_enabled || flow.is_public // 기본 흐름은 꺼도 자기 키 주소로 열려 있다
  const code = flow.embed_path ? buildKeyIframeCode(origin, flow.embed_path) : ''
  const toggleDisabled = !canManage || busy || (!deployed && !flow.embed_enabled)

  const run = async (call: () => Promise<{ data: unknown }>, fallback: string, done: (next: FlowOut) => string, focus: 'toggle' | 'notice') => {
    const pressed = document.activeElement instanceof HTMLElement && panelRef.current?.contains(document.activeElement) ? document.activeElement : null
    setBusy(true)
    setError('')
    try {
      const next = (await call()).data as FlowOut
      onChange(next)
      setNotice((cur) => ({ text: done(next), n: (cur?.n ?? 0) + 1, focus }))
    } catch (err) {
      const body = err instanceof HttpError ? (err.body as { detail?: string } | undefined) : undefined
      setError(body?.detail ?? fallback)
      setNotice((cur) => ({ text: '', n: (cur?.n ?? 0) + 1, focus: pressed ?? 'toggle' })) // 실패해도 눌렀던 칸으로 돌아온다
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    setCopyFailed(false)
    if (!(await copyText(code))) {
      setCopied(false)
      setCopyFailed(true)
      selectContents(codeRef.current)
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section ref={panelRef} aria-label={`${flow.name} 사이트에 붙이기`} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3 text-left">
      {flow.is_public ? (
        // 기본 흐름은 꺼도 열려 있다 — 켬/끔 체크박스(꺼진 채 코드가 보이는 모순)를 보이지 않고 값으로 알린다(#545)
        <p className="flex items-center gap-1 text-sm">
          <span className="font-medium">기본 흐름 — 늘 열림</span>
          <InfoTip label="기본 흐름 설명">기본 주소와 이 키 주소 모두로 열립니다. 사이트에 붙이기를 꺼도 닫히지 않습니다.</InfoTip>
        </p>
      ) : (
        <label className={`flex items-center gap-2 text-sm ${toggleDisabled ? 'opacity-60' : 'cursor-pointer'}`}>
          <input ref={toggleRef} type="checkbox" className="h-4 w-4 rounded border-input" aria-label="사이트에 붙이기 켜기" checked={flow.embed_enabled} disabled={toggleDisabled}
            onChange={(e) => run(() => appsFlowsApiFlowsSetEmbed(flow.id, { enabled: e.target.checked }), '사이트에 붙이기를 바꾸지 못했습니다.', (next) => (next.embed_enabled ? '사이트에 붙이기를 켰습니다. 아래 코드를 복사해 붙이세요.' : '사이트에 붙이기를 껐습니다.'), 'toggle')} />
          사이트에 붙이기 켜기
        </label>
      )}
      {!flow.is_public && !deployed && !flow.embed_enabled && <p className={hint}>아직 배포한 버전이 없어 켤 수 없습니다. 먼저 배포하세요.</p>}
      {open && code ? (
        <>
          <pre ref={codeRef} data-testid="flow-embed-code" tabIndex={0} className="max-w-full overflow-x-auto rounded bg-muted p-2 text-xs leading-relaxed">{code}</pre>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" type="button" onClick={copy}>{copied ? '✓ 복사됨' : '코드 복사'}</Button>
            <a href={`${origin}${flow.embed_path}`} target="_blank" rel="noopener noreferrer"
              className="text-sm text-primary underline-offset-4 hover:underline">미리보기 열기 ↗</a>
          </div>
          <CopiedStatus copied={copied} />
          {copyFailed && <CopyFailed />}
        </>
      ) : null}
      <EmbedOriginsField origins={flow.embed_origins ?? []} canManage={canManage} emptyHint="비어 있음 — 조직 목록을 따름(설정 > 공개 주소·보안)."
        onSave={async (origins) => {
          const next = (await appsFlowsApiFlowsSetEmbedOrigins(flow.id, { origins })).data as FlowOut // failure-ok: EmbedOriginsField 의 save 가 catch 해 칸 안에 보인다
          onChange(next)
          return next.embed_origins ?? []
        }} />
      {canManage && !flow.is_public && (
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" type="button" disabled={busy || !deployed}
            onClick={() => run(() => appsFlowsApiFlowsSetDefault(flow.id), '기본 흐름을 바꾸지 못했습니다.', () => '기본 흐름으로 바꿨습니다.', 'notice')}>기본 흐름으로</Button>
          <InfoTip label="전환 안내">위젯 기본 주소가 이 흐름으로 돕니다. 지금의 기본 흐름은 해제됩니다. 열려 있던 대화는 끊기지 않습니다.</InfoTip>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <p ref={noticeRef} tabIndex={-1} role="status" className="text-xs text-muted-foreground empty:hidden">{notice?.text}</p>
    </section>
  )
}
