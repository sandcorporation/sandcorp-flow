/**
 * 13바퀴(#677·#678): 눌린 단추가 사라지거나 비활성이 되는 동작 뒤 초점이 body 가 아니라 정해진 곳에 있다.
 * fetch 경계만 대역이다. jsdom 은 비활성이 된 단추에 초점을 남기므로, 브라우저처럼 빠지는 것은 dropFocus 로 흉내 낸다.
 */
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import AgentsTab from './AgentsTab'
import { deferred } from '../deferred'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
type Handler = (url: string, method: string) => Response | Promise<Response> | undefined
function serve(h: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => h(String(url), init?.method ?? 'GET') ?? json([])))
}
const dropFocus = () => {
  const gone = document.body.appendChild(document.createElement('button'))
  gone.focus()
  gone.remove()
}

beforeEach(() => setRole('admin'))
afterEach(() => { vi.unstubAllGlobals(); setRole(null) })

describe('팀원 역할 바꾸기 뒤 초점(#677)', () => {
  const member = (id: string, name: string, role: string) => ({ id, user_id: id, name, email: null, sub_tail: id, is_active: true, role })

  async function open(patch: () => Response) {
    const members = [member('a1', '김관리', 'admin'), member('a2', '박팀원', 'member')]
    const later = deferred<void>()
    serve((url, m) => {
      if (url.endsWith('/members/me')) return json(members[0])
      if (m === 'PATCH') return later.promise.then(() => {
        const res = patch()
        if (res.ok) members[1] = member('a2', '박팀원', 'admin')
        return res
      })
      if (url.endsWith('/members/')) return json(members)
      return undefined
    })
    render(<AgentsTab />)
    const button = await screen.findByRole('button', { name: '박팀원 관리자로 바꾸기' })
    button.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(button).toBeDisabled())
    return { finish: () => act(async () => { later.resolve() }) }
  }

  it('바뀐 역할 이름의 그 행 단추에 초점이 있다', async () => {
    const { finish } = await open(() => json({}))
    dropFocus()
    await finish()
    const changed = await screen.findByRole('button', { name: '박팀원 팀원으로 바꾸기' })
    await waitFor(() => expect(document.activeElement).toBe(changed))
  })

  it('거절돼도 누른 단추로 초점이 돌아온다', async () => {
    const { finish } = await open(() => json({}, 500))
    dropFocus()
    await finish()
    expect(await screen.findByRole('alert')).toHaveTextContent('역할을 바꾸지 못했습니다.')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '박팀원 관리자로 바꾸기' })))
  })

  it('그 사이 사람이 옮긴 초점은 빼앗지 않는다', async () => {
    const { finish } = await open(() => json({}))
    const away = screen.getByRole('combobox', { name: '역할' })
    away.focus()
    await finish()
    await screen.findByRole('button', { name: '박팀원 팀원으로 바꾸기' })
    expect(document.activeElement).toBe(away)
  })
})
