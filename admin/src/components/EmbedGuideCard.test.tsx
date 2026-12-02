import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EmbedGuideCard, { buildIframeCode, buildKeyIframeCode } from './EmbedGuideCard'
import type { FlowOut } from '../generated/model'
import { HttpError } from '../mutator'

const ORIGIN = 'https://flow.example.com'

describe('buildIframeCode', () => {
  it('운영 표(docs/deployment.md)와 같은 iframe 문자열을 만든다', () => {
    expect(buildIframeCode(ORIGIN, 'sandcorp')).toBe(
      '<iframe title="채팅 상담" src="https://flow.example.com/chatbot/sandcorp/" width="400" height="600" style="border:none" allow="microphone"></iframe>',
    )
  })

  it('slug 코드와 키 코드 모두 화면 낭독기가 읽을 이름(title)을 담는다(#415)', () => {
    expect(buildIframeCode(ORIGIN, 'sandcorp')).toContain('title="채팅 상담"')
    expect(buildKeyIframeCode(ORIGIN, '/chatbot/shop/k1/')).toContain('title="채팅 상담"')
  })
})

describe('EmbedGuideCard', () => {
  let writeText: ReturnType<typeof vi.fn>
  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
  })

  it('slug가 있으면 코드를 보여 주고 복사 버튼이 그 코드를 clipboard에 쓴다', async () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin />)
    const code = buildIframeCode(ORIGIN, 'sandcorp')
    expect(screen.getByText('내 사이트에 붙이기')).toBeInTheDocument()
    expect(screen.getByTestId('embed-code')).toHaveTextContent(code)
    await userEvent.click(screen.getByRole('button', { name: /사이트에 붙이기 코드 복사/ }))
    expect(writeText).toHaveBeenCalledWith(code)
    await userEvent.click(screen.getByRole('button', { name: /주소 복사/ }))
    expect(writeText).toHaveBeenCalledWith('https://flow.example.com/chatbot/sandcorp/')
  })

  it('미리보기 링크는 공개 챗봇 주소를 새 탭으로 연다', () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin />)
    const link = screen.getByRole('link', { name: /미리보기/ })
    expect(link).toHaveAttribute('href', 'https://flow.example.com/chatbot/sandcorp/')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('공개 주소가 없으면 코드·복사 대신 공개 주소 정하기 안내를 보인다', () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="" isAdmin />)
    expect(screen.getByText(/공개 주소를 먼저 정하고 저장/)).toBeInTheDocument()
    expect(screen.queryByTestId('embed-code')).toBeNull()
    expect(screen.queryByRole('button', { name: /복사/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /미리보기/ })).toBeNull()
  })

  it('Member는 공개 주소가 없으면 관리자에게 요청하라고 안내한다', () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="" isAdmin={false} />)
    expect(screen.getByText(/관리자가 공개 주소를 정하면/)).toBeInTheDocument()
  })

  it('비밀키를 화면에 내지 않고 서버 서명 안내만 한다', () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin />)
    expect(screen.getByText(/서버에서/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/TENANT_KEY\s*=|sk-/)
  })
})

describe('EmbedGuideCard — 추가 흐름(#247)', () => {
  const flow = (over: object) => ({ id: 'f1', name: '봄 이벤트', is_public: false, embed_key: 'abcd1234', embed_enabled: true, embed_path: '/chatbot/sandcorp/abcd1234/', deployed_version: 1, updated_at: '', ...over }) as never
  let writeText: ReturnType<typeof vi.fn>
  beforeEach(() => { writeText = vi.fn().mockResolvedValue(undefined); Object.assign(navigator, { clipboard: { writeText } }) })

  it('켠 흐름마다 코드 복사를 두고, 켜지 않은 흐름과 기본 흐름은 목록에 없다', async () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin={false}
      flows={[flow({}), flow({ id: 'f2', name: '꺼진 흐름', embed_enabled: false }), flow({ id: 'f3', name: '기본', is_public: true })]} />)
    expect(screen.getByText('봄 이벤트')).toBeInTheDocument()
    expect(screen.queryByText('꺼진 흐름')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '봄 이벤트 코드 복사' }))
    expect(writeText).toHaveBeenCalledWith('<iframe title="채팅 상담" src="https://flow.example.com/chatbot/sandcorp/abcd1234/" width="400" height="600" style="border:none" allow="microphone"></iframe>')
  })

  it('추가 흐름이 없으면 기본 흐름 코드와 따로 「추가 흐름 없음」과 흐름 목록 링크를 보인다(#637)', () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin flows={[]} />)
    expect(screen.getByRole('region', { name: '기본 흐름' })).toHaveTextContent('/chatbot/sandcorp/')
    expect(screen.getByRole('region', { name: '기본 흐름' }).className).toMatch(/whitespace-pre-wrap/)
    expect(screen.getByRole('heading', { name: '추가 흐름' })).toBeInTheDocument()
    expect(screen.getByText('추가 흐름 없음')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /설치 도움/ })).toHaveAttribute('href', '/admin-ui/help/embed')
    expect(screen.getByRole('link', { name: /흐름 목록으로/ })).toHaveAttribute('href', '/tenant/flows')
  })
})

