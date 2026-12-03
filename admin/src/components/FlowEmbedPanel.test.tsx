import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import FlowEmbedPanel from './FlowEmbedPanel'
import { fakeFlowsApi } from '../flowsFakeApi'
import type { FlowOut } from '../generated/model'

const ORIGIN = 'https://flow.example.com'
const flow = (over: Partial<FlowOut> = {}): FlowOut => ({
  id: 'f1', name: '상담', is_public: false, embed_key: 'abcd1234', embed_enabled: false, embed_path: '/chatbot/acme/abcd1234/',
  deployed_version: 1, updated_at: '2026-10-01T09:00:00Z', has_pending_request: false, ...over,
})
const graph = { nodes: [], edges: [] }
const CODE = '<iframe title="채팅 상담" src="https://flow.example.com/chatbot/acme/abcd1234/" width="400" height="600" style="border:none" allow="microphone"></iframe>'

let writeText: ReturnType<typeof vi.fn>
beforeEach(() => { writeText = vi.fn().mockResolvedValue(undefined); Object.assign(navigator, { clipboard: { writeText } }) })
afterEach(() => { vi.unstubAllGlobals() })

describe('FlowEmbedPanel — 사이트에 붙이기 메뉴', () => {
  it('Admin이 켜면 사이트에 붙이기 API를 부르고 바뀐 흐름을 알린다', async () => {
    const fake = fakeFlowsApi({ graph, flows: [flow()] })
    const onChange = vi.fn()
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={onChange} />)
    await userEvent.click(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ embed_enabled: true })))
    expect(fake.calls.find((c) => c.path.endsWith('/flows/f1/embed/'))?.body).toEqual({ enabled: true })
  })

  it('배포 전이면 켤 수 없고 이유를 보인다', () => {
    render(<FlowEmbedPanel flow={flow({ deployed_version: null })} deployed={false} canManage origin={ORIGIN} onChange={vi.fn()} />)
    expect(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' })).toBeDisabled()
    expect(screen.getByText(/배포한 버전이 없어 켤 수 없습니다/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '기본 흐름으로' })).toBeDisabled()
  })

  it('서버가 거절하면 그 이유를 화면에 보인다', async () => {
    fakeFlowsApi({ graph, flows: [flow()], embedStatus: 409 })
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('먼저 배포하세요')
  })

  it('켠 흐름은 코드를 보이고 Member도 복사·미리보기를 쓴다(켜고 끄기·기본 흐름은 못 한다)', async () => {
    render(<FlowEmbedPanel flow={flow({ embed_enabled: true })} deployed canManage={false} origin={ORIGIN} onChange={vi.fn()} />)
    expect(screen.getByTestId('flow-embed-code')).toHaveTextContent(CODE)
    expect(screen.getByTestId('flow-embed-code').className).toMatch(/whitespace-pre-wrap/) // 한 줄로 잘려 보이지 않고 줄이 바뀐다(#608)
    await userEvent.click(screen.getByRole('button', { name: '코드 복사' }))
    expect(writeText).toHaveBeenCalledWith(CODE)
    expect(screen.getByRole('link', { name: /미리보기/ })).toHaveAttribute('href', `${ORIGIN}/chatbot/acme/abcd1234/`)
    expect(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '기본 흐름으로' })).not.toBeInTheDocument()
  })

  it('꺼진 흐름에는 코드도 설명 문장도 없다(#545)', () => {
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={vi.fn()} />)
    expect(screen.queryByTestId('flow-embed-code')).not.toBeInTheDocument()
    expect(screen.queryByText(/붙일 코드가 나타납니다/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '코드 복사' })).not.toBeInTheDocument()
  })

  it('「기본 흐름으로」를 누르면 기본 흐름 API를 부른다', async () => {
    const fake = fakeFlowsApi({ graph, flows: [flow()] })
    const onChange = vi.fn()
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '기본 흐름으로' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ is_public: true })))
    expect(fake.calls.some((c) => c.method === 'POST' && c.path.endsWith('/flows/f1/default/'))).toBe(true)
  })

  it('기본 흐름은 켬/끔 체크박스 없이 「기본 흐름 — 늘 열림」 값으로 보이고 코드를 보이며 「기본 흐름으로」가 없다(#545)', () => {
    render(<FlowEmbedPanel flow={flow({ is_public: true })} deployed canManage origin={ORIGIN} onChange={vi.fn()} />)
    expect(screen.getByText('기본 흐름 — 늘 열림')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: '사이트에 붙이기 켜기' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '기본 흐름 설명' })).toHaveAccessibleDescription(/꺼도 닫히지 않습니다/)
    expect(screen.getByTestId('flow-embed-code')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '기본 흐름으로' })).not.toBeInTheDocument()
  })

  it('허용 사이트가 비면 「조직 목록을 따름」이라고 보인다', () => {
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={vi.fn()} />)
    expect(screen.getByText(/조직 목록을 따름/)).toBeInTheDocument()
  })

  it('Admin이 허용 사이트를 저장하면 줄마다 한 출처로 보내고 바뀐 흐름을 알린다', async () => {
    const fake = fakeFlowsApi({ graph, flows: [flow()] })
    const onChange = vi.fn()
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={onChange} />)
    await userEvent.type(screen.getByRole('textbox', { name: '허용 사이트' }), 'https://Shop.example.com{enter}{enter}https://*.example.org')
    await userEvent.click(screen.getByRole('button', { name: '허용 사이트 저장' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ embed_origins: ['https://shop.example.com', 'https://*.example.org'] })))
    expect(fake.calls.find((c) => c.path.endsWith('/flows/f1/embed-origins/'))?.body).toEqual({ origins: ['https://Shop.example.com', 'https://*.example.org'] })
  })

  it('허용 사이트가 틀리면 서버 문구를 그대로 보인다', async () => {
    fakeFlowsApi({ graph, flows: [flow()], originsStatus: 400 })
    render(<FlowEmbedPanel flow={flow()} deployed canManage origin={ORIGIN} onChange={vi.fn()} />)
    await userEvent.type(screen.getByRole('textbox', { name: '허용 사이트' }), 'http://example.com')
    await userEvent.click(screen.getByRole('button', { name: '허용 사이트 저장' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('허용 사이트 「http://example.com」: http는 localhost·127.0.0.1에만 쓸 수 있습니다')
  })

  it('Member는 허용 사이트를 읽기만 한다', () => {
    render(<FlowEmbedPanel flow={flow({ embed_origins: ['https://shop.example.com'] })} deployed canManage={false} origin={ORIGIN} onChange={vi.fn()} />)
    expect(screen.getByText('https://shop.example.com')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: '허용 사이트' })).toBeNull()
    expect(screen.queryByRole('button', { name: '허용 사이트 저장' })).toBeNull()
  })
})

