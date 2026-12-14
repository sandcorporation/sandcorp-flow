import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRef } from 'react'
import { render, act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ChatWidget from './ChatWidget'
import type { ChatWidgetHandle } from './ChatWidget'
import { realTransport } from '../transport'
import type { ChatTransport, EventSourceLike } from '../transport'

afterEach(() => vi.unstubAllGlobals())

// 결정적 mock 트랜스포트 — 전역 EventSource 덮어쓰기 대신 주입한다(175: 트랜스포트 주입).
class MockEventSource implements EventSourceLike {
  listeners: Record<string, ((e: { data: string }) => void)[]> = {}
  onerror: ((ev: unknown) => void) | null = null
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    (this.listeners[type] ||= []).push(fn)
  }
  closed = false
  close() { this.closed = true }
  emit(type: string, data: unknown) {
    this.dispatch(type, { data: JSON.stringify(data) })
  }
  /** 연결 끊김 — 브라우저는 data 없는 error 이벤트를 낸다. */
  disconnect() {
    this.dispatch('error', {} as { data: string })
  }
  // 브라우저처럼 `error` 타입은 서버가 이름 붙여 보낸 것이든 연결 오류든 onerror 도 함께 부른다.
  private dispatch(type: string, event: { data: string }) {
    if (this.closed) return
    ;(this.listeners[type] || []).forEach(fn => fn(event))
    if (type === 'error') this.onerror?.(event)
  }
}

function makeTransport() {
  const es = new MockEventSource()
  const sent: { sessionId: string; content: string }[] = []
  const transport: ChatTransport = {
    createEventSource: () => es,
    postMessage: async (sessionId, content) => { sent.push({ sessionId, content }) },
  }
  return { es, sent, transport }
}

describe('ChatWidget (주입 트랜스포트)', () => {
  it('한글 조합 중 Enter 는 보내지도 막지도 않고, 조합이 끝난 Enter 는 한 번 보낸다(#724)', async () => {
    const { es, sent, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => es.emit('connected', { session_id: 's1' }))
    const input = screen.getByRole('textbox')
    await userEvent.type(input, '안녕')

    // fireEvent 는 preventDefault 가 불렸으면 false 를 돌려준다.
    let passed = false
    act(() => { passed = fireEvent.keyDown(input, { key: 'Enter', isComposing: true }) })
    expect(passed).toBe(true)
    expect(sent).toEqual([])
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter', isComposing: false }) })
    expect(sent).toEqual([{ sessionId: 's1', content: '안녕' }])
  })

  it('assistant 메시지는 마크다운으로, user 메시지는 평문으로 렌더한다', () => {
    const { es, transport } = makeTransport()
    const { container } = render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => {
      es.emit('connected', {
        session_id: 's1',
        history: [
          { role: 'assistant', content: '**굵게** 답변' },
          { role: 'user', content: '**평문** 질문' },
        ],
      })
    })

    const assistantBubble = container.querySelector('[data-role="assistant"]')!
    expect(assistantBubble.querySelector('strong')).toHaveTextContent('굵게')

    const userBubble = container.querySelector('[data-role="user"]')!
    expect(userBubble.querySelector('strong')).toBeNull()
    expect(userBubble).toHaveTextContent('**평문** 질문')
  })

  it('모든 말풍선(방문자·AI·상담원·시스템·흘러오는 답)은 긴 낱말을 말풍선 안에서 접는다', () => {
    const { es, transport } = makeTransport()
    const { container } = render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => {
      es.emit('connected', {
        session_id: 's1',
        history: ['user', 'assistant', 'human_agent', 'system'].map(role => ({ role, content: 'A'.repeat(200) })),
      })
      es.emit('token', { content: 'B'.repeat(200) })
    })

    for (const role of ['user', 'assistant', 'human_agent', 'system']) {
      expect(container.querySelector<HTMLElement>(`[data-role="${role}"]`)!.style.overflowWrap).toBe('anywhere')
    }
    expect(screen.getByText('B'.repeat(200)).parentElement!.style.overflowWrap).toBe('anywhere')
  })

  it('스트리밍 토큰이 누적되며 라이브로 마크다운 렌더된다(닫히면 서식)', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { es.emit('connected', { session_id: 's1' }) })

    act(() => { es.emit('token', { content: '**굵게' }) })
    expect(document.querySelector('strong')).toBeNull()

    act(() => { es.emit('token', { content: '** 입니다' }) })
    expect(document.querySelector('strong')).toHaveTextContent('굵게')
  })

  it('imperative send(text)로 메시지를 보낸다(추천 칩용)', () => {
    const { es, sent, transport } = makeTransport()
    const ref = createRef<ChatWidgetHandle>()
    render(<ChatWidget ref={ref} slug="t" visitorId="v" transport={transport} />)
    act(() => { es.emit('connected', { session_id: 's1' }) })

    act(() => { ref.current!.send('안녕') })

    expect(sent).toEqual([{ sessionId: 's1', content: '안녕' }])
  })
})

