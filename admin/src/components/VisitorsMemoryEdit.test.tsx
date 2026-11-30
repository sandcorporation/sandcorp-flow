import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom'
import VisitorsTab from './VisitorsTab'
import { flushAsync } from '../flushAsync'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** fetch 경계만 대역: api.ts·생성 클라이언트·mutator는 실제 코드가 돈다. */
function stubServer(patch: () => Response) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return patch()
    if (url.endsWith('/memory/')) return json([{ id: 'm1', key: 'a', value: '1' }, { id: 'm2', key: 'b', value: '2' }])
    return json([])
  }))
}

async function renameFirstKeyAndSave(newKey: string) {
  render(
    <MemoryRouter initialEntries={['/tenant/visitors/v1']}>
      <Routes><Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} /></Routes>
    </MemoryRouter>,
  )
  await userEvent.click((await screen.findAllByRole('button', { name: '수정' }))[0])
  const keyInput = screen.getByDisplayValue('a')
  await userEvent.clear(keyInput)
  await userEvent.type(keyInput, newKey)
  await userEvent.click(screen.getByRole('button', { name: '저장' }))
}

afterEach(() => vi.unstubAllGlobals())

describe('방문자 Memory 편집 실패', () => {
  it('있는 key로 바꾸면 서버 문구를 alert로 보여 주고 편집 상태를 둔다', async () => {
    stubServer(() => json({ detail: '같은 key의 Memory가 이미 있습니다.', code: 'memory_key_exists' }, 409))
    await renameFirstKeyAndSave('b')
    expect(await screen.findByRole('alert')).toHaveTextContent('같은 key의 Memory가 이미 있습니다.')
    expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument()
  })

  it('detail이 없는 실패는 기본 문구를 보여 주고, 취소하면 alert가 사라진다', async () => {
    stubServer(() => json({}, 500))
    await renameFirstKeyAndSave('c')
    expect(await screen.findByRole('alert')).toHaveTextContent('Memory를 저장하지 못했습니다.')
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('방문자를 바꾼 뒤의 Memory 편집', () => {
  function renderWithSwitch() {
    render(
      <MemoryRouter initialEntries={['/tenant/visitors/v1']}>
        <Link to="/tenant/visitors/v2">B 방문자</Link>
        <Routes><Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} /></Routes>
      </MemoryRouter>,
    )
  }

  async function saveFirstMemory() {
    await userEvent.click((await screen.findAllByRole('button', { name: '수정' }))[0])
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
  }

  /** 방문자마다 다른 기억을 주는 서버. patch 응답은 부른 쪽이 정한다. */
  function stubTwoVisitors(patch: () => Promise<Response>) {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return patch()
      if (url.endsWith('/v1/memory/')) return json([{ id: 'm1', key: 'a', value: '1' }])
      if (url.endsWith('/v2/memory/')) return json([{ id: 'm9', key: 'bee', value: '9' }])
      return json([])
    }))
  }

  const conflict = () => json({ detail: '같은 key의 Memory가 이미 있습니다.' }, 409)

  it('A에서 난 오류는 B 화면에 남지 않는다', async () => {
    stubTwoVisitors(async () => conflict())
    renderWithSwitch()
    await saveFirstMemory()
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'B 방문자' }))
    expect(await screen.findByText('bee')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '저장' })).not.toBeInTheDocument()
  })

  it('바꾼 뒤에 도착한 A의 실패 응답은 B 화면에 붙지 않는다', async () => {
    let respond: (r: Response) => void = () => {}
    const pending = new Promise<Response>(resolve => { respond = resolve })
    stubTwoVisitors(() => pending)
    renderWithSwitch()
    await saveFirstMemory()

    await userEvent.click(screen.getByRole('link', { name: 'B 방문자' }))
    expect(await screen.findByText('bee')).toBeInTheDocument()
    await act(async () => { respond(conflict()); await flushAsync() })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('편집 칸은 접근성 이름으로 찾을 수 있다', async () => {
    stubTwoVisitors(async () => conflict())
    renderWithSwitch()
    await userEvent.click(await screen.findByRole('button', { name: '수정' }))
    expect(screen.getByRole('textbox', { name: '기억 키' })).toHaveValue('a')
    expect(screen.getByRole('textbox', { name: '기억 값' })).toHaveValue('1')
  })
})

describe('방문자 Memory 행 요청 중에는 그 행의 버튼이 막힌다 (#417)', () => {
  function stubPendingWrites() {
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method && init.method !== 'GET') return new Promise<Response>(() => {})
      return Promise.resolve(json(url.endsWith('/memory/') ? [{ id: 'm1', key: 'a', value: '1' }] : []))
    }))
  }
  const open = () => render(
    <MemoryRouter initialEntries={['/tenant/visitors/v1']}>
      <Routes><Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} /></Routes>
    </MemoryRouter>,
  )

  it.each([['삭제', null], ['저장', '수정']])('「%s」 요청 중에는 그 행의 버튼이 모두 비활성이다', async (name, before) => {
    stubPendingWrites()
    open()
    const row = (await screen.findByText('a')).closest('tr')!
    if (before) await userEvent.click(within(row).getByRole('button', { name: before }))
    await userEvent.click(within(row).getByRole('button', { name: name as string }))
    within(row).getAllByRole('button').forEach((b) => expect(b).toBeDisabled())
  })
})
