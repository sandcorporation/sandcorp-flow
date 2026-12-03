import { useState, useEffect, useRef, FormEvent } from 'react'
import { listMembers, listInvites, createInvite, revokeInvite, changeMemberRole, deactivateMember, memberMe } from '../api'
import { HttpError } from '../mutator'
import type { MemberOut } from '../generated/model'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { useAgentRole } from '../lib/useAgentRole'
import { useRowBusy } from '../lib/useRowBusy'
import { copyText } from '../lib/clipboard'
import { focusSettled } from '../lib/focus'
import { useFocusNext } from '../lib/useFocusNext'
import { formatDateTime } from '../lib/dateFormat'
import { useLoad } from '../lib/useLoad'
import CopyFailed from './CopyFailed'
import InfoTip from './InfoTip'
import { useConfirm } from './ConfirmDialog'
import ScreenTitle from './ScreenTitle'
import { SCREEN } from '../lib/screenNames'
import LoadError from './LoadError'
import { useAnnouncer } from '../lib/useAnnouncer'

const ROLE_LABEL: Record<string, string> = { admin: '관리자', member: '팀원' }

type Invite = { id: string; role: string; expires_at: string; created_at: string }
type CreatedInvite = Invite & { url: string }

const formatExpiry = formatDateTime

// 이름 → 이메일 → sub 끝 6자리 순으로 보여 준다(이름·이메일은 sandcorp-auth에서 받은 캐시다).
// 이메일은 관리자에게만 — 팀원 화면에는 이름만(없으면 계정 끝자리, #578).
function memberLabel(m: MemberOut, showEmail = true): string {
  return m.name || (showEmail ? m.email : null) || `계정 …${m.sub_tail}`
}