describe('ChatWidget — 흐름 키(#246)', () => {
  it('키가 있으면 stream 주소에 flow=를 붙이고, 없으면 붙이지 않는다', () => {
    const urls: string[] = []
    const transport: ChatTransport = {
      createEventSource: (url) => { urls.push(url); return new MockEventSource() },
      postMessage: async () => {},
    }
    render(<ChatWidget slug="shop" visitorId="v" flowKey="ab12cd34" transport={transport} />)
    render(<ChatWidget slug="shop" visitorId="v" transport={transport} />)
    expect(urls[0]).toContain('&flow=ab12cd34')
    expect(urls[1]).not.toContain('flow=')
  })

  it('메시지가 「열려 있지 않음」으로 막히면 안내를 보이고 입력을 막는다', async () => {
    const es = new MockEventSource()
    const transport: ChatTransport = {
      createEventSource: () => es,
      postMessage: async () => 'closed',
    }
    const ref = createRef<ChatWidgetHandle>()
    const { findByText, getByPlaceholderText } = render(
      <ChatWidget ref={ref} slug="shop" visitorId="v" flowKey="ab12cd34" transport={transport} />
    )
    act(() => { es.emit('connected', { session_id: 's1' }) })
    await act(async () => { ref.current!.send('안녕') })
    expect(await findByText('지금 열려 있지 않은 상담입니다.')).toBeTruthy()
    expect((getByPlaceholderText('메시지를 입력하세요...') as HTMLTextAreaElement).disabled).toBe(true)
  })
})

const FAILED_SEND = '메시지를 보내지 못했습니다. 잠시 후 다시 보내 주세요.'
const FAILED_TURN = '응답 생성 중 오류가 발생했습니다. 다시 시도해 주세요.'

function renderConnected(transport: ChatTransport, es: MockEventSource) {
  const ref = createRef<ChatWidgetHandle>()
  render(<ChatWidget ref={ref} slug="t" visitorId="v" transport={transport} />)
  act(() => { es.emit('connected', { session_id: 's1' }) })
  return ref
}
const textbox = () => screen.getByRole('textbox', { name: '메시지' }) as HTMLTextAreaElement

describe('ChatWidget — 전송 실패·턴 실패(#384)', () => {
  it.each([429, 500])('전송이 %i 면 문구를 알리고, 쓰던 글을 돌려줘 다시 보낼 수 있다', async (httpStatus) => {
    // 실제 기본 transport 의 postMessage 를 그대로 쓰고 HTTP 경계(fetch)만 바꾼다.
    const fetchMock = vi.fn(async () => new Response('{}', { status: httpStatus }))
    vi.stubGlobal('fetch', fetchMock)
    const es = new MockEventSource()
    renderConnected({ createEventSource: () => es, postMessage: realTransport.postMessage }, es)

    await userEvent.type(textbox(), '안녕{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED_SEND)
    expect(screen.queryByText(/AI가 응답 중/)).toBeNull()
    expect(textbox()).toBeEnabled()
    expect(textbox()).toHaveValue('안녕')
    await userEvent.type(textbox(), '{Enter}')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('네트워크 오류도 같고, 다시 보내 성공하면 문구가 사라진다', async () => {
    const es = new MockEventSource()
    let fail = true
    const ref = renderConnected({
      createEventSource: () => es,
      postMessage: async () => { if (fail) throw new TypeError('Failed to fetch') },
    }, es)

    await act(async () => { ref.current!.send('안녕') })
    expect(screen.getByRole('alert')).toHaveTextContent(FAILED_SEND)

    fail = false
    await act(async () => { ref.current!.send('안녕') })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('서버 error 이벤트(턴 실패)는 문구를 알리고 연결을 둔 채 입력을 다시 연다', async () => {
    const { es, sent, transport } = makeTransport()
    const ref = renderConnected(transport, es)
    await act(async () => { ref.current!.send('안녕') })
    act(() => { es.emit('token', { content: '반쯤 온 답' }) })

    act(() => { es.emit('error', { type: 'error', message: FAILED_TURN }) })

    expect(screen.getByRole('alert')).toHaveTextContent(FAILED_TURN)
    expect(screen.queryByText(/AI가 응답 중|반쯤 온 답/)).toBeNull()
    expect(textbox()).toBeEnabled()
    expect(es.closed).toBe(false)
    await act(async () => { ref.current!.send('다시') })
    expect(sent.map(m => m.content)).toEqual(['안녕', '다시'])
  })

  it('error 이벤트가 전송 응답보다 먼저 와도 「AI가 응답 중」이 남지 않는다', async () => {
    const es = new MockEventSource()
    let accept!: () => void
    const ref = renderConnected({
      createEventSource: () => es,
      postMessage: () => new Promise<void>(resolve => { accept = resolve }),
    }, es)
    act(() => { ref.current!.send('안녕') })

    act(() => { es.emit('error', { type: 'error', message: FAILED_TURN }) })
    await act(async () => { accept() })

    expect(screen.queryByText(/AI가 응답 중/)).toBeNull()
  })

  it('연결이 끊기면(data 없는 error) 연결 문구를 알리고 입력을 막고, 「다시 연결」을 보인다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)

    act(() => { es.disconnect() })

    expect(screen.getByRole('alert')).toHaveTextContent('연결이 끊겼습니다.')
    expect(textbox()).toBeDisabled()
    expect(es.closed).toBe(true)
    expect(screen.getByRole('button', { name: '다시 연결' })).toBeInTheDocument()
  })
})

describe('ChatWidget — 화면 낭독기(#384)', () => {
  it('메시지 목록은 log live 영역이라 새 답과 상태 문구가 그 안에 붙고, 입력 이름은 「메시지」다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    const log = screen.getByRole('log')

    act(() => { es.emit('hitl_start', {}) })
    act(() => { es.emit('hitl_message', { content: '상담원입니다' }) })

    expect(log).toHaveTextContent('상담원과 연결 중입니다')
    expect(log).toHaveTextContent('상담원입니다')
    expect(textbox()).toBeEnabled()
  })

  it('토큰이 흘러오는 중에는 log 를 busy 로 두고, 끝나면 푼다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)

    act(() => { es.emit('token', { content: '답' }) })
    expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'true')

    act(() => { es.emit('done', {}) })
    expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'false')
  })

  it('닫힌 상담 안내는 status 로 알린다', async () => {
    const es = new MockEventSource()
    const ref = renderConnected({ createEventSource: () => es, postMessage: async () => 'closed' }, es)
    await act(async () => { ref.current!.send('안녕') })
    expect(screen.getByRole('status')).toHaveTextContent('지금 열려 있지 않은 상담입니다.')
  })
})

