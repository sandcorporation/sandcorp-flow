import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import OperatorTenants from './OperatorTenants'

// 생성 클라이언트 → mutator → fetch 체인을 그대로 타고, 바깥 경계인 fetch만 바꾼다.
function reply(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), text: async () => JSON.stringify(body) }
}

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('OperatorTenants — 같은 이름 허용(#402)', () => {
  it('이미 있는 이름으로도 만들고, 목록에서 이름이 같은 조직을 공개 주소로 구분한다', async () => {
    const rows = [{ id: 't1', name: '모래상회', slug: 'morae-a', is_active: true, created_at: null, active_admin_count: 1 }]
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/operator/tenants/')
      if (init?.method === 'POST') {
        rows.push({ id: 't2', name: '모래상회', slug: null as unknown as string, is_active: true, created_at: null, active_admin_count: 0 })
        return reply(201, {
          id: 't2', name: '모래상회', is_active: true, tenant_key: 'k',
          admin_invite_url: 'https://example.test/i', admin_invite_expires_at: '2026-12-07T00:00:00Z',
        })
      }
      return reply(200, rows)
    }) as unknown as typeof fetch
    render(<OperatorTenants />)
    expect(await screen.findByText('/morae-a')).toBeInTheDocument()

    await userEvent.type(screen.getByPlaceholderText('조직 이름'), '모래상회')
    await userEvent.click(screen.getByRole('button', { name: '추가' }))

    expect(await screen.findByText(/생성 완료/)).toBeInTheDocument()
    const body = screen.getAllByRole('rowgroup')[1]
    expect(await within(body).findAllByText('모래상회')).toHaveLength(2)
    expect(within(body).getAllByText(/^\/morae-/)).toHaveLength(1)
  })
})

describe('OperatorTenants — slug 없는 같은 이름 조직(#402)', () => {
  const A = '1a2b3c4d-0000-4000-8000-000000000001'
  const B = '9f8e7d6c-0000-4000-8000-000000000002'
  const row = (id: string) => ({ id, name: '모래상회', slug: null, is_active: true, created_at: null, active_admin_count: 1 })

  function serve() {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method !== 'GET') calls.push(`${method} ${url}`)
      if (method === 'DELETE') return { ok: true, status: 204, headers: new Headers(), text: async () => '' }
      return reply(200, method === 'PATCH' ? row(B) : [row(A), row(B)])
    }) as unknown as typeof fetch
    return calls
  }
  const rowOf = (mark: string) => within(screen.getByText(mark).closest('tr')!)

  it('목록 두 줄이 짧은 식별자로 서로 다르게 보인다', async () => {
    serve()
    render(<OperatorTenants />)
    expect(await screen.findByText('#1a2b3c4d')).toBeInTheDocument()
    expect(screen.getByText('#9f8e7d6c')).toBeInTheDocument()
  })

  it('이름이 다른 slug 없는 조직에는 id 표시가 붙지 않는다(#608)', async () => {
    globalThis.fetch = vi.fn(async () => reply(200, [{ ...row(A), name: '바다상점' }, row(B)])) as unknown as typeof fetch
    render(<OperatorTenants />)
    const sea = (await screen.findByText('바다상점')).closest('tr')!
    expect(sea).not.toHaveTextContent('#')
    expect(within(screen.getByText('모래상회').closest('tr')!).queryByText(/^#/)).toBeNull() // 모래상회도 이제 이름이 겹치지 않는다
  })

  it.each(['삭제', '정지'])('%s 확인에 조직 이름과 구분 표시가 나오고, 취소하면 아무것도 보내지 않는다', async (action) => {
    const calls = serve()
    render(<OperatorTenants />)
    await screen.findByText('#9f8e7d6c')

    const opener = rowOf('#9f8e7d6c').getByRole('button', { name: `모래상회 ${action}` })
    await userEvent.click(opener)

    const dialog = await screen.findByRole('alertdialog', { name: `모래상회 ${action}` })
    expect(dialog).toHaveTextContent(`「모래상회」(#9f8e7d6c) 조직을 ${action}`)
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(opener).toHaveFocus()
    expect(calls).toEqual([])
  })

  it.each([
    ['삭제', 'DELETE', `/api/operator/tenants/${B}`],
    ['정지', 'PATCH', `/api/operator/tenants/${B}/suspend`],
  ])('%s 확인을 수락하면 고른 조직에만 보낸다', async (action, method, path) => {
    const calls = serve()
    render(<OperatorTenants />)
    await screen.findByText('#9f8e7d6c')

    await userEvent.click(rowOf('#9f8e7d6c').getByRole('button', { name: `모래상회 ${action}` }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: action }))

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatch(new RegExp(`^${method} .*${path}$`))
  })
})

