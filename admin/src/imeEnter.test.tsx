import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import HitlTab from './components/HitlTab'
import DocumentsTab from './components/DocumentsTab'
import KnowledgeGraphTab from './components/KnowledgeGraphTab'
import SecretsSection from './components/SecretsSection'
import VisitorsTab from './components/VisitorsTab'
import { flushAsync } from './flushAsync'

// 한글 조합을 끝내는 Enter(isComposing)는 전송·저장·검색을 하지 않는다(#724).

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** fetch·EventSource 경계만 대역. 요청을 「메서드 주소」로 남긴다. */
function stubServer(reply: (url: string, method: string) => unknown) {
  const calls: string[] = []
  vi.stubGlobal('EventSource', class { onmessage = null; onerror = null; addEventListener() {}; close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url}`)
    return json(reply(url, method))
  }))
  return (pattern: RegExp) => calls.filter((c) => pattern.test(c)).length
}

/** 조합 중 Enter 는 아무 요청도 내지 않고, 조합이 끝난 Enter 는 요청 하나를 낸다. */
async function expectEnterSendsOnlyAfterComposition(input: HTMLElement, sent: () => number) {
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  await flushAsync()
  expect(sent()).toBe(0)
  fireEvent.keyDown(input, { key: 'Enter', isComposing: false })
  await flushAsync()
  expect(sent()).toBe(1)
}

afterEach(() => vi.unstubAllGlobals())

describe('한글 조합 중 Enter', () => {
  it('상담원 답을 보내지 않는다', async () => {
    const escalation = {
      id: 'e1', session_id: 's1', trigger_type: 'ai', reason: '도움 요청', status: 'claimed',
      claimed_by_me: true, created_at: '2026-06-22T00:00:00Z',
    }
    const count = stubServer((url, method) =>
      method === 'GET' && url.includes('/escalations') && !url.includes('/messages') ? [escalation] : [])
    render(<MemoryRouter><HitlTab /></MemoryRouter>)
    const input = await screen.findByRole('textbox', { name: '손님에게 보낼 답' })
    fireEvent.change(input, { target: { value: '안녕하세요' } })
    await flushAsync()
    await expectEnterSendsOnlyAfterComposition(input, () => count(/^POST .*(?<!typing\/?)$/))
  })

  it('문서 이름을 저장하지 않는다', async () => {
    const doc = { id: 'd1', name: 'a.txt', status: 'done', error_message: '' }
    const count = stubServer((url, method) =>
      method !== 'GET' ? doc : url.endsWith('/documents/') ? [doc] : { freshness: 'fresh' })
    render(<DocumentsTab />)
    fireEvent.click(await screen.findByRole('button', { name: /a\.txt.*수정|수정/ }))
    const input = screen.getByRole('textbox', { name: '문서 이름 수정' })
    fireEvent.change(input, { target: { value: '약관' } })
    await expectEnterSendsOnlyAfterComposition(input, () => count(/^(PATCH|PUT) /))
  })

  it('지식 그래프를 검색하지 않는다', async () => {
    const count = stubServer(() => ({ nodes: [], edges: [] }))
    render(<MemoryRouter><KnowledgeGraphTab /></MemoryRouter>)
    const input = await screen.findByRole('textbox', { name: '낱말 검색' })
    fireEvent.change(input, { target: { value: '환불' } })
    await expectEnterSendsOnlyAfterComposition(input, () => count(/[?&]q=/))
  })

  it('허용 도메인을 추가하지 않는다', async () => {
    const count = stubServer((_url, method) =>
      method === 'POST' ? { id: 'd1', pattern: 'api.example.com', created_at: '' } : [])
    render(<MemoryRouter><SecretsSection isAdmin /></MemoryRouter>)
    const input = await screen.findByRole('textbox', { name: '허용 도메인 패턴' })
    fireEvent.change(input, { target: { value: 'api.example.com' } })
    await flushAsync()
    await expectEnterSendsOnlyAfterComposition(input, () => count(/^POST /))
  })

  it('손님을 검색하지 않는다', async () => {
    const count = stubServer(() => [])
    render(<MemoryRouter><VisitorsTab /></MemoryRouter>)
    const input = await screen.findByRole('textbox', { name: '손님 ID 검색' })
    fireEvent.change(input, { target: { value: '한글' } })
    await flushAsync()
    await expectEnterSendsOnlyAfterComposition(input, () => count(/[?&]search=/))
  })
})
