import { useRef, useState, FormEvent } from 'react'
import { formatDate } from '@/lib/dateFormat'
import { listTenants, createTenant, suspendTenant, reactivateTenant, deleteTenant, operatorAdminInvite } from '../api'
import type { TenantOut } from '../generated/model'
import { tenantMarkIfNeeded, duplicateNames } from '@/lib/tenantMark'
import { useLoad } from '@/lib/useLoad'
import { runAction } from '@/lib/failure'
import LoadError from '@/components/LoadError'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { useRowBusy } from '../lib/useRowBusy'
import { useAnnouncer } from '../lib/useAnnouncer'
import { useConfirm } from '@/components/ConfirmDialog'
import { focusSettled } from '@/lib/focus'
import { useFocusNext } from '@/lib/useFocusNext'

type AdminInvite = { id: string; name: string; url: string }
type CreatedKey = { name: string; key: string; inviteUrl: string }

/** 되살리기 확인창의 사유 칸 — 값은 칸이 들고 있다가 바깥(ref)에 알린다. 비어도 된다. */
function ReasonField({ onChange }: { onChange: (v: string) => void }) {
  const [v, setV] = useState('')
  return (
    <div className="space-y-1">
      <label htmlFor="reactivate-reason" className="text-xs font-medium text-foreground">사유 (선택)</label>
      <Input id="reactivate-reason" value={v} maxLength={500} onChange={(e) => { setV(e.target.value); onChange(e.target.value) }} />
    </div>
  )
}