describe('OperatorTenants — 행 요청 중에는 그 행의 버튼이 막힌다 (#417)', () => {
  it.each(['관리자 초대 링크 만들기', '정지', '삭제'])('「%s」 요청이 끝나기 전에는 그 조직의 버튼이 모두 비활성이다', async (name) => {
    const rows = [
      { id: 't1', name: '첫째', slug: 'a', is_active: true, created_at: null, active_admin_count: 1 },
      { id: 't2', name: '둘째', slug: 'b', is_active: true, created_at: null, active_admin_count: 1 },
    ]
    globalThis.fetch = vi.fn((_url: string, init?: RequestInit) =>
      init?.method && init.method !== 'GET' ? new Promise(() => {}) : Promise.resolve(reply(200, rows))) as unknown as typeof fetch
    render(<OperatorTenants />)
    const row = (await screen.findByText('첫째')).closest('tr')!

    await userEvent.click(within(row).getByRole('button', { name: new RegExp(`${name}$`) }))
    if (name !== '관리자 초대 링크 만들기') await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }))

    within(row).getAllByRole('button').forEach((b) => expect(b).toBeDisabled())
    within(screen.getByText('둘째').closest('tr')!).getAllByRole('button').forEach((b) => expect(b).toBeEnabled())
  })
})

