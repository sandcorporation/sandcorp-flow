import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import {
  listSecrets, putSecret, deleteSecret, listAllowedDomains, addAllowedDomain, deleteAllowedDomain,
} from '../api'
import type { SecretItem, AllowedDomainItem } from '../api'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useRowBusy } from '../lib/useRowBusy'
import { useFocusNext } from '../lib/useFocusNext'
import LoadError from './LoadError'
import InfoTip from './InfoTip'
import { useAnnouncer } from '../lib/useAnnouncer'
import { ACTION_FAILED, LOAD_FAILED, failureMessage } from '../lib/failure'
import { SettingsFormsContext, useAnnounceForm, useClearOnOtherForm, useSettingsForms } from '../lib/settingsForms'

const hint = 'mt-1 text-xs text-muted-foreground'
const errorCls = 'mt-1 text-sm text-destructive'
const rowCls = 'flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-b-0'
/** 화면에 보일 문구. api.ts 가 사용자 문구로 바꿔 던진 Error 는 그 문구, HTTP·응답 없음 원문(`HTTP 500`·`Failed to fetch`)은 일반 문구(#474). */
const msg = (e: unknown) => failureMessage(e, ACTION_FAILED)
const loadMsg = (e: unknown) => failureMessage(e, LOAD_FAILED)

/** 설정 > 「비밀·허용 도메인」. 값은 쓰기 전용이라 입력 직후 상태에서 비우고, 목록엔 이름만 온다. */
export default function SecretsSection({ isAdmin }: { isAdmin: boolean }) {
  // 두 목록의 조회 실패는 하나의 LoadError 로 알린다(#495) — 같은 문구가 두 번 낭독되지 않고, 「다시 시도」는 실패한 쪽만 다시 받는다.
  // 오류는 목록마다 따로 든다(#541): 한쪽이 실패한 채 다른 쪽을 추가해 재조회가 성공하면 그쪽 오류만 지워지고, 못 받은 목록은 「없음」이 아니라 값 없음(undefined)이다.
  const [domains, setDomains] = useState<AllowedDomainItem[] | undefined>(undefined)
  const [secrets, setSecrets] = useState<SecretItem[] | undefined>(undefined)
  const [errors, setErrors] = useState({ domains: '', secrets: '' })
  const fetchDomains = useCallback(async () => {
    try { setDomains(await listAllowedDomains()); setErrors((x) => ({ ...x, domains: '' })) } catch (e) { setErrors((x) => ({ ...x, domains: loadMsg(e) })) }
  }, [])
  const fetchSecrets = useCallback(async () => {
    try { setSecrets(await listSecrets()); setErrors((x) => ({ ...x, secrets: '' })) } catch (e) { setErrors((x) => ({ ...x, secrets: loadMsg(e) })) }
  }, [])
  useEffect(() => { void fetchDomains(); void fetchSecrets() }, [fetchDomains, fetchSecrets])
  const retry = () => { if (errors.domains) void fetchDomains(); if (errors.secrets) void fetchSecrets() }
  const loadError = errors.domains || errors.secrets
  const outer = useContext(SettingsFormsContext)
  const own = useSettingsForms() // 설정 화면 밖에서 홀로 그릴 때만 쓴다
  return (
    <SettingsFormsContext.Provider value={outer ?? own}>
    <div className="space-y-8">
      {loadError && <LoadError message={loadError} onRetry={retry} />}
      <DomainsPart isAdmin={isAdmin} items={domains} reload={fetchDomains} />
      <SecretsPart isAdmin={isAdmin} items={secrets} reload={fetchSecrets} />
    </div>
    </SettingsFormsContext.Provider>
  )
}

