import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as api from '../api'
import { HttpError } from '../mutator'
import AgentsTab from './AgentsTab'
import { deferred } from '../deferred'
import { flushAsync } from '../flushAsync'

vi.mock('../api')

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.listMembers).mockResolvedValue([
    { id: 'a1', user_id: 'u1', name: '김관리', email: 'kim@example.com', sub_tail: 'AAAAAA', is_active: true, role: 'admin' },
    { id: 'a2', user_id: 'u2', name: null, email: 'bob@example.com', sub_tail: 'BBBBBB', is_active: true, role: 'member' },
    { id: 'a3', user_id: 'u3', name: null, email: null, sub_tail: 'XYZ123', is_active: true, role: 'member' },
  ] as any)
  vi.mocked(api.listInvites).mockResolvedValue([])
  vi.mocked(api.memberMe).mockResolvedValue({ id: 'a1' } as any)
})

// 관리자가 둘일 때만 관리자 줄의 「팀원으로」·「내보내기」가 켜진다(마지막 관리자는 꺼진다, #477).
const withSecondAdmin = () => vi.mocked(api.listMembers).mockResolvedValue([
  { id: 'a1', user_id: 'u1', name: '김관리', email: 'kim@example.com', sub_tail: 'AAAAAA', is_active: true, role: 'admin' },
  { id: 'a9', user_id: 'u9', name: '박둘째', email: null, sub_tail: 'CCCCCC', is_active: true, role: 'admin' },
  { id: 'a2', user_id: 'u2', name: null, email: 'bob@example.com', sub_tail: 'BBBBBB', is_active: true, role: 'member' },
  { id: 'a3', user_id: 'u3', name: null, email: null, sub_tail: 'XYZ123', is_active: true, role: 'member' },
] as any)