describe('OperatorTenants — 정지 조직 되살리기(#555)', () => {
  const live = { id: 't1', name: '모래상회', slug: 'morae', is_active: true, created_at: null, active_admin_count: 1 }
  const stopped = { id: 't2', name: '바다상점', slug: 'bada', is_active: false, created_at: null, active_admin_count: 1 }

  function serve(reactivate: () => ReturnType<typeof reply>) {
    const state = { rows: [live, { ...stopped }] }
    const bodies: unknown[] = []
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'PATCH' && url.endsWith('/t2/reactivate')) {
        bodies.push(JSON.parse(String(init?.body)))
        const r = reactivate()
        if (r.ok) state.rows = [live, { ...stopped, is_active: true }]
        return r
      }
      return reply(200, state.rows)
    }) as unknown as typeof fetch
    return bodies
  }

  it('정지된 조직 행에만 「되살리기」가 있고, 사유를 적고 확인하면 되살린 뒤 알리고 초점이 그 행으로 돌아온다', async () => {
    const bodies = serve(() => reply(200, { ...stopped, is_active: true }))
    render(<OperatorTenants />)
    await screen.findByText('바다상점')
    expect(screen.queryByRole('button', { name: '모래상회 되살리기' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '바다상점 되살리기' }))
    const dialog = await screen.findByRole('alertdialog', { name: '바다상점 되살리기' })
    expect(bodies).toHaveLength(0) // 확인 전에는 보내지 않는다
    await userEvent.type(within(dialog).getByLabelText('사유 (선택)'), '결제 확인됨')
    await userEvent.click(within(dialog).getByRole('button', { name: '되살리기' }))

    await waitFor(() => expect(bodies).toEqual([{ reason: '결제 확인됨' }]))
    expect(await screen.findByRole('status')).toHaveTextContent('「바다상점」 조직을 되살렸습니다.')
    const row = screen.getByText('바다상점').closest('tr') as HTMLElement
    await waitFor(() => expect(row).toHaveFocus())
    expect(screen.queryByRole('button', { name: '바다상점 되살리기' })).toBeNull() // 되살렸으니 단추가 없다
  })

  it('응답이 올 때 사용자가 다른 곳으로 옮긴 초점은 빼앗지 않는다(#571)', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const state = { rows: [live, { ...stopped }] }
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PATCH' && url.endsWith('/t2/reactivate')) {
        await gate
        state.rows = [live, { ...stopped, is_active: true }]
        return reply(200, { ...stopped, is_active: true })
      }
      return reply(200, state.rows)
    }) as unknown as typeof fetch
    render(<OperatorTenants />)
    await userEvent.click(await screen.findByRole('button', { name: '바다상점 되살리기' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '되살리기' }))
    const other = await screen.findByRole('heading', { name: '조직' })
    other.setAttribute('tabindex', '-1')
    other.focus() // 응답을 기다리는 동안 사용자가 다른 곳으로 옮겼다
    release()
    expect(await screen.findByRole('status')).toHaveTextContent('되살렸습니다')
    expect(other).toHaveFocus()
  })

  it('실패하면 초점이 오류 알림으로 간다(#571)', async () => {
    serve(() => reply(409, { detail: 'x' }))
    render(<OperatorTenants />)
    await userEvent.click(await screen.findByRole('button', { name: '바다상점 되살리기' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '되살리기' }))
    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert).toHaveFocus())
  })

  it('사유는 비어도 본문({reason})은 늘 보낸다', async () => {
    const bodies = serve(() => reply(200, { ...stopped, is_active: true }))
    render(<OperatorTenants />)
    await userEvent.click(await screen.findByRole('button', { name: '바다상점 되살리기' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '되살리기' }))
    await waitFor(() => expect(bodies).toEqual([{ reason: '' }]))
  })

  it('취소하면 아무것도 보내지 않고 단추로 초점이 돌아온다', async () => {
    const bodies = serve(() => reply(200, stopped))
    render(<OperatorTenants />)
    const btn = await screen.findByRole('button', { name: '바다상점 되살리기' })
    await userEvent.click(btn)
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '취소' }))
    expect(bodies).toHaveLength(0)
    expect(btn).toHaveFocus()
  })

  it('이미 정지가 풀린 조직(409)이면 이유를 알리고 목록을 새로 맞춘다', async () => {
    serve(() => reply(409, { detail: 'not suspended' }))
    render(<OperatorTenants />)
    await userEvent.click(await screen.findByRole('button', { name: '바다상점 되살리기' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '되살리기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('정지된 조직이 아닙니다')
  })
})

describe('OperatorTenants — 추가 뒤 한 번만 보이는 키 카드(#684)', () => {
  function serve() {
    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
      ? reply(201, { id: 't2', name: '새상회', is_active: true, tenant_key: 'k', admin_invite_url: 'https://example.test/i', admin_invite_expires_at: '2026-12-07T00:00:00Z' })
      : reply(200, [])) as unknown as typeof fetch
  }

  it.each([
    ['Enter', async () => { await userEvent.type(screen.getByLabelText('조직 이름'), '새상회{Enter}') }],
    ['「추가」 단추', async () => { await userEvent.type(screen.getByLabelText('조직 이름'), '새상회'); await userEvent.click(screen.getByRole('button', { name: '추가' })) }],
  ])('%s 로 제출해도 초점이 키 카드에 닿고, 상태 줄이 한 번만 보인다고 알린다', async (_how, submit) => {
    serve()
    render(<OperatorTenants />)
    await screen.findByText('조직이 없습니다')
    await submit()
    await waitFor(() => expect(screen.getByTestId('created-key')).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent('「새상회」 조직을 추가했습니다. 키와 첫 관리자 링크는 한 번만 보입니다.')
  })
})