describe('ChatWidget — 머리말·초점·연결 끊김(#468)', () => {
  it('상담원이 답하기 전에는 「상담원 연결 중」, 답한 뒤에는 「상담원 상담 중」, 넘기면 「AI 상담」이다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    expect(screen.getByText('AI 상담')).toBeInTheDocument()

    act(() => { es.emit('hitl_start', {}) })
    expect(screen.getByText('상담원 연결 중')).toBeInTheDocument()

    act(() => { es.emit('hitl_message', { content: '안녕하세요' }) })
    expect(screen.getByText('상담원 상담 중')).toBeInTheDocument()
    expect(screen.queryByText('상담원 연결 중')).toBeNull()

    act(() => { es.emit('hitl_end', {}) })
    expect(screen.getByText('AI 상담')).toBeInTheDocument()
  })

  it('브랜드 이름이 있는 머리말도 같고, 새로 상담원을 부르면 다시 「연결 중」이다', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { es.emit('connected', { session_id: 's1', brand_name: '봄 카페' }) })
    act(() => { es.emit('hitl_start', {}) })
    act(() => { es.emit('hitl_message', { content: '안녕하세요' }) })
    expect(screen.getByText('봄 카페')).toBeInTheDocument()
    expect(screen.getByText('상담원 상담 중')).toBeInTheDocument()

    act(() => { es.emit('hitl_end', {}) })
    act(() => { es.emit('hitl_start', {}) })
    expect(screen.getByText('상담원 연결 중')).toBeInTheDocument()
  })

  it('새로고침해 열었는데 상담원이 이미 들어온 대화면 처음부터 「상담원 상담 중」이다', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => {
      es.emit('connected', { session_id: 's1', is_hitl: true, agent_joined: true, history: [{ role: 'user', content: '도와주세요' }, { role: 'human_agent', content: '네' }] })
    })
    expect(screen.getByText('상담원 상담 중')).toBeInTheDocument()
  })

  it('입력칸에 초점이 가면 초점 링이 보이고, 벗어나면 사라진다', async () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    expect(textbox()).toHaveFocus() // 처음 열면 입력칸에 초점이 간다(#548)
    act(() => textbox().blur())
    expect(textbox().style.boxShadow).toBe('')

    await userEvent.click(textbox())
    expect(textbox()).toHaveFocus()
    expect(textbox().style.boxShadow).not.toBe('')
    expect(textbox().style.borderColor).not.toBe('')

    await userEvent.tab()
    expect(textbox().style.boxShadow).toBe('')
  })

  it('답이 흐르는 도중 연결이 끊기면 반쯤 온 답·입력 중 표시를 거두고 연결 문구를 알린다', async () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    await userEvent.type(textbox(), '안녕{Enter}')
    act(() => { es.emit('token', { content: '반쯤 온' }) })
    expect(screen.getByText(/반쯤 온/)).toBeInTheDocument()

    act(() => { es.disconnect() })

    expect(screen.queryByText(/반쯤 온/)).toBeNull()
    expect(screen.queryByText(/AI가 응답 중/)).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('연결이 끊겼습니다.')
  })

  describe('처음부터 연결하지 못했을 때(신원 확인 값 hash, #549)', () => {
    const ADDRESS = '이 주소로는 상담을 열 수 없습니다. 사이트 관리자에게 알려 주세요.'
    const RETRY = '연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'

    it('신원 확인을 쓰는 조직인데 주소에 hash 가 없을 때만 주소 문구다', () => {
      const { es, transport } = makeTransport()
      render(<ChatWidget slug="t" visitorId="v" identityRequired transport={transport} />)
      act(() => { es.disconnect() })
      expect(screen.getByRole('alert')).toHaveTextContent(ADDRESS)
      expect(screen.getByRole('alert')).not.toHaveTextContent('hash')
    })

    it('신원 확인을 쓰지 않는 조직이면 hash 가 없어도 「잠시 뒤 다시」다(주소 탓이 아니다)', () => {
      const { es, transport } = makeTransport()
      render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
      act(() => { es.disconnect() })
      expect(screen.getByRole('alert')).toHaveTextContent(RETRY)
      expect(screen.getByRole('alert')).not.toHaveTextContent(/hash|주소/)
    })

    it('hash 가 있으면 신원 확인 조직이어도 「잠시 뒤 다시」다', () => {
      const { es, transport } = makeTransport()
      render(<ChatWidget slug="t" visitorId="v" hash="abc" identityRequired transport={transport} />)
      act(() => { es.disconnect() })
      expect(screen.getByRole('alert')).toHaveTextContent(RETRY)
    })

    it('한 번 붙었다가 끊기면 기존 연결 문구다', () => {
      const { es, transport } = makeTransport()
      renderConnected(transport, es)
      act(() => { es.disconnect() })
      expect(screen.getByRole('alert')).toHaveTextContent('연결이 끊겼습니다.')
    })
  })
})

