import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import VisitorsTab from './VisitorsTab'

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