function DomainsPart({ isAdmin, items, reload }: { isAdmin: boolean; items: AllowedDomainItem[] | undefined; reload: () => Promise<void> }) {
  const [pattern, setPattern] = useState('')
  const { isRowBusy, runRow } = useRowBusy()
  const [error, setError] = useState('')
  const patternRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLElement>(null)
  const focusNext = useFocusNext(isRowBusy) // 눌린 단추가 사라지거나 비활성이 된다(#678)
  const announce = useAnnounceForm()
  useClearOnOtherForm('domains', () => setError('')) // 비밀을 저장했다 — 앞 도메인 오류는 이제 사실이 아니다(#606)
  const { region: doneRegion, announce: say } = useAnnouncer() // 추가·삭제 성공은 목록만 바뀌어 말로 알린다(#682)

  const add = async (opener?: Element) => {
    announce('domains')
    setError('')
    try { const added = await addAllowedDomain(pattern.trim()); setPattern(''); say(`${added.pattern} 을(를) 허용했습니다.`); await reload() }
    catch (e) { setError(msg(e)) }
    focusNext({ target: () => patternRef.current, opener })
  }
  const remove = async (d: AllowedDomainItem) => {
    announce('domains')
    setError('')
    let target = (): HTMLElement | null | undefined => patternRef.current
    try { await deleteAllowedDomain(d.id); say(`${d.pattern} 허용을 지웠습니다.`); await reload() }
    catch (e) {
      setError(msg(e))
      target = () => rootRef.current?.querySelector<HTMLElement>(`[data-domain="${d.id}"]`)
    }
    focusNext({ row: d.id, target })
  }

  return (
    <section ref={rootRef} aria-label="허용 도메인" className="space-y-3">
      <h3 className="flex items-center gap-1 text-sm font-semibold">
        허용 도메인
        <InfoTip label="도메인 안내">외부 API 단계가 호출해도 되는 외부 주소입니다. 목록에 없는 도메인은 호출하지 않습니다.</InfoTip>
      </h3>
      {items === undefined ? null : items.length === 0
        ? <p className={hint}>등록된 도메인이 없습니다.</p>
        : <ul>{items.map(d => (
            <li key={d.id} className={rowCls}>
              <code className="min-w-0 flex-1 break-all text-sm">{d.pattern}</code>
              {isAdmin && <Button size="sm" variant="outline" data-domain={d.id} disabled={isRowBusy(d.id)} onClick={() => runRow(d.id, () => remove(d))} aria-label={`${d.pattern} 삭제`}>삭제</Button>}
            </li>
          ))}</ul>}
      {isAdmin ? (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Input ref={patternRef} aria-label="허용 도메인 패턴" className="w-full sm:w-72" value={pattern} placeholder="api.example.com"
              onChange={e => setPattern(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add() }} />
            <Button size="sm" onClick={e => add(e.currentTarget)} disabled={!pattern.trim()}>도메인 추가</Button>
          </div>
          <InfoTip label="도메인 적는 법">정확한 도메인(api.example.com) 또는 와일드카드 *.example.com(example.com의 하위 도메인 전부)를 쓸 수 있습니다. IP 주소는 넣을 수 없습니다.</InfoTip>
        </div>
      ) : <p className={hint}>도메인 추가·삭제는 관리자만 할 수 있습니다.</p>}
      {doneRegion}
      {error && <p role="alert" className={errorCls}>{error}</p>}
    </section>
  )
}