describe('ChatWidget — 사람이 대화를 마침(#471)', () => {
  it('hitl_closed 가 오면 「대화를 마쳤습니다.」를 남기고 입력·전송을 막는다', async () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_start', {}) })
    act(() => { es.emit('hitl_message', { content: '안녕하세요' }) })

    act(() => { es.emit('hitl_closed', {}) })

    expect(screen.getByRole('log')).toHaveTextContent('대화를 마쳤습니다.')
    expect(screen.getByText('대화 종료')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: '전송' })).toBeNull()
    expect(screen.queryByText(/AI 상담으로 전환/)).toBeNull()
  })

  it('끝난 뒤에는 imperative send 로도 보내지 않는다', () => {
    const { es, sent, transport } = makeTransport()
    const ref = renderConnected(transport, es)
    act(() => { es.emit('hitl_closed', {}) })

    act(() => { ref.current!.send('아직 있어요') })

    expect(sent).toEqual([])
  })

  it('AI 로 넘김(hitl_end)과 구별된다: hitl_end 는 입력을 계속 열어 둔다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_start', {}) })
    act(() => { es.emit('hitl_end', {}) })

    expect(textbox()).toBeEnabled()
    expect(screen.getByText('AI 상담')).toBeInTheDocument()
  })
})

describe('ChatWidget — 배포 전 흐름(#463)', () => {
  it('전송이 notready 로 막히면 「아직 준비 중입니다」를 알리고 입력을 막는다', async () => {
    const es = new MockEventSource()
    renderConnected({ createEventSource: () => es, postMessage: async () => 'notready' }, es)

    await userEvent.type(textbox(), '안녕{Enter}')

    expect(await screen.findByRole('status')).toHaveTextContent('아직 준비 중입니다')
    expect(textbox()).toBeDisabled()
  })

  it('closed 로 막히면 기존 「지금 열려 있지 않은 상담입니다」다', async () => {
    const es = new MockEventSource()
    renderConnected({ createEventSource: () => es, postMessage: async () => 'closed' }, es)

    await userEvent.type(textbox(), '안녕{Enter}')

    expect(await screen.findByRole('status')).toHaveTextContent('지금 열려 있지 않은 상담입니다')
  })
})



// 연결을 다시 맺을 때마다 새 EventSource 를 돌려주는 트랜스포트.
function makeReconnectable() {
  const sources: MockEventSource[] = []
  const sent: string[] = []
  const transport: ChatTransport = {
    createEventSource: () => { const es = new MockEventSource(); sources.push(es); return es },
    postMessage: async (_id, content) => { sent.push(content) },
  }
  return { sources, sent, transport }
}