describe('AgentsTab — 팀원(멤버십)·초대 링크 (#40, #56)', () => {
  it('이름이 없으면 이메일, 이메일도 없으면 sub 끝 6자리로 보여 준다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    render(<AgentsTab />)

    expect(await screen.findByText('김관리')).toBeInTheDocument()
    expect(screen.getByText('bob@example.com')).toBeInTheDocument()
    expect(screen.getByText('계정 …XYZ123')).toBeInTheDocument()
    expect(await screen.findByText('(나)')).toBeInTheDocument()
  })

  it('초대 목록을 못 받으면 「없음」처럼 두지 않고 알린다(#424)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.listInvites).mockRejectedValue(new HttpError(500, '/x'))
    render(<AgentsTab />)
    expect(await screen.findByRole('alert')).toHaveTextContent('초대 목록을 불러오지 못했습니다.')
  })

  it('초대 링크 7일·한 사람 안내는 보이는 글이 아니라 ⓘ 툴팁이다(#574)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    render(<AgentsTab />)
    await screen.findByText('bob@example.com')
    expect(screen.getByRole('button', { name: '유효 기간 안내' })).toHaveAccessibleDescription('링크는 7일 동안, 한 사람만 쓸 수 있습니다.')
  })

  it('행 단추 이름에 누구 것인지가 들어 있다 — 「<이름> 관리자로 바꾸기」·「<이름> 내보내기」(#573)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    render(<AgentsTab />)
    await screen.findByText('bob@example.com')
    expect(screen.getByRole('button', { name: 'bob@example.com 관리자로 바꾸기' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'bob@example.com 내보내기' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '김관리 팀원으로 바꾸기' })).toBeInTheDocument()
  })

  it('관리자는 팀원을 관리자로 올릴 수 있다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.changeMemberRole).mockResolvedValue({} as any)
    render(<AgentsTab />)

    const row = (await screen.findByText('bob@example.com')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: /관리자로 바꾸기$/ }))
    expect(api.changeMemberRole).toHaveBeenCalledWith('a2', 'admin')
  })

  it('마지막 관리자를 팀원으로 바꾸려 하면(409) 안내한다 — 목록이 낡아 단추가 켜져 있던 경우', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.listMembers).mockResolvedValue([
      { id: 'a1', user_id: 'u1', name: '김관리', email: 'kim@example.com', sub_tail: 'AAAAAA', is_active: true, role: 'admin' },
      { id: 'a9', user_id: 'u9', name: '박둘째', email: null, sub_tail: 'CCCCCC', is_active: true, role: 'admin' },
    ] as any)
    vi.mocked(api.changeMemberRole).mockRejectedValue(new HttpError(409, '/x'))
    render(<AgentsTab />)

    const row = (await screen.findByText('김관리')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: /팀원으로 바꾸기$/ }))
    expect(await screen.findByText(/마지막 관리자는 팀원으로 바꿀 수 없습니다/)).toBeInTheDocument()
  })

  it('팀원을 내보낼 때 확인을 받고, 마지막 관리자면(409) 안내한다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.deactivateMember).mockRejectedValue(new HttpError(409, '/x'))
    withSecondAdmin() // 목록이 낡아 단추가 켜져 있던 경우 — 서버가 409 로 막는다
    render(<AgentsTab />)

    const row = (await screen.findByText('김관리')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: /내보내기$/ }))
    const dialog = await screen.findByRole('alertdialog', { name: '김관리님 내보내기' })
    expect(dialog).toHaveTextContent('김관리님을 이 조직에서 내보낼까요?')
    expect(api.deactivateMember).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: '내보내기' }))
    await waitFor(() => expect(api.deactivateMember).toHaveBeenCalled())
    expect(api.deactivateMember).toHaveBeenCalledWith('a1')
    expect(await screen.findByText(/마지막 관리자는 내보낼 수 없습니다/)).toBeInTheDocument()
  })

  it('팀원은 관리 컨트롤을 보지 못한다(목록은 보임)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    render(<AgentsTab />)

    expect(await screen.findByText('김관리')).toBeInTheDocument()
    expect(screen.getByText('팀원 관리는 관리자만 할 수 있습니다.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '초대 링크 만들기' })).toBeNull()
    expect(screen.queryByRole('button', { name: /내보내기$/ })).toBeNull()
    expect(api.listInvites).not.toHaveBeenCalled()
  })

  it('역할을 골라 초대 링크를 만들면 링크·만료를 한 번 보여 주고 복사할 수 있다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.createInvite).mockResolvedValue({
      id: 'i1', role: 'admin', expires_at: '2026-10-31T00:00:00Z', created_at: '', token: 'tok',
      url: 'http://flow/api/auth/authorize/member?invite=tok',
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<AgentsTab />)

    await screen.findByText('김관리')
    await userEvent.selectOptions(screen.getByLabelText('역할'), 'admin')
    await userEvent.click(screen.getByRole('button', { name: '초대 링크 만들기' }))

    expect(api.createInvite).toHaveBeenCalledWith('admin')
    expect(await screen.findByLabelText('초대 링크')).toHaveValue('http://flow/api/auth/authorize/member?invite=tok')
    expect(screen.getByText(/관리자 초대 링크 · .*까지/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '복사' }))
    expect(writeText).toHaveBeenCalledWith('http://flow/api/auth/authorize/member?invite=tok')
    expect(await screen.findByRole('button', { name: '복사됨' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('초대 링크를 복사했습니다.') // 낭독기에 결과가 읽힌다(#578)
  })

  it('팀원 계정에는 팀원 목록의 이메일이 보이지 않는다 — 이름·계정 끝자리만(#578)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    render(<AgentsTab />)
    expect(await screen.findByText('김관리')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('kim@example.com')
    expect(document.body.textContent).not.toContain('bob@example.com')
    expect(screen.getByText('계정 …BBBBBB')).toBeInTheDocument()
  })

  it('초대 링크 복사가 거부되면 실패 문구를 보이고 링크 칸을 선택해 둔다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    const url = 'http://flow/api/auth/authorize/member?invite=tok'
    vi.mocked(api.createInvite).mockResolvedValue({ id: 'i1', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '', token: 'tok', url })
    render(<AgentsTab />)
    await screen.findByText('김관리')
    await userEvent.click(screen.getByRole('button', { name: '초대 링크 만들기' }))
    const input = await screen.findByLabelText<HTMLInputElement>('초대 링크')
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) }, configurable: true })

    await user.click(screen.getByRole('button', { name: '복사' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('복사하지 못했어요')
    expect(input).toHaveFocus()
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(url)
    expect(screen.queryByRole('button', { name: '복사됨' })).not.toBeInTheDocument()
  })

  it('대기 중인 초대를 보여 주고 취소할 수 있다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.listInvites).mockResolvedValueOnce([
      { id: 'i9', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '' },
    ] as any).mockResolvedValue([])
    vi.mocked(api.revokeInvite).mockResolvedValue(undefined)
    render(<AgentsTab />)

    await userEvent.click(await screen.findByRole('button', { name: /초대 취소$/ }))
    expect(api.revokeInvite).toHaveBeenCalledWith('i9')
    expect(await screen.findByText('대기 중인 초대가 없습니다.')).toBeInTheDocument()
  })
})