// Operator 대시보드 콘텐츠(테넌트 생성 + 목록). 셸(헤더/로그아웃)은 DashboardLayout이 제공.
export default function OperatorTenants() {
  // 실패를 빈 표로 보이지 않는다(#412).
  const list = useLoad<TenantOut[]>(listTenants, [])
  const tenants = list.data ?? []
  const [newName, setNewName] = useState('')
  const [createdKey, setCreatedKey] = useState<CreatedKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [ownerlessOnly, setOwnerlessOnly] = useState(false)
  const [invite, setInvite] = useState<AdminInvite | null>(null)
  const [error, setError] = useState('')
  const { isRowBusy, runRow } = useRowBusy()
  const { confirm, dialog } = useConfirm()
  const listHeadRef = useRef<HTMLHeadingElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const focusNext = useFocusNext(isRowBusy)
  const nameRef = useRef<HTMLInputElement>(null)
  const createdRef = useRef<HTMLDivElement>(null)
  const inviteRef = useRef<HTMLDivElement>(null)

  const load = list.reload

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) return
    setNotice('')
    const opener = document.activeElement // Enter 면 아직 살아 있는 입력칸, 단추면 「추가」(#684)
    const r = await runAction(() => createTenant(newName.trim()), setError, { fallback: '조직을 만들지 못했습니다. 다시 시도하세요.', setBusy: setLoading })
    if (!r.ok) { focusNext({ target: () => nameRef.current }); return } // 「추가」는 요청 동안 비활성이었다(#659)
    setCreatedKey({ name: r.value.name, key: r.value.tenant_key, inviteUrl: r.value.admin_invite_url })
    setNewName('')
    setNotice(`「${r.value.name}」 조직을 추가했습니다. 키와 첫 관리자 링크는 한 번만 보입니다.`)
    focusNext({ target: () => createdRef.current, opener }) // 한 번만 보이는 키 안내로
    await load()
  }

  const handleInvite = async (t: TenantOut) => {
    const r = await runAction(() => operatorAdminInvite(t.id), setError, { fallback: `${label(t)} 초대 링크를 만들지 못했습니다. 다시 시도하세요.` })
    if (r.ok) {
      setInvite({ id: t.id, name: t.name, url: r.value.url })
      say(`${label(t)}의 관리자 초대 링크를 만들었습니다. 한 번만 보입니다.`)
    }
    return r.ok
  }
  // 그 행이 잠겼거나 단추가 사라졌으면(정지) 목록 제목이 받는다(#680).
  const inviteButton = (id: string) => () => {
    const button = document.querySelector<HTMLButtonElement>(`[data-invite="${id}"]`)
    return button && !button.disabled ? button : listHeadRef.current
  }
  // 요청 동안 단추가 비활성이다(#659) — 만들었으면 새 링크 안내로, 거절되면 그 단추로.
  const makeInvite = async (t: TenantOut) => {
    const pressed = document.activeElement as HTMLElement | null
    let made = false
    await runRow(t.id, async () => { made = !!(await handleInvite(t)) })
    focusNext({ row: t.id, target: () => (made ? inviteRef.current : pressed) })
  }
  const ownerless = (t: TenantOut) => t.is_active && t.active_admin_count === 0
  const ownerlessCount = tenants.filter(ownerless).length
  const shown = ownerlessOnly ? tenants.filter(ownerless) : tenants

  const dup = duplicateNames(tenants.map((t) => t.name))
  const markOf = (t: TenantOut) => tenantMarkIfNeeded({ id: t.id, name: t.name, slug: t.slug }, dup)
  const label = (t: TenantOut) => `「${t.name}」${markOf(t) ? `(${markOf(t)})` : ''} 조직`
  // 확인은 행 잠금(runRow) 밖에서 받는다 — 잠긴(disabled) 단추로는 취소 뒤 초점이 돌아갈 수 없다(#542).
  const handleSuspend = async (t: TenantOut) => {
    const r = await runAction(() => suspendTenant(t.id), setError, { fallback: `${label(t)}을 정지하지 못했습니다. 다시 시도하세요.` })
    if (r.ok) { setNotice(''); say(`${label(t)}을 정지했습니다.`); await load(); focusSettled(listHeadRef.current, null) }
  }
  // 정지된 조직 되살리기(#555): 사유를 적는 확인 단계를 거치고, 끝나면 알린 뒤 초점이 그 행으로 돌아온다(누른 단추는 사라진다).
  const reasonRef = useRef('')
  const [notice, setNotice] = useState('')
  const { region: doneRegion, announce: say } = useAnnouncer() // 삭제·정지·초대 링크는 화면만 바뀐다 — 말로 알린다(#682, #684)
  const handleReactivate = async (t: TenantOut) => {
    setNotice('')
    const r = await runAction(() => reactivateTenant(t.id, reasonRef.current.trim()), setError, { fallback: `${label(t)}을 되살리지 못했습니다. 다시 시도하세요.` })
    await load() // 정지 안 된 조직(409)이어도 목록은 실제 상태로 맞춘다
    if (r.ok) setNotice(`「${t.name}」 조직을 되살렸습니다.`)
    // 누른 「되살리기」는 사라졌다 — 초점이 body 로 빠졌거나 그 행에 남아 있을 때만 옮긴다(그 사이 사용자가 옮긴 초점은 두고). 실패면 오류 알림으로.
    const row = document.getElementById(`tenant-row-${t.id}`)
    focusSettled(r.ok ? row : errorRef.current, row)
  }
  const askReactivate = (t: TenantOut) => async (e: { currentTarget: HTMLElement }) => {
    reasonRef.current = ''
    const ok = await confirm(e.currentTarget, {
      title: `${t.name} 되살리기`, message: `${label(t)}을 되살릴까요? 다시 로그인할 수 있게 됩니다.`, confirmLabel: '되살리기', danger: false,
      body: <ReasonField onChange={(v) => { reasonRef.current = v }} />,
    })
    if (ok) void runRow(t.id, () => handleReactivate(t))
  }
  const handleDelete = async (t: TenantOut) => {
    const r = await runAction(() => deleteTenant(t.id), setError, { fallback: `${label(t)}을 삭제하지 못했습니다. 다시 시도하세요.` })
    if (r.ok) { setNotice(''); say(`${label(t)}을 삭제했습니다.`); await load(); focusSettled(listHeadRef.current, null) }
  }
  const askThen = (t: TenantOut, spec: { title: string; message: string; confirmLabel: string }, act: () => Promise<void>) => async (e: { currentTarget: HTMLElement }) => {
    const opener = e.currentTarget as HTMLElement
    if (!(await confirm(opener, spec))) return
    await runRow(t.id, act)
    focusNext({ row: t.id, target: () => opener }) // 거절되면 누른 단추로(#659). 끝난 동작은 목록 제목에 이미 있다
  }

  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-lg font-semibold">조직</h1>
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive focus:outline-none">{error}</p>}
      {doneRegion}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {createdKey && (
        <Card ref={createdRef} tabIndex={-1} data-testid="created-key" className="border-primary bg-primary/15">
          <CardContent className="space-y-1 pt-5 text-sm">
            <p><strong>{createdKey.name}</strong> 생성 완료. (1회만 표시됩니다)</p>
            <p>TENANT_KEY: <code className="rounded bg-muted px-1 py-0.5 text-xs">{createdKey.key}</code></p>
            <p>첫 관리자 초대 링크(7일·1회용 — 고객에게 직접 전달): <code className="break-all rounded bg-muted px-1 py-0.5 text-xs">{createdKey.inviteUrl}</code></p>
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => { setCreatedKey(null); focusNext({ target: () => nameRef.current }) }}>✕ 닫기</Button>
          </CardContent>
        </Card>
      )}

      {invite && (
        <Card ref={inviteRef} tabIndex={-1} data-testid="admin-invite" className="border-primary bg-primary/15">
          <CardContent className="space-y-1 pt-5 text-sm">
            <p><strong>{invite.name}</strong> 관리자 초대 링크(7일·1회용 — 고객에게 직접 전달, 1회만 표시됩니다)</p>
            <p><code className="break-all rounded bg-muted px-1 py-0.5 text-xs">{invite.url}</code></p>
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => { const id = invite.id; setInvite(null); focusNext({ target: inviteButton(id) }) }}>✕ 닫기</Button>
          </CardContent>
        </Card>
      )}

      <div className="space-y-2">
        <h2 className="text-sm font-semibold">새 조직 추가</h2>
        <form onSubmit={handleCreate} className="flex gap-2">
          <Input ref={nameRef} aria-label="조직 이름" className="flex-1" placeholder="조직 이름" value={newName} onChange={e => setNewName(e.target.value)} />
          <Button type="submit" disabled={loading}>추가</Button>
        </form>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 ref={listHeadRef} tabIndex={-1} className="text-sm font-semibold outline-none">조직 목록</h2>
          <Button size="sm" variant={ownerlessOnly ? 'default' : 'outline'} onClick={() => setOwnerlessOnly(v => !v)}>
            주인 없음만 보기 ({ownerlessCount})
          </Button>
        </div>
        {list.error && <LoadError message={list.error} onRetry={list.reload} />}
        <Table>
          <TableHeader>
            <TableRow><TableHead>이름</TableHead><TableHead>상태</TableHead><TableHead className="hidden sm:table-cell">생성일</TableHead><TableHead>작업</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {shown.map(t => (
              <TableRow key={t.id} id={`tenant-row-${t.id}`} tabIndex={-1} className="outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <TableCell className="max-w-[9rem] break-words whitespace-normal sm:max-w-none">
                  {t.name}
                  {markOf(t) && <span className="block text-xs text-muted-foreground">{markOf(t)}</span>}
                </TableCell>
                <TableCell><Badge className="whitespace-nowrap" variant={t.is_active ? 'success' : 'destructive'}>{t.is_active ? '활성' : '정지'}</Badge>
                  {ownerless(t) && <Badge variant="warning" className="mt-1 whitespace-nowrap sm:ml-1 sm:mt-0">주인 없음</Badge>}
                </TableCell>
                <TableCell className="hidden sm:table-cell">{formatDate(t.created_at) || '-'}</TableCell>
                <TableCell className="space-x-1 space-y-1">
                  {t.is_active && <Button size="sm" variant="outline" disabled={isRowBusy(t.id)} aria-label={`${t.name} 관리자 초대 링크 만들기`} data-invite={t.id} onClick={() => void makeInvite(t)}>관리자 초대 링크 만들기</Button>}
                  {t.is_active && <Button size="sm" variant="destructive" disabled={isRowBusy(t.id)} aria-label={`${t.name} 정지`} onClick={askThen(t, { title: `${t.name} 정지`, message: `${label(t)}을 정지할까요? 정지하면 그 조직의 관리자와 손님이 쓸 수 없습니다.`, confirmLabel: '정지' }, () => handleSuspend(t))}>정지</Button>}
                  {!t.is_active && <Button size="sm" variant="outline" disabled={isRowBusy(t.id)} aria-label={`${t.name} 되살리기`} onClick={askReactivate(t)}>되살리기</Button>}
                  <Button size="sm" variant="destructive" disabled={isRowBusy(t.id)} aria-label={`${t.name} 삭제`} onClick={askThen(t, { title: `${t.name} 삭제`, message: `${label(t)}을 삭제할까요? 되돌릴 수 없습니다.`, confirmLabel: '삭제' }, () => handleDelete(t))}>삭제</Button>
                </TableCell>
              </TableRow>
            ))}
            {list.loading && (
              <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">불러오는 중...</TableCell></TableRow>
            )}
            {list.data && shown.length === 0 && (
              <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">조직이 없습니다</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {dialog}
    </div>
  )
}
