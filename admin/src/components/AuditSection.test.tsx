/** 설정 > 연결 기록(#552): 읽기 전용 표 — 기록 있음·없음·불러오기 실패·더 보기. fetch 경계만 대역이다. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import AuditSection from './AuditSection'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const ev = (id: number, over: Record<string, unknown> = {}) => ({
  id, created_at: '2026-06-22T21:50:00Z', tool: 'upload_document', user_sub: 'sub-abcdef123456', client_id: 'claude-connector', jti: 'j', arguments: {},
  result_code: 'ok', confirm_stage: null, legacy_scope: false, ...over,
})
const stub = (pages: (() => Response)[]) => {
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(url); return (pages.shift() ?? (() => json({ items: [], next_cursor: null })))() }))
  return urls
}
afterEach(() => vi.unstubAllGlobals())

describe('연결 기록(#552)', () => {
  it('표 머리는 시각·도구·결과·누가이고, 행마다 한국어 결과와 계정 끝자리를 읽는다', async () => {
    stub([() => json({ items: [ev(2, { tool: 'create_flow' }), ev(1, { result_code: 'forbidden', tool: 'delete_document' })], next_cursor: null })])
    render(<AuditSection />)
    expect(await screen.findByRole('heading', { name: '연결 기록' })).toBeInTheDocument()
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['시각', '도구', '결과', '누가'])
    const rows = screen.getAllByTestId('audit-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('흐름 만들기') // 도구 이름 create_flow 는 한국어 이름표로(#575) — 원문은 툴팁
    expect(rows[0]).not.toHaveTextContent('create_flow')
    expect(rows[0].querySelector('[title="create_flow"]')).not.toBeNull()
    expect(rows[1]).toHaveTextContent('문서 삭제')
    expect(rows[0]).toHaveTextContent('성공')
    expect(rows[0]).toHaveTextContent('계정 …123456')
    expect(rows[0]).toHaveTextContent('연결 앱 …nector') // 클라이언트 이름 원문은 보이지 않고 툴팁에 있다
    expect(rows[0]).not.toHaveTextContent('claude-connector')
    expect(rows[0].querySelector('[title="claude-connector"]')).not.toBeNull()
    expect(rows[1]).toHaveTextContent('실패')
    expect(rows[1].querySelector('[data-code]')).toHaveAttribute('data-code', 'forbidden')
  })

  it('기록이 없으면 빈 상태 한 줄이다 — 표도 설명 문장도 없다', async () => {
    stub([() => json({ items: [], next_cursor: null })])
    render(<AuditSection />)
    expect(await screen.findByText('연결 기록이 없습니다.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('불러오지 못하면 오류와 「다시 시도」가 보이고, 다시 시도하면 표가 나온다', async () => {
    stub([() => json({}, 500), () => json({ items: [ev(1)], next_cursor: null })])
    render(<AuditSection />)
    expect(await screen.findByRole('alert')).toHaveTextContent('연결 기록을 불러오지 못했습니다')
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByTestId('audit-row')).toBeInTheDocument()
  })

  it('다음 쪽이 있으면 「더 보기」로 이어 붙이고, 끝나면 단추가 사라진다', async () => {
    const urls = stub([() => json({ items: [ev(2)], next_cursor: 'c1' }), () => json({ items: [ev(1)], next_cursor: null })])
    render(<AuditSection />)
    await screen.findByTestId('audit-row')
    await userEvent.click(screen.getByRole('button', { name: '더 보기' }))
    expect(await screen.findAllByTestId('audit-row')).toHaveLength(2)
    expect(urls[1]).toContain('cursor=c1')
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull()
  })
})