describe('FlowEmbedPanel — 복사 실패', () => {
  it('클립보드가 거부하면 실패 문구를 보이고 코드 칸을 선택해 둔다', async () => {
    writeText.mockRejectedValue(new Error('NotAllowedError'))
    render(<FlowEmbedPanel flow={flow({ embed_enabled: true })} deployed canManage origin={ORIGIN} onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: '코드 복사' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('복사하지 못했어요')
    expect(window.getSelection()?.toString()).toBe(CODE)
    expect(screen.queryByRole('button', { name: '✓ 복사됨' })).not.toBeInTheDocument()
  })
})

describe('FlowEmbedPanel — 동작 뒤 초점(#475)', () => {
  function Harness({ initial }: { initial: FlowOut }) {
    const [f, setF] = useState(initial)
    return <FlowEmbedPanel flow={f} deployed canManage origin={ORIGIN} onChange={setF} />
  }

  it('사이트에 붙이기를 켜면 초점이 body 로 빠지지 않고 그 칸에 남으며 결과를 알린다', async () => {
    fakeFlowsApi({ graph, flows: [flow()] })
    render(<Harness initial={flow()} />)
    const toggle = screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' })
    await userEvent.click(toggle)
    expect(await screen.findByText(/사이트에 붙이기를 켰습니다/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' })).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent('사이트에 붙이기를 켰습니다')
  })

  it('「기본 흐름으로」를 누르면 단추가 사라지지만 초점은 결과 알림으로 간다', async () => {
    fakeFlowsApi({ graph, flows: [flow()] })
    render(<Harness initial={flow()} />)
    await userEvent.click(screen.getByRole('button', { name: '기본 흐름으로' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: '기본 흐름으로' })).toBeNull())
    await waitFor(() => expect(screen.getByRole('status')).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent('기본 흐름으로 바꿨습니다')
  })

  it('거절돼도 초점이 body 로 빠지지 않고 누른 칸으로 돌아온다', async () => {
    fakeFlowsApi({ graph, flows: [flow()], embedStatus: 409 })
    render(<Harness initial={flow()} />)
    await userEvent.click(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' }))
    await screen.findByRole('alert')
    await waitFor(() => expect(screen.getByRole('checkbox', { name: '사이트에 붙이기 켜기' })).toHaveFocus())
  })
})