describe('AgentsTab — 역할 차이 안내(#546)', () => {
  it('역할 고르기 곁 ⓘ 단추가 팀원·관리자의 차이를 설명으로 읽어 준다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    render(<AgentsTab />)
    const tip = await screen.findByRole('button', { name: '팀원·관리자 차이' })
    expect(tip).toHaveAccessibleDescription(/팀원: 상담·문서·인사말·지시문.*관리자: .*팀·키·배포·주소/)
  })
})

describe('AgentsTab — 초대 목록 낙관 갱신(#542)', () => {
  it('초대를 만든 직후 재조회가 끝나기 전에도 「대기 중인 초대가 없습니다」가 비치지 않고 새 초대가 목록에 있다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.createInvite).mockResolvedValue({ id: 'i1', url: 'https://x.test/join/abc', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '' } as any)
    vi.mocked(api.listInvites).mockResolvedValueOnce([] as any)
    render(<AgentsTab />)
    await screen.findByText('대기 중인 초대가 없습니다.')
    const later = deferred<any>()
    vi.mocked(api.listInvites).mockReturnValueOnce(later.promise)
    await userEvent.click(screen.getByRole('button', { name: '초대 링크 만들기' }))
    await screen.findByRole('textbox', { name: '초대 링크' })
    expect(screen.queryByText('대기 중인 초대가 없습니다.')).toBeNull()
    expect(screen.getByRole('button', { name: /초대 취소$/ })).toBeInTheDocument()
    later.resolve([{ id: 'i1', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '' }])
  })
})

