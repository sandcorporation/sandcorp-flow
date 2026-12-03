import { describe, it, expect } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import App, { resolveSlug, resolveFlowKey } from './App'
import type { ChatTransport, ResolveResult, WidgetInfo } from './transport'

const info = (result: ResolveResult, brandName = '', identityRequired = false): WidgetInfo => ({ result, brandName, identityRequired })

const mockTransport: ChatTransport = {
  createEventSource: () => ({ addEventListener() {}, close() {}, onerror: null }),
  postMessage: async () => {},
}

// jsdom의 window.location.pathname을 테스트마다 교체한다(공개 URL 시뮬레이션).
function setPath(pathname: string) {
  Object.defineProperty(window, 'location', {
    value: { pathname, search: '' },
    writable: true,
    configurable: true,
  })
}

describe('App — 무효 slug 진입 가드', () => {
  it('존재하지 않는(또는 정지된) slug면 「지금은 상담을 받을 수 없습니다」를 위젯 틀 안 status 로 띄우고 챗 위젯을 렌더하지 않는다 (#511)', async () => {
    setPath('/chatbot/ghost-shop/')
    render(<App transport={mockTransport} resolveWidget={async () => info('notfound')} />)
    expect(await screen.findByRole('status')).toHaveTextContent('지금은 상담을 받을 수 없습니다.')
    expect(screen.getByText('AI 상담')).toBeInTheDocument()
    expect(screen.queryByText(/존재하지 않는 챗봇|주소를 확인/)).toBeNull()
    expect(screen.queryByRole('textbox', { name: '메시지' })).toBeNull()
  })

  it('유효한 slug면 챗 위젯을 렌더한다', async () => {
    setPath('/chatbot/real-shop/')
    render(<App transport={mockTransport} resolveWidget={async () => info('valid')} />)
    expect(await screen.findByRole('textbox', { name: '메시지' })).toBeInTheDocument()
  })
})

describe('resolveSlug (한글 공개 챗봇 URL — issue 187)', () => {
  it('percent-encoded 한글 path에서 NFC 슬러그를 추출한다', () => {
    setPath('/chatbot/' + encodeURIComponent('우리가게') + '/')
    expect(resolveSlug()).toBe('우리가게')
  })

  it('NFD(자모분리) 입력을 NFC로 정규화한다', () => {
    const nfd = '강남'.normalize('NFD')
    expect(nfd).not.toBe('강남'.normalize('NFC'))          // precondition
    setPath('/chatbot/' + encodeURIComponent(nfd) + '/')
    expect(resolveSlug()).toBe('강남'.normalize('NFC'))
  })

  it('평문 한글 path도 추출한다', () => {
    setPath('/chatbot/우리가게/')
    expect(resolveSlug()).toBe('우리가게')
  })

  it('기존 ASCII 슬러그를 유지한다(하위호환)', () => {
    setPath('/chatbot/abc-shop/')
    expect(resolveSlug()).toBe('abc-shop')
  })

  it('chatbot 경로가 아니면 빈 문자열', () => {
    setPath('/something/else/')
    expect(resolveSlug()).toBe('')
  })
})

describe('흐름 키 주소 /chatbot/<slug>/<key>/ (#246)', () => {
  it('두 번째 조각을 흐름 키로 읽는다', () => {
    setPath('/chatbot/shop/ab12cd34/')
    expect(resolveSlug()).toBe('shop')
    expect(resolveFlowKey()).toBe('ab12cd34')
  })

  it('한 조각짜리 기존 주소는 키가 없다(기본 흐름)', () => {
    setPath('/chatbot/shop/')
    expect(resolveFlowKey()).toBe('')
  })

  it('키를 진입 가드에 넘기고, 404면 「열려 있지 않음」을 보이고 입력을 막는다', async () => {
    setPath('/chatbot/shop/ab12cd34/')
    const calls: [string, string][] = []
    render(<App transport={mockTransport} resolveWidget={async (slug, key) => { calls.push([slug, key]); return info('notfound') }} />)
    expect(await screen.findByRole('status')).toHaveTextContent('지금 열려 있지 않은 상담입니다.')
    expect(screen.queryByRole('textbox', { name: '메시지' })).toBeNull()
    expect(calls).toEqual([['shop', 'ab12cd34']])
  })

  it('기존 주소는 빈 키로 가드를 부른다', async () => {
    setPath('/chatbot/shop/')
    const calls: [string, string][] = []
    render(<App transport={mockTransport} resolveWidget={async (slug, key) => { calls.push([slug, key]); return info('valid') }} />)
    expect(await screen.findByRole('textbox', { name: '메시지' })).toBeInTheDocument()
    expect(calls).toEqual([['shop', '']])
  })
})

describe('배포 전 흐름(#463)', () => {
  it('아직 배포 버전이 없는 기본 흐름 주소는 「아직 준비 중」을 보이고 입력이 없다', async () => {
    setPath('/chatbot/shop/')
    render(<App transport={mockTransport} resolveWidget={async () => info('notready')} />)
    expect(await screen.findByRole('status')).toHaveTextContent('아직 준비 중입니다')
    expect(screen.getByText('AI 상담')).toBeInTheDocument() // 맨 글이 아니라 위젯 머리말 틀 안(#509)
    expect(screen.queryByRole('textbox', { name: '메시지' })).toBeNull()
  })
})

describe('연결 실패·잘못된 주소 안내(#509)', () => {
  it('연결 실패는 위젯 머리말 틀 안에서 alert 로 읽힌다', async () => {
    setPath('/chatbot/shop/')
    render(<App transport={mockTransport} resolveWidget={async () => info('error')} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('일시적으로 연결할 수 없습니다')
    expect(screen.getByText('AI 상담')).toBeInTheDocument()
  })
})

describe('위젯 머리·탭 제목(#549)', () => {
  it('안내 화면(없는 주소·준비 중·연결 실패)도 머리에 제목(h1)이 있다', async () => {
    for (const r of ['notfound', 'notready', 'error'] as const) {
      setPath('/chatbot/shop/')
      const { unmount } = render(<App transport={mockTransport} resolveWidget={async () => info(r, r === 'notready' ? '봄 카페' : '')} />)
      expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(r === 'notready' ? '봄 카페' : 'AI 상담')
      unmount()
    }
  })

  it('가게 이름을 알면 탭 제목이 가게 이름이다', async () => {
    setPath('/chatbot/shop/')
    render(<App transport={mockTransport} resolveWidget={async () => info('valid', '봄 카페')} />)
    expect(await screen.findByRole('heading', { level: 1, name: '봄 카페' })).toBeInTheDocument()
    expect(document.title).toBe('봄 카페')
  })

  it('신원 확인이 필요한 조직의 hash 없는 주소는 첫 연결 실패에 주소 문구를 보인다', async () => {
    setPath('/chatbot/shop/')
    let es: { disconnect?: () => void; onerror: ((ev: unknown) => void) | null } | null = null
    const transport: ChatTransport = {
      createEventSource: () => { es = { addEventListener() {}, close() {}, onerror: null } as never; return es as never },
      postMessage: async () => {},
    }
    render(<App transport={transport} resolveWidget={async () => info('valid', '봄 카페', true)} />)
    await screen.findByRole('textbox', { name: '메시지' })
    act(() => { es!.onerror?.({}) })
    expect(screen.getByRole('alert')).toHaveTextContent('이 주소로는 상담을 열 수 없습니다. 사이트 관리자에게 알려 주세요.')
  })
})