describe('EmbedGuideCard — 허용 사이트(조직 목록, #248)', () => {
  it('Admin이 저장하면 onSaveOrigins로 넘기고 정규화된 값을 보인다', async () => {
    const onSaveOrigins = vi.fn().mockResolvedValue(['https://sandcorp.co.kr'])
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin flows={[]} embedOrigins={[]} onSaveOrigins={onSaveOrigins} />)
    expect(screen.getByText('비어 있음 — 어디서나 허용')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: '허용 사이트' }), 'HTTPS://sandcorp.co.kr/')
    await userEvent.click(screen.getByRole('button', { name: '허용 사이트 저장' }))
    expect(onSaveOrigins).toHaveBeenCalledWith(['HTTPS://sandcorp.co.kr/'])
    await waitFor(() => expect(screen.getByRole('textbox', { name: '허용 사이트' })).toHaveValue('https://sandcorp.co.kr'))
    expect(screen.getByRole('button', { name: /저장됨/ })).toBeInTheDocument()
  })

  it('저장이 거절되면 서버 문구를 보인다', async () => {
    const onSaveOrigins = vi.fn().mockRejectedValue(new HttpError(400, '/api/tenant/config/', { detail: '허용 사이트는 20개까지입니다' }))
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin flows={[]} embedOrigins={[]} onSaveOrigins={onSaveOrigins} />)
    await userEvent.type(screen.getByRole('textbox', { name: '허용 사이트' }), 'https://a.com')
    await userEvent.click(screen.getByRole('button', { name: '허용 사이트 저장' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('허용 사이트는 20개까지입니다')
  })

  it('Member에게는 목록만 보인다', () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin={false} flows={[]} embedOrigins={['https://sandcorp.co.kr']} onSaveOrigins={vi.fn()} />)
    expect(screen.getByText('https://sandcorp.co.kr')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: '허용 사이트' })).toBeNull()
  })
})

const stubClipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true, writable: true })

describe('EmbedGuideCard — 복사 실패', () => {
  const flow = { id: 'f1', name: '상담', embed_enabled: true, is_public: false, embed_path: '/chatbot/shop/k1/' } as FlowOut

  beforeEach(() => {
    stubClipboard({ writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) })
    window.getSelection()?.removeAllRanges()
  })

  it.each([
    ['사이트에 붙이기 코드 복사', buildIframeCode(ORIGIN, 'sandcorp')],
    ['주소 복사', `${ORIGIN}/chatbot/sandcorp/`],
    ['상담 코드 복사', buildKeyIframeCode(ORIGIN, '/chatbot/shop/k1/')],
  ])('「%s」가 거부되면 실패 문구를 보이고 복사할 글을 선택해 둔다', async (button, text) => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin flows={[flow]} />)
    await userEvent.click(screen.getByRole('button', { name: button }))
    expect(await screen.findByRole('alert')).toHaveTextContent('복사하지 못했어요')
    expect(window.getSelection()?.toString()).toBe(text)
    expect(screen.queryByText('✓ 복사됨')).not.toBeInTheDocument()
  })

  it('클립보드 API가 없는 환경(http)에서도 실패 문구를 보인다', async () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin />)
    const user = userEvent.setup()
    stubClipboard(undefined)
    await user.click(screen.getByRole('button', { name: '사이트에 붙이기 코드 복사' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('복사하지 못했어요')
  })

  it('다시 눌러 성공하면 실패 문구가 사라지고 「✓ 복사됨」이 보인다', async () => {
    render(<EmbedGuideCard origin={ORIGIN} slug="sandcorp" isAdmin />)
    await userEvent.click(screen.getByRole('button', { name: '사이트에 붙이기 코드 복사' }))
    await screen.findByRole('alert')
    stubClipboard({ writeText: vi.fn().mockResolvedValue(undefined) })
    await userEvent.click(screen.getByRole('button', { name: '사이트에 붙이기 코드 복사' }))
    expect(await screen.findByText('✓ 복사됨')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