describe('ChatWidget — 연결이 끊기면 다시 연결(#508)', () => {
  it('「다시 연결」을 누르면 새 연결을 맺고, 붙으면 입력이 다시 열린다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1', history: [{ role: 'assistant', content: '안녕하세요' }] }) })
    act(() => { sources[0].disconnect() })
    expect(textbox()).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: '다시 연결' }))
    expect(sources).toHaveLength(2)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(textbox()).toHaveAttribute('readonly') // 붙기 전 — disabled 가 아니라 readOnly 라 Tab 이 닿는다(#548)
    expect(textbox()).toHaveAttribute('aria-busy', 'true')
    expect(textbox()).toHaveAttribute('placeholder', '연결 중…')

    act(() => { sources[1].emit('connected', { session_id: 's1', history: [{ role: 'assistant', content: '안녕하세요' }] }) })
    expect(textbox()).toBeEnabled()
    expect(screen.getAllByText('안녕하세요')).toHaveLength(1)
  })

  it('다시 연결도 실패하면 안내와 「다시 연결」이 다시 보인다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].disconnect() })
    await userEvent.click(screen.getByRole('button', { name: '다시 연결' }))
    act(() => { sources[1].disconnect() })

    expect(screen.getByRole('alert')).toHaveTextContent('연결이 끊겼습니다.')
    expect(screen.getByRole('button', { name: '다시 연결' })).toBeInTheDocument()
  })

  it('브라우저가 다시 온라인이 되면(online) 저절로 다시 연결한다', () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].disconnect() })

    act(() => { window.dispatchEvent(new Event('online')) })

    expect(sources).toHaveLength(2)
  })

  it('끊기지 않았을 때의 online 은 아무것도 하지 않는다', () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(sources).toHaveLength(1)
  })

  it('끊김 안내 단추는 손가락 크기(44px)다', () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].disconnect() })
    expect(screen.getByRole('button', { name: '다시 연결' }).style.minHeight).toBe('44px')
  })
})

describe('ChatWidget — 전송 단추 초점·연결 중·끝난 대화(#508)', () => {
  it('Tab 으로 「전송」 단추에 가서 Enter 로 보내면 초점이 입력칸으로 간다', async () => {
    const { sources, sent, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    await userEvent.type(textbox(), '안녕')
    await userEvent.tab()
    expect(screen.getByRole('button', { name: '전송' })).toHaveFocus()

    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(sent).toEqual(['안녕']))
    expect(textbox()).toHaveFocus()
  })

  it('연결되기 전에는 입력칸 안내가 「연결 중…」이다', () => {
    const { transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    expect(textbox()).toHaveAttribute('readonly')
    expect(textbox()).toHaveAttribute('placeholder', '연결 중…')
  })

  it('사람이 대화를 마치면 입력칸·전송 대신 「새 대화 시작」만 남고 초점이 그 단추로 간다(#612)', () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].emit('hitl_closed', {}) })

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: '전송' })).toBeNull()
    expect(screen.getByRole('button', { name: '새 대화 시작' })).toHaveFocus()
    expect(screen.getByRole('button', { name: '새 대화 시작' }).style.minHeight).toBe('44px')
  })

  it('끝난 뒤 서버가 연결을 닫아도 「끝남」으로 남는다(끊김 오류로 바뀌지 않는다)', () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].emit('hitl_closed', {}) })
    act(() => { sources[0].disconnect() })

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: '새 대화 시작' })).toBeInTheDocument()
  })

  it('「새 대화 시작」은 앞 대화를 비우고 새 연결로 새 대화를 연다', async () => {
    const { sources, sent, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1', history: [{ role: 'user', content: '앞 대화 질문' }] }) })
    act(() => { sources[0].emit('hitl_closed', {}) })

    await userEvent.click(screen.getByRole('button', { name: '새 대화 시작' }))
    expect(sources).toHaveLength(2)
    expect(screen.queryByText('앞 대화 질문')).toBeNull()
    expect(screen.queryByRole('button', { name: '새 대화 시작' })).toBeNull()

    act(() => { sources[1].emit('connected', { session_id: 's2', history: [] }) })
    expect(textbox()).toBeEnabled()
    await userEvent.type(textbox(), '새 질문{Enter}')
    await waitFor(() => expect(sent).toEqual(['새 질문']))
  })
})

