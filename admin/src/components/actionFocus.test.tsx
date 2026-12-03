/**
 * 13바퀴(#677·#678): 눌린 단추가 사라지거나 비활성이 되는 동작 뒤 초점이 body 가 아니라 정해진 곳에 있다.
 * fetch 경계만 대역이다. jsdom 은 비활성이 된 단추에 초점을 남기므로, 브라우저처럼 빠지는 것은 dropFocus 로 흉내 낸다.
 */
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import AgentsTab from './AgentsTab'
import SecretsSection from './SecretsSection'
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

describe('설정 비밀·허용 도메인 동작 뒤 초점(#678)', () => {
  async function open({ fail = false, gate = Promise.resolve() as Promise<void> } = {}) {
    let secrets = [{ name: 'CRM_TOKEN', created_at: '', updated_at: '' }]
    let domains = [{ id: 'd1', pattern: 'api.example.com', created_at: '' }]
    serve((url, m) => {
      if (m !== 'GET' && fail) return gate.then(() => json({}, 500))
      if (url.includes('/secrets/')) {
        if (m === 'PUT') return json({})
        if (m === 'DELETE') { secrets = []; return new Response(null, { status: 204 }) }
        return json(secrets)
      }
      if (url.includes('/allowed-domains/')) {
        if (m === 'POST') return json(domains[0], 201)
        if (m === 'DELETE') { domains = []; return new Response(null, { status: 204 }) }
        return json(domains)
      }
      return undefined
    })
    render(<SecretsSection isAdmin />)
    await screen.findByText('CRM_TOKEN')
    await screen.findByText('api.example.com')
  }
  const press = async (name: string) => {
    screen.getByRole('button', { name }).focus()
    await userEvent.keyboard('{Enter}')
  }
  const focused = (find: () => HTMLElement) => waitFor(() => expect(document.activeElement).toBe(find()))
  const button = (name: string) => () => screen.getByRole('button', { name })
  const field = (label: string) => () => screen.getByLabelText(label)

  it('「비밀 저장」 뒤에는 이름 칸에 있다', async () => {
    await open()
    await userEvent.type(field('비밀 이름')(), 'NEW_TOKEN')
    await userEvent.type(field('비밀 값')(), 'abcdefgh')
    await press('비밀 저장')
    await focused(field('비밀 이름'))
  })

  it('저장이 거절돼도 이름 칸에 있다', async () => {
    await open({ fail: true })
    await userEvent.type(field('비밀 이름')(), 'NEW_TOKEN')
    await userEvent.type(field('비밀 값')(), 'abcdefgh')
    await press('비밀 저장')
    await screen.findByRole('alert')
    await focused(field('비밀 이름'))
  })

  it('「삭제」는 「삭제 확인」으로 옮기고 확인 문구가 설명으로 읽힌다', async () => {
    await open()
    await press('CRM_TOKEN 삭제')
    await focused(button('삭제 확인'))
    expect(button('삭제 확인')()).toHaveAccessibleDescription(/CRM_TOKEN 을\(를\) 지울까요\?/)
  })

  it('삭제를 「취소」하면 그 행의 「삭제」로 돌아온다', async () => {
    await open()
    await press('CRM_TOKEN 삭제')
    await press('취소')
    await focused(button('CRM_TOKEN 삭제'))
  })

  it('삭제가 끝나면 이름 칸에 있다', async () => {
    await open()
    await press('CRM_TOKEN 삭제')
    await press('삭제 확인')
    await screen.findByText('등록된 비밀이 없습니다.')
    await focused(field('비밀 이름'))
  })

  it('삭제가 거절되면 그 행의 「삭제」로 돌아온다', async () => {
    await open({ fail: true })
    await press('CRM_TOKEN 삭제')
    await press('삭제 확인')
    await screen.findByRole('alert')
    await focused(button('CRM_TOKEN 삭제'))
  })

  it('교체를 열면 새 값 칸, 닫으면 「값 바꾸기」에 있다', async () => {
    await open()
    await press('CRM_TOKEN 값 바꾸기')
    await focused(field('CRM_TOKEN 새 값'))
    await press('취소')
    await focused(button('CRM_TOKEN 값 바꾸기'))
  })

  it('교체가 끝나면 「값 바꾸기」에 있다', async () => {
    await open()
    await press('CRM_TOKEN 값 바꾸기')
    await userEvent.type(field('CRM_TOKEN 새 값')(), 'abcdefgh')
    await press('교체')
    await focused(button('CRM_TOKEN 값 바꾸기'))
  })

  it('교체가 거절되면 새 값 칸에 있다', async () => {
    await open({ fail: true })
    await press('CRM_TOKEN 값 바꾸기')
    await userEvent.type(field('CRM_TOKEN 새 값')(), 'abcdefgh')
    await press('교체')
    await screen.findByRole('alert')
    await focused(field('CRM_TOKEN 새 값'))
  })

  it('허용 도메인을 지우면 패턴 칸에 있다', async () => {
    await open()
    await press('api.example.com 삭제')
    await screen.findByText('등록된 도메인이 없습니다.')
    await focused(field('허용 도메인 패턴'))
  })

  it('허용 도메인 삭제가 거절되면 그 「삭제」에 있다', async () => {
    const later = deferred<void>()
    await open({ fail: true, gate: later.promise })
    await press('api.example.com 삭제')
    await waitFor(() => expect(button('api.example.com 삭제')()).toBeDisabled())
    dropFocus()
    await act(async () => { later.resolve() })
    await screen.findByRole('alert')
    await focused(button('api.example.com 삭제'))
  })

  it('「도메인 추가」 뒤에는 패턴 칸에 있다', async () => {
    await open()
    await userEvent.type(field('허용 도메인 패턴')(), 'b.example.com')
    await press('도메인 추가')
    await focused(field('허용 도메인 패턴'))
  })
})
