/**
 * 11바퀴(#634): 설정 폼의 오류 신호는 화면에 하나이고, 전체 저장은 받은 값에서 달라진 필드만 보낸다 — 다른 관리자가 바꾼 칸이 되돌아가지 않는다.
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ConfigTab from './ConfigTab'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** 부분 PATCH 를 받는 서버 대역: 보낸 필드만 바꾸고 지금 설정 전체를 돌려준다. */
function server() {
  const config: Record<string, unknown> = { model_id: 'm', system_prompt: 's', agent_display_name: '상담원', webhook_url: '', webhook_type: '', welcome_message: '처음', brand_name: '모래', slug: 'sand', llm_provider_type: '' }
  const patches: Record<string, unknown>[] = []
  let gate: Promise<void> = Promise.resolve()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    if (url.includes('/members/me')) return json({ id: 'm1', role: 'admin', tenant_name: '모래상회' })
    if (url.includes('/api/tenant/slug/')) return json({ detail: 'Slug already taken' }, 400)
    if (url.includes('/api/tenant/config/')) {
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body))
        patches.push(body)
        await gate
        Object.assign(config, body)
      }
      return json({ ...config })
    }
    return json([])
  }))
  return { config, patches, hold: () => { let open = () => {}; gate = new Promise<void>((resolve) => { open = resolve }); return () => open() } }
}

const open = (section = 'general') => render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
const save = () => userEvent.click(screen.getByRole('button', { name: /저장$/ }))
const brand = () => screen.getByLabelText('브랜드 텍스트')

beforeEach(() => { sessionStorage.setItem('agent_access', 'tok'); setRole(null) })
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear() })

describe('설정 폼의 오류 신호(#634)', () => {
  it.each([
    ['비밀 저장', async () => { type(screen.getByLabelText('비밀 이름'), 'API_KEY'); type(screen.getByLabelText('비밀 값'), '12345678') }],
    ['도메인 추가', async () => { type(screen.getByLabelText('허용 도메인 패턴'), 'api.example.com') }],
  ])('공개 주소 저장이 거절된 뒤 「%s」를 누르면 앞 오류가 사라진다', async (button, fill) => {
    server()
    open('security')
    type(await screen.findByLabelText('조직 공개 주소'), 'taken')
    await userEvent.click(screen.getByRole('button', { name: '공개 주소 저장' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('이미 쓰는 주소')

    await userEvent.click(screen.getByRole('tab', { name: /비밀/ }))
    await screen.findByLabelText('비밀 이름')
    await fill()
    await userEvent.click(screen.getByRole('button', { name: button }))
    await userEvent.click(screen.getByRole('tab', { name: /보안/ }))

    expect(screen.getByLabelText('조직 공개 주소')).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText(/이미 쓰는 주소/)).toBeNull()
  })
})

// 「다른 관리자」는 화면을 연 뒤 서버 값을 바꾸는 것으로 나타낸다. 두 사람이 함께 여는 길은 e2e(a11y-loop11)가 본다.
describe('전체 저장은 바뀐 필드만 보낸다(#634)', () => {
  it('다른 관리자가 바꾼 칸은 되돌리지 않고, 저장한 화면에 그 값이 보인다', async () => {
    const { config, patches } = server()
    open()
    await screen.findByLabelText('브랜드 텍스트')
    config.brand_name = '다른 관리자의 상호'
    type(screen.getByLabelText('환영 메시지'), '어서 오세요')
    await save()

    await waitFor(() => expect(brand()).toHaveValue('다른 관리자의 상호'))
    expect(patches).toEqual([{ welcome_message: '어서 오세요' }])
    expect(config).toMatchObject({ brand_name: '다른 관리자의 상호', welcome_message: '어서 오세요' })
  })

  it('같은 필드를 고치면 나중 저장이 남는다', async () => {
    const { config } = server()
    open()
    await screen.findByLabelText('브랜드 텍스트')
    config.brand_name = '먼저 저장한 값'
    type(brand(), '나중 값')
    await save()

    await waitFor(() => expect(config.brand_name).toBe('나중 값'))
    expect(brand()).toHaveValue('나중 값')
  })

  it('저장이 가는 동안 고친 칸은 응답이 덮지 않고, 다음 저장에 담긴다', async () => {
    const { patches, hold } = server()
    open()
    type(await screen.findByLabelText('브랜드 텍스트'), '첫 값')
    const release = hold()
    await save()
    await waitFor(() => expect(patches).toHaveLength(1))
    type(brand(), '다음 값')
    release()
    await screen.findByRole('button', { name: '✓ 저장됨' })
    expect(brand()).toHaveValue('다음 값')

    await userEvent.click(screen.getByRole('button', { name: /저장/ }))
    await waitFor(() => expect(patches[patches.length - 1]).toEqual({ brand_name: '다음 값' }))
  })
})