describe('ChatWidget — 말한 사람 낭독·상담원 합류(#509)', () => {
  it('log 안 각 말풍선에 화자가 시각 숨김 글로 붙는다(나·AI·상담원·안내)', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => {
      es.emit('connected', {
        session_id: 's1',
        history: [
          { role: 'user', content: '영업시간이 어떻게 돼요?' },
          { role: 'assistant', content: '안녕하세요! 9시부터 6시입니다.' },
          { role: 'human_agent', content: '상담원입니다' },
          { role: 'system', content: '잠시만 기다려 주세요' },
        ],
      })
    })
    const log = screen.getByRole('log')
    const bubble = (role: string) => log.querySelector<HTMLElement>(`[data-role="${role}"]`)!
    expect(bubble('user')).toHaveTextContent(/^나:\s*영업시간이 어떻게 돼요\?/)
    expect(bubble('assistant')).toHaveTextContent(/^AI:\s*안녕하세요!/)
    expect(bubble('human_agent')).toHaveTextContent(/^상담원:\s*상담원입니다/)
    expect(bubble('system')).toHaveTextContent(/^안내:\s*잠시만/)
  })

  it('흘러오는 답에도 「AI:」 라벨이 붙는다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('token', { content: '흐르는 답' }) })
    expect(screen.getByText(/흐르는 답/).closest('div')).toHaveTextContent(/AI:/)
  })

  it('hitl_joined 가 오면 첫 답장 전에도 머리말이 「상담원 상담 중」이고 「상담원이 들어왔어요」 안내가 붙는다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_start', {}) })
    expect(screen.getByText('상담원 연결 중')).toBeInTheDocument()

    act(() => { es.emit('hitl_joined', {}) })

    expect(screen.getByText('상담원 상담 중')).toBeInTheDocument()
    expect(screen.getByRole('log')).toHaveTextContent('상담원이 들어왔어요')
  })

  it('hitl_joined 가 겹쳐 와도, 그 뒤 첫 답장이 와도 안내는 한 번만이다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_start', {}) })
    act(() => { es.emit('hitl_joined', {}) })
    act(() => { es.emit('hitl_joined', {}) })
    act(() => { es.emit('hitl_message', { content: '안녕하세요' }) })
    expect(screen.getAllByText(/상담원이 들어왔어요/)).toHaveLength(1)
  })
})

