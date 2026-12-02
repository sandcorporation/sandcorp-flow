/** 비밀·허용 도메인(#541): 목록별 오류 상태, 영어 서버 문구는 일반 한국어 문구로. fetch 경계만 대역이다. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import SecretsSection from './SecretsSection'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
afterEach(() => vi.unstubAllGlobals())

type Handler = (url: string, method: string) => Response | undefined
function serve(h: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const m = init?.method ?? 'GET'
    return h(url, m) ?? json([])
  }))
}

describe('목록별 오류(#541)', () => {
  it('허용 도메인 조회가 실패해도 비밀 목록은 보이고, 못 받은 도메인은 「없음」이 아니다 — 도메인을 추가해 재조회가 성공하면 오류가 사라진다', async () => {
    let domainsFail = true
    const domains: { id: string; pattern: string; created_at: string }[] = []
    serve((url, m) => {
      if (url.includes('/secrets/') && m === 'GET') return json([{ name: 'CRM_TOKEN', created_at: '', updated_at: '' }])
      if (url.includes('/allowed-domains/') && m === 'GET') {
        if (domainsFail) return json({}, 500)
        return json(domains)
      }
      if (url.includes('/allowed-domains/') && m === 'POST') { domains.push({ id: 'd1', pattern: 'api.example.com', created_at: '' }); domainsFail = false; return json(domains[0], 201) }
      return undefined
    })
    render(<SecretsSection isAdmin />)
    expect(await screen.findByRole('alert')).toHaveTextContent('불러오지 못했습니다')
    expect(await screen.findByText('CRM_TOKEN')).toBeInTheDocument()
    expect(screen.queryByText('등록된 도메인이 없습니다.')).toBeNull() // 못 받은 목록을 「없음」으로 보이지 않는다

    await userEvent.type(screen.getByRole('textbox', { name: '허용 도메인 패턴' }), 'api.example.com')
    await userEvent.click(screen.getByRole('button', { name: '도메인 추가' }))
    expect(await screen.findByText('api.example.com')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull() // 도메인 쪽 오류가 지워졌다
  })

  it('비밀 쪽이 계속 실패하면 도메인이 성공해도 그 오류는 남는다', async () => {
    serve((url, m) => {
      if (url.includes('/secrets/') && m === 'GET') return json({}, 500)
      return undefined
    })
    render(<SecretsSection isAdmin />)
    expect(await screen.findByRole('alert')).toHaveTextContent('불러오지 못했습니다')
    expect(await screen.findByText('등록된 도메인이 없습니다.')).toBeInTheDocument()
    expect(screen.queryByText('등록된 비밀이 없습니다.')).toBeNull()
  })

  it('영어 서버 문구(422)는 일반 한국어 문구로, 한국어 서버 문구는 그대로 보인다', async () => {
    let detail = 'Invalid secret name'
    serve((url, m) => (url.includes('/secrets/') && m === 'PUT' ? json({ detail }, 422) : undefined))
    render(<SecretsSection isAdmin />)
    await userEvent.type(await screen.findByRole('textbox', { name: '비밀 이름' }), 'bad name')
    await userEvent.type(screen.getByLabelText('비밀 값'), 'abcdefgh')
    await userEvent.click(screen.getByRole('button', { name: '비밀 저장' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).not.toMatch(/Invalid/)
    expect(alert).toHaveTextContent('못')

    detail = '이름 형식이 맞지 않습니다.'
    await userEvent.type(screen.getByLabelText('비밀 값'), 'abcdefgh')
    await userEvent.click(screen.getByRole('button', { name: '비밀 저장' }))
    await within(document.body).findByText('이름 형식이 맞지 않습니다.')
  })
})
