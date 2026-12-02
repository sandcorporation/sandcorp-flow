import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { failureMessage } from '../lib/failure'
import { focusSettled } from '../lib/focus'
import { ACCOUNT_URL, createOrganization, memberLoginUrl, memberTenants } from '../api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import InfoTip from '../components/InfoTip'

// 속한 조직이 없는 사람(?onboarding=1)이 조직을 만든다(#41). 콜백이 심은 member_ticket 쿠키(경로 /api/auth/member)로
// 서버가 사용자를 알고, 만들면 그 사람이 첫 관리자가 되어 바로 조직 화면으로 들어간다.

// 한글 음절을 로마자로(국어의 로마자 표기법을 단순화) — 공개 주소 후보에 한글이 그대로 들어가지 않게(#578).
const INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h']
const MEDIAL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i']
const FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'p', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't']
export function romanize(text: string): string {
  return Array.from(text.normalize('NFC')).map((ch) => {
    const code = ch.charCodeAt(0) - 0xac00
    if (code < 0 || code > 11171) return ch
    return INITIAL[Math.floor(code / 588)] + MEDIAL[Math.floor((code % 588) / 28)] + FINAL[code % 28]
  }).join('')
}

// 이름에서 공개 주소 후보를 만든다 — 한글은 로마자로 옮기고, 서버 규칙(영문·숫자·단일 하이픈)에 맞게 접는다. 직접 쓰는 한글 주소(허용 문자)는 칸에서 그대로 된다.
export function suggestSlug(name: string): string {
  return romanize(name)
    .toLowerCase() // 영문 대문자는 소문자로(「Minsu-Shop」→「minsu-shop」, #608)
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 63)
}

/** `intro`·`submitLabel`·`loginHref`은 「이 흐름으로 가입」 옮기기 화면(#42)이 바꿔 쓴다. `onCreated`가 끝날 때까지 「만드는 중」. */
export default function TenantOnboarding({ onCreated, intro, submitLabel = '조직 만들기', loginHref = memberLoginUrl() }: {
  onCreated: (who: string) => void | Promise<void>
  intro?: (who: string) => ReactNode
  submitLabel?: string
  loginHref?: string
}) {
  const [who, setWho] = useState('')
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [busy, setBusy] = useState(false)
  const slugRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  // 시작 화면은 조직 이름 칸에서 시작한다(#571) — 이미 다른 곳에 초점이 있으면 두고.
  useEffect(() => { focusSettled(nameRef.current, null) }, [])

  useEffect(() => {
    memberTenants()
      .then((d) => setWho(d.name || d.email || ''))
      .catch(() => setExpired(true))
  }, [])

  const onName = (v: string) => {
    setName(v)
    if (!slugTouched) setSlug(suggestSlug(v))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return // 처리 중 단추는 disabled 가 아니라 aria-disabled — 초점이 body 로 빠지지 않게(#495)
    setError('')
    setBusy(true)
    try {
      await createOrganization(name.trim(), slug.trim())
      await onCreated(who)
    } catch (err) {
      // OnboardingError(reason='expired')는 표가 만료된 경우다.
      if ((err as { reason?: string }).reason === 'expired') setExpired(true)
      else setError(failureMessage(err, '조직을 만들지 못했습니다. 연결을 확인하고 다시 시도하세요.')) // 서버 문구는 OnboardingError 가 담고, 응답 없음·5xx 는 일반 문구
    } finally {
      setBusy(false)
    }
    // 실패 뒤 초점은 「공개 주소」 칸 — 오류가 거기에 이어져 읽힌다(성공하면 화면이 바뀌어 칸이 없다).
    focusSettled(slugRef.current, formRef.current)
  }

  if (expired) {
    return (
      <div className="space-y-3 text-sm leading-relaxed" data-testid="tenant-onboarding">
        <p role="alert" className="text-destructive">로그인이 만료되었습니다. 다시 로그인하세요.</p>
        <Button asChild className="w-full"><a href={loginHref}>sandcorp 계정으로 로그인</a></Button>
      </div>
    )
  }

  return (
    <form ref={formRef} className="space-y-4 text-sm leading-relaxed" data-testid="tenant-onboarding" onSubmit={submit}>
      {intro ? intro(who) : (
        <p className="flex items-center gap-1 text-muted-foreground">
          {who ? `${who}님, ` : ''}아직 속한 조직이 없습니다.
          <InfoTip label="팀에 합류하려면">이미 쓰고 있는 팀이 있다면 관리자에게 초대 링크를 받아 합류하세요.</InfoTip>
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor="org-name">조직 이름</Label>
        <Input id="org-name" ref={nameRef} value={name} maxLength={255} required autoComplete="organization"
          onChange={(e) => onName(e.target.value)} placeholder="예: 모래상회" />
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="org-slug">공개 주소</Label>
          <InfoTip label="챗봇 주소 안내">손님이 챗봇을 여는 주소입니다. 한글·영문·숫자와 하이픈(-)을 쓸 수 있어요.</InfoTip>
        </div>
        <div className="flex min-w-0 items-center rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring">
          <span className="shrink-0 pl-3 text-xs text-muted-foreground">/chatbot/</span>
          <input id="org-slug" ref={slugRef} value={slug} maxLength={63} required
            aria-invalid={error ? true : undefined} aria-describedby={error ? 'org-error' : undefined}
            className="min-w-0 flex-1 bg-transparent px-1 py-2 text-sm outline-none"
            onChange={(e) => { setSlugTouched(true); setSlug(e.target.value) }} placeholder="morae" />
        </div>
      </div>
      {error && <p id="org-error" role="alert" className="text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={!name.trim() || !slug.trim()} aria-disabled={busy || undefined}>
        {busy ? '만드는 중…' : submitLabel}
      </Button>
      {ACCOUNT_URL && (
        <a className="inline-block text-foreground underline decoration-primary decoration-2 underline-offset-4" href={ACCOUNT_URL} target="_blank" rel="noreferrer">
          내 계정
        </a>
      )}
    </form>
  )
}