function SecretsPart({ isAdmin, items, reload }: { isAdmin: boolean; items: SecretItem[] | undefined; reload: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [newValue, setNewValue] = useState('')
  const { isRowBusy, runRow } = useRowBusy()
  const [confirming, setConfirming] = useState<string | null>(null)
  const rootRef = useRef<HTMLElement>(null)
  const focusNext = useFocusNext(isRowBusy)
  // 누른 단추가 사라지거나 비활성이 되는 동작 뒤 초점을 둘 곳(#678). `data-focus` 로 찾는다.
  const focusOn = (key: string, opts: { row?: string; opener?: Element } = {}) =>
    focusNext({ ...opts, target: () => rootRef.current?.querySelector<HTMLElement>(`[data-focus="${key}"]`) })
  const announce = useAnnounceForm()
  useClearOnOtherForm('secrets', () => setError('')) // 허용 도메인을 바꿨다 — 앞 비밀 오류는 이제 사실이 아니다(#606)
  const { region: doneRegion, announce: say } = useAnnouncer() // 저장·교체·삭제 성공은 목록만 바뀌어 말로 알린다(#658, #682)

  const save = async (opener: Element) => {
    announce('secrets')
    setError('')
    const v = value
    setValue('')  // 값은 보내는 즉시 상태에서 비운다(성공·실패 무관)
    try { await putSecret(name.trim(), v); setName(''); say('비밀을 저장했습니다.'); await reload() }
    catch (e) { setError(msg(e)) }
    focusOn('name', { opener })
  }
  const replace = async (n: string, opener: Element) => {
    announce('secrets')
    setError('')
    const v = newValue
    setNewValue('')
    let to = `edit:${n}`
    try { await putSecret(n, v); setEditing(null); say('비밀을 저장했습니다.'); await reload() }
    catch (e) { setError(msg(e)); to = `new:${n}` }
    focusOn(to, { row: n, opener })
  }
  const remove = async (n: string) => {
    announce('secrets')
    setError('')
    let to = 'name'
    try { await deleteSecret(n); setConfirming(null); say(`${n} 비밀을 지웠습니다.`); await reload() }
    catch (e) { setError(msg(e)); setConfirming(null); to = `delete:${n}` }
    focusOn(to, { row: n })
  }

  return (
    <section ref={rootRef} aria-label="비밀" className="space-y-3 border-t border-border pt-6">
      <h3 className="flex items-center gap-1 text-sm font-semibold">
        비밀
        <InfoTip label="비밀 안내">API 키·토큰 같은 값을 이름으로 저장합니다. 흐름에서는 <code>{'{{secret.이름}}'}</code> 으로 쓰고, 저장한 값은 다시 볼 수 없습니다.</InfoTip>
      </h3>
      {items === undefined ? null : items.length === 0
        ? <p className={hint}>등록된 비밀이 없습니다.</p>
        : <ul>{items.map(s => (
            <li key={s.name} className={rowCls}>
              <code className="min-w-0 flex-1 break-all text-sm">{s.name}</code>
              {isAdmin && editing !== s.name && confirming !== s.name && (
                <>
                  <Button size="sm" variant="outline" aria-label={`${s.name} 값 바꾸기`} data-focus={`edit:${s.name}`}
                    onClick={() => { setEditing(s.name); setNewValue(''); setError(''); focusOn(`new:${s.name}`) }}>값 바꾸기</Button>
                  <Button size="sm" variant="outline" aria-label={`${s.name} 삭제`} data-focus={`delete:${s.name}`}
                    onClick={() => { setConfirming(s.name); focusOn(`confirm:${s.name}`) }}>삭제</Button>
                </>
              )}
              {isAdmin && editing === s.name && (
                <div className="flex w-full flex-wrap items-center gap-2">
                  <Input type="password" autoComplete="new-password" aria-label={`${s.name} 새 값`} data-focus={`new:${s.name}`} className="w-full sm:w-64"
                    value={newValue} onChange={e => setNewValue(e.target.value)} />
                  <Button size="sm" onClick={e => { const button = e.currentTarget; void runRow(s.name, () => replace(s.name, button)) }} disabled={!newValue || isRowBusy(s.name)}>교체</Button>
                  <Button size="sm" variant="outline" disabled={isRowBusy(s.name)} onClick={() => { setEditing(null); setNewValue(''); focusOn(`edit:${s.name}`) }}>취소</Button>
                </div>
              )}
              {isAdmin && confirming === s.name && (
                <div className="flex w-full flex-wrap items-center gap-2">
                  <span id={`secret-warn-${s.name}`} className="text-sm">{s.name} 을(를) 지울까요? 이 비밀을 쓰는 흐름은 오류가 납니다.</span>
                  <Button size="sm" variant="destructive" data-focus={`confirm:${s.name}`} aria-describedby={`secret-warn-${s.name}`} disabled={isRowBusy(s.name)} onClick={() => runRow(s.name, () => remove(s.name))}>삭제 확인</Button>
                  <Button size="sm" variant="outline" disabled={isRowBusy(s.name)} onClick={() => { setConfirming(null); focusOn(`delete:${s.name}`) }}>취소</Button>
                </div>
              )}
            </li>
          ))}</ul>}
      {isAdmin ? (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="비밀 이름" data-focus="name" className="w-full sm:w-48" value={name} placeholder="CRM_TOKEN"
              autoComplete="off" onChange={e => setName(e.target.value)} />
            <Input type="password" autoComplete="new-password" aria-label="비밀 값" className="w-full sm:w-64" value={value}
              placeholder="값 (8자 이상)" onChange={e => setValue(e.target.value)} />
            <Button size="sm" onClick={e => save(e.currentTarget)} disabled={!name.trim() || !value}>비밀 저장</Button>
          </div>
          <InfoTip label="규칙 안내">이름은 영문·숫자·밑줄(_), 첫 글자는 숫자가 아니어야 하며 64자까지입니다. 같은 이름으로 저장하면 값이 교체됩니다.</InfoTip>
        </div>
      ) : <p className={hint}>비밀 추가·교체·삭제는 관리자만 할 수 있습니다.</p>}
      {doneRegion}
      {error && <p role="alert" className={errorCls}>{error}</p>}
    </section>
  )
}