describe('ChatWidget — 연결 상태(#548)', () => {
  it('끝난 대화에 늦게 온 token·done 은 버려 「AI: …▌」가 남지 않는다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_closed', {}) })
    act(() => { es.emit('token', { content: '늦은 조각' }) })
    act(() => { es.emit('done', {}) })

    expect(screen.queryByText(/늦은 조각/)).toBeNull()
    expect(screen.getByText('대화를 마쳤습니다.')).toBeInTheDocument()
    expect(screen.getByText('대화 종료')).toBeInTheDocument()
  })

  it('사람이 맡은 대화에 온 AI 조각도 버린다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_start', {}) })
    act(() => { es.emit('token', { content: '끼어든 조각' }) })
    act(() => { es.emit('done', {}) })

    expect(screen.queryByText(/끼어든 조각/)).toBeNull()
  })

  // 안내의 자리는 서버가 정한다 — history 의 system 항목을 온 순서 그대로, 문구만 kind 로 고른다(#670).
  const logOrder = () => Array.from(screen.getByRole('log').querySelectorAll<HTMLElement>('[data-role]'))
    .map(el => (el.textContent || '').replace(/^(나|AI|상담원|안내):\s*/, ''))
  const WAITING = '잠시만 기다려 주세요. 상담원과 연결 중입니다.'
  const JOINED = '상담원이 들어왔어요'
  const ENDED = 'AI 상담으로 전환되었습니다.'
  const event = (kind: string) => ({ role: 'system', kind })
  const finished = [
    { role: 'assistant', content: '환영합니다' },
    { role: 'user', content: '상담원 불러 주세요' },
    event('hitl_waiting'), event('hitl_joined'),
    { role: 'user', content: '계세요' },
    { role: 'human_agent', content: '무엇을 도와드릴까요' },
    event('hitl_ended'),
  ]
  const finishedOrder = ['환영합니다', '상담원 불러 주세요', WAITING, JOINED, '계세요', '무엇을 도와드릴까요', ENDED]

  it('상담을 끝낸 뒤 다시 붙어도 대기·입장·전환 안내가 제자리고, 재연결을 거듭해도 그대로다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1', history: finished }) })
    expect(logOrder()).toEqual(finishedOrder)
    expect(screen.getByText('AI 상담')).toBeInTheDocument()
    for (let i = 1; i <= 2; i++) {
      act(() => { sources[i - 1].disconnect() })
      await userEvent.click(screen.getByRole('button', { name: '다시 연결' }))
      act(() => { sources[i].emit('connected', { session_id: 's1', history: finished }) })
      expect(logOrder()).toEqual(finishedOrder)
    }
  })

  it('상담 중에 다시 붙으면 서버가 준 자리 말고는 안내를 만들지 않는다', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => {
      es.emit('connected', { session_id: 's1', is_hitl: true, agent_joined: true, history: [
        { role: 'user', content: '안녕' }, event('hitl_joined'), { role: 'human_agent', content: '네' },
      ] })
    })
    expect(logOrder()).toEqual(['안녕', JOINED, '네'])
    expect(screen.getByText('상담원 상담 중')).toBeInTheDocument()
  })

  it('두 번째 상담을 기다리는 중이면 앞 상담원 말이 있어도 「상담원 연결 중」이다', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => {
      es.emit('connected', { session_id: 's1', is_hitl: true, history: [...finished, { role: 'user', content: '또 불러 주세요' }, event('hitl_waiting')] })
    })
    expect(logOrder()).toEqual([...finishedOrder, '또 불러 주세요', WAITING])
    expect(screen.getByText('상담원 연결 중')).toBeInTheDocument()
    // 기다리던 상담이 수락되면 안내가 한 번 더 붙는다.
    act(() => { es.emit('hitl_joined', {}) })
    expect(logOrder()).toEqual([...finishedOrder, '또 불러 주세요', WAITING, JOINED])
  })

  it('모르는 kind 의 안내는 빈 말풍선을 만들지 않는다', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { es.emit('connected', { session_id: 's1', history: [{ role: 'user', content: '안녕' }, event('hitl_future')] }) })
    expect(logOrder()).toEqual(['안녕'])
  })

  // 끊긴 사이 상담원이 「AI에게 넘기기」를 하면 hitl_end 를 못 받는다 — 다시 붙은 connected 가 사람 상담 표지를 되돌려야 한다(#579).
  it('사람 상담 중 끊긴 뒤 AI 로 넘어갔으면, 다시 붙은 뒤 AI 답이 말풍선으로 보인다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].emit('hitl_start', {}) })
    act(() => { sources[0].emit('hitl_joined', {}) })
    act(() => { sources[0].disconnect() })
    await userEvent.click(screen.getByRole('button', { name: '다시 연결' }))
    act(() => { sources[1].emit('connected', { session_id: 's1', history: [{ role: 'user', content: '도와주세요' }] }) })
    expect(screen.getByText('AI 상담')).toBeInTheDocument()

    act(() => { sources[1].emit('token', { content: '다시 AI 답' }) })
    act(() => { sources[1].emit('done', {}) })
    expect(within(screen.getByRole('log')).getByText('다시 AI 답')).toBeInTheDocument()
    expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'false')

    // 다음 사람 상담의 「들어왔어요」 안내도 다시 붙는다(joined 표지가 남지 않았다).
    act(() => { sources[1].emit('hitl_start', {}) })
    expect(screen.getByText('상담원 연결 중')).toBeInTheDocument()
    act(() => { sources[1].emit('hitl_joined', {}) })
    expect(screen.getByText('상담원이 들어왔어요')).toBeInTheDocument()
  })

  it('환영 인사만 보고 끊겼다 다시 붙어도 환영 인사는 한 번이다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1', welcome_message: '어서 오세요' }) })
    act(() => { sources[0].disconnect() })
    await userEvent.click(screen.getByRole('button', { name: '다시 연결' }))
    act(() => { sources[1].emit('connected', { session_id: 's1', welcome_message: '어서 오세요' }) })

    expect(screen.getAllByText('어서 오세요')).toHaveLength(1)
  })

  it('takeover 의 hitl_start(agent_joined)는 기다림 안내 없이 바로 「상담원이 들어왔어요」다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_start', { agent_joined: true }) })
    act(() => { es.emit('hitl_joined', {}) })

    expect(screen.queryByText('잠시만 기다려 주세요. 상담원과 연결 중입니다.')).toBeNull()
    expect(screen.getAllByText('상담원이 들어왔어요')).toHaveLength(1)
    expect(screen.getByText('상담원 상담 중')).toBeInTheDocument()
  })

  it('처음 열면 연결 중에도 입력칸에 초점이 가고, 연결 뒤에도 남는다', async () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    await waitFor(() => expect(textbox()).toHaveFocus())
    act(() => { es.emit('connected', { session_id: 's1' }) })
    await waitFor(() => expect(textbox()).toBeEnabled())
    expect(textbox()).toHaveFocus()
  })

  it('「다시 연결」을 누르면 단추가 사라져도 연결된 뒤 입력칸에 초점이 간다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].disconnect() })
    await userEvent.click(screen.getByRole('button', { name: '다시 연결' }))
    act(() => { sources[1].emit('connected', { session_id: 's1' }) })

    await waitFor(() => expect(textbox()).toHaveFocus())
  })

  it('「새 대화 시작」을 누르면 연결된 뒤 입력칸에 초점이 간다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    act(() => { sources[0].emit('hitl_closed', {}) })
    await userEvent.click(screen.getByRole('button', { name: '새 대화 시작' }))
    act(() => { sources[1].emit('connected', { session_id: 's2' }) })

    await waitFor(() => expect(textbox()).toHaveFocus())
    expect(textbox()).toBeEnabled()
  })
})