describe('AgentsTab — 행 요청 중에는 그 행의 버튼이 막힌다 (#417)', () => {
  beforeEach(() => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
  })
  const confirmRemove = async () => userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '내보내기' }))
  const rowOf = async (text: string) => (await screen.findByText(text)).closest('tr')!
  const buttons = (row: HTMLElement) => within(row).getAllByRole('button')

  it('역할 바꾸기 요청 중에는 그 행의 두 버튼이 비활성이고, 목록을 다시 읽은 뒤 풀린다', async () => {
    const patch = deferred<any>()
    vi.mocked(api.changeMemberRole).mockReturnValue(patch.promise)
    withSecondAdmin()
    render(<AgentsTab />)
    const row = await rowOf('bob@example.com')
    const reload = deferred<any>()
    const list = await api.listMembers()
    vi.mocked(api.listMembers).mockReturnValue(reload.promise)

    await userEvent.click(within(row).getByRole('button', { name: /관리자로 바꾸기$/ }))
    buttons(row).forEach((b) => expect(b).toBeDisabled())
    buttons(await rowOf('김관리')).forEach((b) => expect(b).toBeEnabled())

    patch.resolve({}) // 응답이 와도 목록을 다시 읽기 전에는 화면이 옛 역할이다
    await flushAsync()
    buttons(row).forEach((b) => expect(b).toBeDisabled())

    reload.resolve(list)
    await flushAsync()
    buttons(row).forEach((b) => expect(b).toBeEnabled())
  })

  it('내보내기 요청 중에는 그 행의 두 버튼이 비활성이고, 실패해도 풀린다', async () => {
    const del = deferred<any>()
    vi.mocked(api.deactivateMember).mockReturnValue(del.promise)
    render(<AgentsTab />)
    const row = await rowOf('bob@example.com')

    await userEvent.click(within(row).getByRole('button', { name: /내보내기$/ }))
    await confirmRemove()
    buttons(row).forEach((b) => expect(b).toBeDisabled())

    del.reject(new HttpError(409, '/x'))
    await flushAsync()
    buttons(row).forEach((b) => expect(b).toBeEnabled())
  })

  it('초대 취소 요청 중에는 그 초대의 버튼이 비활성이다', async () => {
    vi.mocked(api.listInvites).mockResolvedValue([{ id: 'i9', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '' }] as any)
    vi.mocked(api.revokeInvite).mockReturnValue(deferred<void>().promise)
    render(<AgentsTab />)

    const button = await screen.findByRole('button', { name: /초대 취소$/ })
    await userEvent.click(button)
    expect(button).toBeDisabled()
  })

  it('역할은 바뀌었는데 목록 재조회만 실패하면 「바꾸지 못했습니다」가 아니라 목록 오류 + 다시 시도', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.changeMemberRole).mockResolvedValue({} as any)
    render(<AgentsTab />)
    const row = (await screen.findByText('bob@example.com')).closest('tr')!
    vi.mocked(api.listMembers).mockRejectedValueOnce(new HttpError(500, '/x'))
    await userEvent.click(within(row).getByRole('button', { name: /관리자로 바꾸기$/ }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('역할은 바꿨습니다')
    expect(alert).toHaveTextContent('목록은 새로 불러오지 못했습니다')
    expect(screen.queryByText('역할을 바꾸지 못했습니다.')).toBeNull()
    await userEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    await flushAsync()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('내보내기는 됐는데 목록 재조회만 실패하면 「내보내지 못했습니다」를 보이지 않는다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.deactivateMember).mockResolvedValue(undefined as any)
    render(<AgentsTab />)
    const row = (await screen.findByText('bob@example.com')).closest('tr')!
    vi.mocked(api.listMembers).mockRejectedValueOnce(new Error('Failed to fetch'))
    await userEvent.click(within(row).getByRole('button', { name: /내보내기$/ }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '내보내기' }))
    expect(await screen.findByText(/내보냈습니다\. 목록은 새로 불러오지 못했습니다/)).toBeInTheDocument()
    expect(screen.queryByText('내보내지 못했습니다.')).toBeNull()
  })

  it('초대는 만들어졌는데 목록 재조회만 실패하면 새 링크 카드는 두고 「만들지 못했습니다」는 없다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.createInvite).mockResolvedValue({ id: 'i1', url: 'https://x.test/join/abc', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '' } as any)
    render(<AgentsTab />)
    await screen.findByText('김관리')
    vi.mocked(api.listInvites).mockRejectedValueOnce(new HttpError(500, '/x'))
    await userEvent.click(screen.getByRole('button', { name: '초대 링크 만들기' }))
    expect(await screen.findByLabelText('초대 링크')).toHaveValue('https://x.test/join/abc')
    expect(await screen.findByText(/초대 링크는 만들었습니다\. 목록은 새로 불러오지 못했습니다/)).toBeInTheDocument()
    expect(screen.queryByText('초대 링크를 만들지 못했습니다.')).toBeNull()
  })

  it('팀원 목록 조회가 실패하면 「다시 시도」를 달고, 누르면 목록이 나온다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.listMembers).mockRejectedValueOnce(new HttpError(500, '/x'))
    render(<AgentsTab />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('팀원 목록을 불러오지 못했습니다')
    await userEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('김관리')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('초대 링크를 만들면 초점이 body 로 빠지지 않고 새 링크 칸으로 오며, 항상 있는 live 영역이 알린다(#475)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.createInvite).mockResolvedValue({ id: 'i1', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '', token: 'tok', url: 'http://flow/x?invite=tok' })
    render(<AgentsTab />)
    await screen.findByText('김관리')
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('') // 만들기 전에도 있는 알림 칸 — 새로 붙는 요소는 낭독기가 놓친다
    await userEvent.click(screen.getByRole('button', { name: '초대 링크 만들기' }))
    const input = await screen.findByLabelText('초대 링크')
    expect(input).toHaveFocus()
    expect(document.activeElement).not.toBe(document.body)
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('초대 링크를 만들었습니다')
  })

  it('늦게 온 클립보드 거절이 그 사이 사용자가 옮긴 초점을 링크 칸으로 빼앗지 않는다(#475)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.createInvite).mockResolvedValue({ id: 'i1', role: 'member', expires_at: '2026-10-31T00:00:00Z', created_at: '', token: 'tok', url: 'http://flow/x?invite=tok' })
    render(<AgentsTab />)
    await screen.findByText('김관리')
    await userEvent.click(screen.getByRole('button', { name: '초대 링크 만들기' }))
    await screen.findByLabelText('초대 링크')
    const gate = deferred<void>()
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(() => gate.promise) }, configurable: true }) // setup() 이 clipboard 를 덮으니 그 뒤에 심는다
    await user.click(screen.getByRole('button', { name: '복사' }))
    await user.click(screen.getByLabelText('역할')) // 거절이 오기 전에 다른 곳으로
    expect(screen.getByLabelText('역할')).toHaveFocus()
    gate.reject(new Error('NotAllowedError'))
    expect(await screen.findByText(/복사하지 못했어요/)).toBeInTheDocument()
    expect(screen.getByLabelText('역할')).toHaveFocus()
  })

  it('유일한 관리자 줄은 「팀원으로」·「내보내기」가 꺼지고 이유가 보인다(#477)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    render(<AgentsTab />)
    const row = (await screen.findByText('김관리')).closest('tr')!
    const demote = within(row).getByRole('button', { name: /팀원으로 바꾸기$/ })
    expect(demote).toBeDisabled()
    expect(within(row).getByRole('button', { name: /내보내기$/ })).toBeDisabled()
    expect(demote).toHaveAccessibleDescription(/마지막 관리자/)
    expect(within(row).getByText(/마지막 관리자라 바꾸거나 내보낼 수 없습니다/)).toBeVisible()
    // 다른 사람 줄은 그대로 켜져 있다
    const other = (await screen.findByText('bob@example.com')).closest('tr')!
    expect(within(other).getByRole('button', { name: /관리자로 바꾸기$/ })).toBeEnabled()
  })

  it('관리자가 둘이면 어느 쪽도 막지 않는다', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    vi.mocked(api.listMembers).mockResolvedValue([
      { id: 'a1', user_id: 'u1', name: '김관리', email: null, sub_tail: 'AAAAAA', is_active: true, role: 'admin' },
      { id: 'a9', user_id: 'u9', name: '박둘째', email: null, sub_tail: 'CCCCCC', is_active: true, role: 'admin' },
    ] as any)
    render(<AgentsTab />)
    const row = (await screen.findByText('김관리')).closest('tr')!
    expect(within(row).getByRole('button', { name: /팀원으로 바꾸기$/ })).toBeEnabled()
  })

  it('역할을 읽는 동안에는 「관리자만 할 수 있습니다」를 보이지 않고, 팀원이면 보인다(#477)', async () => {
    vi.mocked(api.currentAgentRole).mockReturnValue(null)
    const { unmount } = render(<AgentsTab />)
    await screen.findByText('김관리')
    expect(screen.queryByText(/팀원 관리는 관리자만/)).toBeNull()
    unmount()
    vi.mocked(api.currentAgentRole).mockReturnValue('member')
    render(<AgentsTab />)
    expect(await screen.findByText(/팀원 관리는 관리자만/)).toBeInTheDocument()
  })
})

describe('AgentsTab — 역할 바꾸기 낭독(#658)', () => {
  it.each([
    ['김관리 팀원으로 바꾸기', '김관리 팀원으로 바꿨습니다.'],
    ['bob@example.com 관리자로 바꾸기', 'bob@example.com 관리자로 바꿨습니다.'],
  ])('%s 를 누르면 status 로 「%s」', async (button, said) => {
    vi.mocked(api.currentAgentRole).mockReturnValue('admin')
    withSecondAdmin()
    vi.mocked(api.changeMemberRole).mockResolvedValue(undefined as any)
    render(<AgentsTab />)
    await userEvent.click(await screen.findByRole('button', { name: button }))
    expect(await screen.findByText(said)).toBeInTheDocument()
    expect(screen.getByText(said).closest('[aria-live="polite"]')).not.toBeNull()
  })
})