// 팀원(멤버십) 관리 + 초대 링크(#40, #56). 비밀번호 계정은 없다 — 초대 링크로 sandcorp 계정 로그인하면 팀원이 된다.
export default function AgentsTab() {
  const role = useAgentRole() // null = 서버에서 아직 못 읽음 — 읽는 동안은 「관리자만」 문구를 보이지 않는다(#477)
  const isAdmin = role === 'admin'
  const { isRowBusy, runRow } = useRowBusy()
  const focusNext = useFocusNext(isRowBusy)
  const { confirm, dialog } = useConfirm()
  const [myId, setMyId] = useState<string | null>(null)
  const [newRole, setNewRole] = useState<'admin' | 'member'>('member')
  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const linkRef = useRef<HTMLInputElement>(null)
  const membersHeadRef = useRef<HTMLHeadingElement>(null)
  const invitesHeadRef = useRef<HTMLHeadingElement>(null)
  const submitRef = useRef<HTMLButtonElement>(null)
  const inviteHeadRef = useRef<HTMLHeadingElement>(null)
  const inviteRef = useRef<HTMLElement>(null) // 초대 구역(폼·링크 카드)
  const cardRef = useRef<HTMLDivElement>(null) // 새 링크 카드
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { region: roleRegion, announce } = useAnnouncer()
  const { region: revokedRegion, announce: sayRevoked } = useAnnouncer() // 초대 취소는 초대 구역에서 알린다(#682)

  // 목록 조회와 동작(만들기·바꾸기·내보내기)은 결과를 나눈다 — 동작은 됐는데 목록만 못 받은 것을 「못 했습니다」로 알리지 않는다(#473).
  const memberList = useLoad<MemberOut[]>(listMembers, [], '팀원 목록을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.')
  // 역할을 서버에서 읽은 뒤(또는 바뀐 뒤) Admin 이면 초대 목록을 불러온다.
  const inviteList = useLoad<Invite[]>(async () => (isAdmin ? ((await listInvites()) as Invite[]) : []), [isAdmin], '초대 목록을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.')
  const members = memberList.data ?? []
  const activeAdmins = members.filter(m => m.is_active && m.role === 'admin').length
  const lastAdmin = (m: MemberOut) => m.is_active && m.role === 'admin' && activeAdmins <= 1 // 서버도 409 로 막는다 — 누르기 전에 이유를 보인다
  const invites = inviteList.data ?? []
  // 동작은 됐고 목록 재조회만 실패했을 때 목록 오류 앞에 붙는 말.
  const [doneNote, setDoneNote] = useState({ members: '', invites: '' })

  // 링크를 만들면 눌린 단추가 잠깐 비활성이 되어 초점이 body 로 빠진다 — 새로 생긴 링크 칸으로 둔다(#475).
  useEffect(() => { if (created) focusSettled(linkRef.current, inviteRef.current) }, [created?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    memberMe().then((me) => setMyId(me.id)).catch(() => {}) // failure-ok: 「(나)」 표시만 빠진다 — 목록·권한은 서버가 정한다
  }, [])

  /** 동작 성공 뒤 목록을 다시 받는다. 실패하면 「…는 됐지만 목록을 못 불러왔어요」로 알린다. */
  const refreshAfter = async (which: 'members' | 'invites', done: string) => {
    const ok = await (which === 'members' ? memberList.refetch() : inviteList.refetch())
    setDoneNote((n) => ({ ...n, [which]: ok ? '' : done }))
  }
  const listError = (which: 'members' | 'invites', own: string) => {
    const done = doneNote[which]
    return done && own ? `${done} 목록은 새로 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.` : own
  }

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    setCopied(false)
    setCopyFailed(false)
    try {
      const data = await createInvite(newRole)
      setCreated({ id: data.id, url: data.url, role: data.role, expires_at: data.expires_at, created_at: data.created_at })
      // 만든 초대를 목록에 먼저 넣는다 — 재조회가 끝나기 전에 「대기 중인 초대가 없습니다」가 비치지 않게(#542)
      inviteList.setData((prev) => [{ id: data.id, role: data.role, expires_at: data.expires_at, created_at: data.created_at }, ...(prev ?? []).filter((x) => x.id !== data.id)])
    } catch {
      setError('초대 링크를 만들지 못했습니다.')
      setLoading(false)
      focusNext({ target: () => submitRef.current }) // 요청 동안 비활성이었다(#659)
      return
    }
    setLoading(false)
    await refreshAfter('invites', '초대 링크는 만들었습니다.')
  }

  const handleCopy = async () => {
    if (!created) return
    const ok = await copyText(created.url)
    setCopied(ok)
    setCopyFailed(!ok)
    // 클립보드 거절은 늦게 온다 — 그 사이 초점을 다른 곳으로 옮겼으면 빼앗지 않는다(복사 단추가 있는 카드 안일 때만).
    if (!ok && focusSettled(linkRef.current, cardRef.current, { allowLost: false })) linkRef.current?.select()
  }

  const handleRevoke = async (id: string) => {
    setError('')
    const role = invites.find((i) => i.id === id)?.role
    try {
      await revokeInvite(id)
      if (created?.id === id) setCreated(null)
    } catch {
      setError('초대 링크를 취소하지 못했습니다.')
      return
    }
    sayRevoked(`${role ? `${ROLE_LABEL[role] ?? role} ` : ''}초대를 취소했습니다.`)
    await refreshAfter('invites', '초대 링크는 취소했습니다.')
  }

  // 누른 「초대 취소」는 요청 동안 비활성이다(#659) — 거절되면 그 단추로, 줄이 사라지면 초대 목록 제목으로.
  const revoke = async (id: string) => {
    const pressed = document.activeElement as HTMLElement | null
    await runRow(id, () => handleRevoke(id))
    focusNext({ row: id, target: () => (pressed?.isConnected ? pressed : invitesHeadRef.current) })
  }
  // 「내보내기」도 같다 — 거절되면 그 단추로, 내보냈으면(줄의 단추가 사라지면) 팀원 목록 제목으로.
  const remove = async (m: MemberOut) => {
    const pressed = document.activeElement as HTMLElement | null
    await runRow(m.id, () => handleRemove(m))
    focusNext({ row: m.id, target: () => (pressed?.isConnected ? pressed : membersHeadRef.current) })
  }

  const handleRole = async (m: MemberOut, role: 'admin' | 'member') => {
    setError('')
    try {
      await changeMemberRole(m.id, role)
    } catch (e) {
      setError(e instanceof HttpError && e.status === 409 ? '마지막 관리자는 팀원으로 바꿀 수 없습니다. 다른 관리자를 먼저 지정하세요.' : '역할을 바꾸지 못했습니다.')
      return
    }
    announce(`${memberLabel(m, isAdmin)} ${role === 'admin' ? '관리자로' : '팀원으로'} 바꿨습니다.`)
    await refreshAfter('members', '역할은 바꿨습니다.')
  }

  // 누른 단추는 요청 동안 비활성이라 초점이 빠진다(#677) — 그 행의 바뀐 단추로, 없거나 잠겼으면 목록 제목으로.
  const toggleRole = async (m: MemberOut) => {
    await runRow(m.id, () => handleRole(m, m.role === 'admin' ? 'member' : 'admin'))
    focusNext({
      row: m.id,
      target: () => {
        const button = document.querySelector<HTMLButtonElement>(`[data-role-toggle="${m.id}"]`)
        return button && !button.disabled ? button : membersHeadRef.current
      },
    })
  }

  const handleRemove = async (m: MemberOut) => {
    setError('')
    try {
      await deactivateMember(m.id)
    } catch (e) {
      setError(e instanceof HttpError && e.status === 409 ? '마지막 관리자는 내보낼 수 없습니다. 다른 관리자를 먼저 지정하세요.' : '내보내지 못했습니다.')
      return
    }
    announce(`${memberLabel(m, isAdmin)} 내보냈습니다.`)
    await refreshAfter('members', '내보냈습니다.')
  }

  return (
    <>
      <ScreenTitle>{SCREEN.agents}</ScreenTitle>
    <div className="max-w-3xl space-y-6">
      {isAdmin && (
        <section ref={inviteRef} className="space-y-3">
          <h2 ref={inviteHeadRef} tabIndex={-1} className="text-sm font-semibold outline-none">팀원 초대</h2>
          <form onSubmit={handleInvite} className="flex flex-wrap items-center gap-2">
            <select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={newRole}
              onChange={e => setNewRole(e.target.value as 'admin' | 'member')} aria-label="역할">
              <option value="member">팀원</option>
              <option value="admin">관리자</option>
            </select>
            <InfoTip label="팀원·관리자 차이">팀원: 상담·문서·인사말·지시문을 다룹니다. 관리자: 여기에 팀·키·배포·주소까지 다룹니다.</InfoTip>
            <Button ref={submitRef} type="submit" disabled={loading}>초대 링크 만들기</Button>
            <InfoTip label="유효 기간 안내">링크는 7일 동안, 한 사람만 쓸 수 있습니다.</InfoTip>
          </form>

          {revokedRegion}
          {/* 새 링크가 생겨도 낭독기가 알도록 항상 있는 알림 칸(#475) */}
          <p role="status" className="sr-only">{copied ? '초대 링크를 복사했습니다.' : created ? `${ROLE_LABEL[created.role] ?? created.role} 초대 링크를 만들었습니다.` : ''}</p>
          {created && (
            <div ref={cardRef}>
            <Card className="border-primary bg-primary/15 border-l-4">
              <CardContent className="space-y-2 pt-5 text-sm">
                <p>
                  {ROLE_LABEL[created.role] ?? created.role} 초대 링크 · {formatExpiry(created.expires_at)}까지.
                  이 링크는 지금 한 번만 보입니다.
                </p>
                <div className="flex gap-2">
                  <Input ref={linkRef} readOnly aria-label="초대 링크" value={created.url} onFocus={e => e.target.select()} />
                  <Button type="button" variant="outline" onClick={handleCopy}>{copied ? '복사됨' : '복사'}</Button>
                  <Button type="button" variant="ghost" onClick={() => { setCreated(null); focusNext({ target: () => (submitRef.current?.disabled ? inviteHeadRef.current : submitRef.current) }) }} aria-label="닫기">✕</Button>
                </div>
                {copyFailed && <CopyFailed />}
              </CardContent>
            </Card>
            </div>
          )}

          <div className="space-y-1">
            <h3 ref={invitesHeadRef} tabIndex={-1} className="text-xs font-semibold text-muted-foreground outline-none">대기 중인 초대</h3>
            {inviteList.error && <LoadError message={listError('invites', inviteList.error)} onRetry={inviteList.reload} />}
            {inviteList.data === undefined ? null : invites.length === 0 ? (
              <p className="text-xs text-muted-foreground">대기 중인 초대가 없습니다.</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border text-sm">
                {invites.map(i => (
                  <li key={i.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0">
                      <Badge variant={i.role === 'admin' ? 'default' : 'secondary'}>{ROLE_LABEL[i.role] ?? i.role}</Badge>
                      <span className="ml-2 text-xs text-muted-foreground">{formatExpiry(i.expires_at)}까지</span>
                    </span>
                    <Button size="sm" variant="outline" aria-label={`${ROLE_LABEL[i.role] ?? i.role} 초대 취소`} disabled={isRowBusy(i.id)} onClick={() => void revoke(i.id)}>초대 취소</Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 ref={membersHeadRef} tabIndex={-1} className="text-sm font-semibold outline-none">팀원 목록</h2>
        {roleRegion}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {memberList.error && <LoadError message={listError('members', memberList.error)} onRetry={memberList.reload} />}
        {role === 'member' && <p className="text-xs text-muted-foreground">팀원 관리는 관리자만 할 수 있습니다.</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>팀원</TableHead><TableHead>역할</TableHead><TableHead>상태</TableHead>{isAdmin && <TableHead>작업</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map(m => (
              <TableRow key={m.id}>
                <TableCell>
                  <div className="font-medium">{memberLabel(m, isAdmin)}{m.id === myId && <span className="ml-1 text-xs font-normal text-muted-foreground">(나)</span>}</div>
                  {isAdmin && m.name && m.email && <div className="text-xs text-muted-foreground">{m.email}</div>}
                </TableCell>
                <TableCell><Badge className="whitespace-nowrap" variant={m.role === 'admin' ? 'default' : 'secondary'}>{ROLE_LABEL[m.role] ?? m.role}</Badge></TableCell>
                <TableCell><Badge className="whitespace-nowrap" variant={m.is_active ? 'success' : 'secondary'}>{m.is_active ? '활성' : '내보냄'}</Badge></TableCell>
                {isAdmin && (
                  <TableCell>
                    {m.is_active && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" aria-label={`${memberLabel(m, isAdmin)} ${m.role === 'admin' ? '팀원으로' : '관리자로'} 바꾸기`} disabled={isRowBusy(m.id) || lastAdmin(m)} aria-describedby={lastAdmin(m) ? `last-admin-${m.id}` : undefined} data-role-toggle={m.id} onClick={() => toggleRole(m)}>
                          {m.role === 'admin' ? '팀원으로' : '관리자로'}
                        </Button>
                        <Button size="sm" variant="destructive" aria-label={`${memberLabel(m, isAdmin)} 내보내기`} disabled={isRowBusy(m.id) || lastAdmin(m)} aria-describedby={lastAdmin(m) ? `last-admin-${m.id}` : undefined} onClick={async (e) => {
                          // 확인은 행 잠금(runRow) 밖에서 — 잠긴 단추로는 취소 뒤 초점이 돌아갈 수 없다(#542)
                          if (await confirm(e.currentTarget, { title: `${memberLabel(m, isAdmin)}님 내보내기`, message: `${memberLabel(m, isAdmin)}님을 이 조직에서 내보낼까요? 내보낸 팀원은 다시 초대해야 들어올 수 있습니다.`, confirmLabel: '내보내기' })) void remove(m)
                        }}>내보내기</Button>
                        {lastAdmin(m) && <p id={`last-admin-${m.id}`} className="w-full text-xs text-muted-foreground">마지막 관리자라 바꾸거나 내보낼 수 없습니다. 다른 관리자를 먼저 지정하세요.</p>}
                      </div>
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {dialog}
    </div>
    </>
  )
}