describe('ChatWidget — 문구·낭독(#549)', () => {
  it('상담원 말은 이름 한 번만 읽힌다 — 보이는 이름은 낭독에서 빠지고 숨은 화자 접두어가 이름이다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_message', { content: '안녕하세요', agent_display_name: '김하늘' }) })

    const bubble = screen.getByText('안녕하세요', { exact: false }).closest('[data-role="human_agent"]')!
    expect(bubble.textContent).toBe('김하늘: 안녕하세요')
    expect(screen.getByText('김하늘', { selector: '[aria-hidden="true"]' })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/상담원\s*상담원/)
  })

  it('이름이 없는 상담원 말(history)은 「상담원: 」 접두어 한 번이다', () => {
    const { es, transport } = makeTransport()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { es.emit('connected', { session_id: 's1', is_hitl: true, history: [{ role: 'human_agent', content: '네' }] }) })
    expect(document.querySelector('[data-role="human_agent"]')!.textContent).toBe('상담원: 네')
  })

  it('머리에 가게 이름이 제목(h1)이고, 가게 이름이 없으면 상태가 제목이다', () => {
    const { es, transport } = makeTransport()
    const { container, unmount } = render(<ChatWidget slug="t" visitorId="v" brandName="봄 카페" transport={transport} />)
    expect(container.querySelector('header')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('봄 카페')
    unmount()
    render(<ChatWidget slug="t" visitorId="v" transport={makeTransport().transport} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('AI 상담')
    void es
  })

  it('가게 이름을 알면 탭 제목이 된다', () => {
    render(<ChatWidget slug="t" visitorId="v" brandName="봄 카페" transport={makeTransport().transport} />)
    expect(document.title).toBe('봄 카페')
  })

  it('턴 오류는 서버 문장이 아니라 code 낱말표로, 모르는 code 는 일반 문구로 보인다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('error', { code: 'rate_limited', message: 'Traceback: boom' }) })
    expect(screen.getByRole('alert')).toHaveTextContent('요청이 많습니다. 잠시 뒤 다시 시도해 주세요.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('Traceback')

    act(() => { es.emit('error', { code: 'mystery', message: 'Traceback: boom' }) })
    expect(screen.getByRole('alert')).toHaveTextContent(FAILED_TURN)
    act(() => { es.emit('error', { message: 'Traceback: boom' }) })
    expect(screen.getByRole('alert')).toHaveTextContent(FAILED_TURN)
    expect(screen.getByRole('alert')).not.toHaveTextContent('Traceback')
  })

  it('끝남은 로그 줄이 아니라 status 로 한 번, 머리말은 「대화 종료」다', () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    act(() => { es.emit('hitl_closed', {}) })

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('대화를 마쳤습니다.')
    expect(screen.getAllByText('대화를 마쳤습니다.')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('대화 종료')
  })
})

describe('ChatWidget — 오류 초점·상담원 이름 줄(#612)', () => {
  const connected = () => {
    const { es, transport } = makeTransport()
    renderConnected(transport, es)
    return es
  }

  it('연결이 끊기면 초점이 「다시 연결」로 가고, Enter 한 번으로 다시 붙는다', async () => {
    const { sources, transport } = makeReconnectable()
    render(<ChatWidget slug="t" visitorId="v" transport={transport} />)
    act(() => { sources[0].emit('connected', { session_id: 's1' }) })
    expect(textbox()).toHaveFocus()

    act(() => { sources[0].disconnect() })
    expect(screen.getByRole('button', { name: '다시 연결' })).toHaveFocus()

    await userEvent.keyboard('{Enter}')
    expect(sources).toHaveLength(2)
    act(() => { sources[1].emit('connected', { session_id: 's1' }) })
    expect(textbox()).toHaveFocus()
  })

  it('위젯 밖 다른 곳에 초점이 있으면 오류가 나도 뺏지 않는다', () => {
    const { es, transport } = makeTransport()
    render(<><a href="#other">다른 링크</a><ChatWidget slug="t" visitorId="v" transport={transport} /></>)
    act(() => { es.emit('connected', { session_id: 's1' }) })
    act(() => { screen.getByRole('link', { name: '다른 링크' }).focus() })

    act(() => { es.disconnect() })

    expect(screen.getByRole('link', { name: '다른 링크' })).toHaveFocus()
  })

  // 말풍선 위의 보이는 이름 줄(낭독에서 뺀 것)만 센다.
  const nameLines = (name: string) =>
    screen.queryAllByText(name, { selector: 'div[aria-hidden="true"]' })

  it('「상담원이 들어왔어요」 바로 뒤에는 기본 이름 「상담원」 줄을 더하지 않는다', () => {
    const es = connected()
    act(() => { es.emit('hitl_joined', {}) })
    act(() => { es.emit('hitl_message', { content: '첫 답', agent_display_name: '상담원' }) })
    act(() => { es.emit('hitl_message', { content: '둘째 답', agent_display_name: '상담원' }) })

    expect(nameLines('상담원')).toHaveLength(0)
    expect(screen.getAllByText('상담원:', { exact: false })).toHaveLength(2) // 낭독 접두어는 남는다
  })

  it('상담원 이름 줄은 이어지는 말 가운데 첫 말에만 보인다', () => {
    const es = connected()
    act(() => { es.emit('hitl_joined', {}) })
    act(() => { es.emit('hitl_message', { content: '첫 답', agent_display_name: '봄 상담팀' }) })
    act(() => { es.emit('hitl_message', { content: '둘째 답', agent_display_name: '봄 상담팀' }) })

    expect(nameLines('봄 상담팀')).toHaveLength(1)
  })
})
