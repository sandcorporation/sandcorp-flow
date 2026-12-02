import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import DocumentsTab from './DocumentsTab'
import { deferred } from '../deferred'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const doc = (id: string, status: string) => ({ id, name: `${id}.txt`, status, error_message: '' })

/** fetch 경계만 대역: api.ts·생성 클라이언트·mutator는 실제 코드가 돈다. */
function stubServer({ docs = [], upload = () => json(doc('new', 'pending'), 201) }: {
  docs?: unknown[]
  upload?: () => Response
} = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return upload()
    if (url.endsWith('/documents/')) return json(docs)
    return json({ freshness: 'fresh' })
  }))
}

const fileInput = () => document.getElementById('file-upload') as HTMLInputElement

async function uploadFile() {
  render(<DocumentsTab />)
  // accept 는 파일 고르기 창의 거름일 뿐이라(「모든 파일」로 뚫린다) 그 상황을 그대로 만든다.
  // 파일을 고르면 바로 올라간다 — 이름 칸·「업로드」 단추를 거치지 않는다(#609)
  await userEvent.setup({ applyAccept: false }).upload(fileInput(), new File(['x'], 'a.docx', { type: 'application/msword' }))
}

afterEach(() => vi.unstubAllGlobals())

describe('문서 업로드 실패', () => {
  it('지원하지 않는 형식이면 한국어 alert를 보이고 「문서 올리기」는 다시 눌린다', async () => {
    stubServer({ upload: () => json({ detail: 'Unsupported file type: application/msword' }, 400) })
    await uploadFile()
    expect(await screen.findByRole('alert')).toHaveTextContent('지원하지 않는 형식입니다')
    expect(screen.getByRole('alert')).toHaveTextContent('a.docx')
    const pick = screen.getByRole('button', { name: '문서 올리기' })
    expect(pick).not.toHaveAttribute('aria-disabled')
    expect(pick).not.toHaveTextContent('올리는 중')
    expect(screen.queryByTestId('upload-confirm')).toBeNull()
  })

  it('코드가 앞에 붙은 서버 문구는 코드를 떼고 보인다', async () => {
    stubServer({ upload: () => json({ detail: 'try_restricted: 체험에서는 문서를 올릴 수 없습니다.' }, 403) })
    await uploadFile()
    expect(await screen.findByRole('alert')).toHaveTextContent('체험에서는 문서를 올릴 수 없습니다.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('try_restricted')
  })

  it('detail이 없는 실패는 기본 문구를 보이고, 같은 파일을 다시 골라 올릴 수 있다', async () => {
    let attempts = 0
    stubServer({ upload: () => { attempts += 1; return attempts === 1 ? json({}, 500) : json(doc('new', 'pending'), 201) } })
    await uploadFile()
    expect(await screen.findByRole('alert')).toHaveTextContent('문서를 업로드하지 못했습니다.')
    await userEvent.setup({ applyAccept: false }).upload(fileInput(), new File(['x'], 'a.docx', { type: 'application/msword' }))
    await vi.waitFor(() => expect(attempts).toBe(2))
    await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })
})

describe('문서 업로드 형식·상태 표시', () => {
  it('파일 고르기는 서버가 받는 형식을 모두 허용한다', () => {
    stubServer()
    render(<DocumentsTab />)
    // backend/apps/rag/ingesters.py 의 MIME_TO_INGESTER 에 대응하는 확장자
    expect(fileInput().accept.split(',').sort()).toEqual(
      ['.jpeg', '.jpg', '.pdf', '.png', '.txt', '.webp', '.xls', '.xlsx'])
    expect(screen.getByRole('button', { name: '문서 올리기' })).toBeInTheDocument() // 이모지·확장자가 단추 이름에 읽히지 않는다(#575)
    expect(screen.getByRole('button', { name: '올릴 수 있는 형식' })).toHaveAccessibleDescription('PDF/TXT/이미지/Excel')
  })

  it('상태 배지는 한국어 이름이다', async () => {
    stubServer({ docs: ['pending', 'processing', 'ready', 'failed'].map(s => doc(s, s)) })
    render(<DocumentsTab />)
    for (const label of ['대기 중', '처리 중', '검색 가능', '실패']) {
      expect(await screen.findByText(label)).toBeInTheDocument()
    }
    expect(screen.queryByText('ready')).not.toBeInTheDocument()
  })
})

describe('문서 업로드 키보드 진입(#396)', () => {
  it('Tab 으로 「문서 올리기」 버튼에 닿고 Enter·Space 로 파일 고르기를 연다', async () => {
    stubServer()
    render(<DocumentsTab />)
    const picker = vi.spyOn(fileInput(), 'click') // 파일 고르기 창은 브라우저 경계
    const user = userEvent.setup()
    await user.tab()
    expect(screen.getByRole('button', { name: /문서 올리기/ })).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(picker).toHaveBeenCalledTimes(2)
  })

  it('파일을 고르면 이름 칸 없이 파일 이름으로 한 번에 올라간다(#609)', async () => {
    let sent: FormData | null = null
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { sent = init.body as FormData; return json(doc('new', 'pending'), 201) }
      return url.endsWith('/documents/') ? json([]) : json({ freshness: 'fresh' })
    }))
    render(<DocumentsTab />)
    await userEvent.upload(fileInput(), new File(['x'], 'a.txt', { type: 'text/plain' }))
    await vi.waitFor(() => expect(sent).not.toBeNull())
    expect(sent!.get('name')).toBe('a.txt')
    expect(screen.queryByRole('textbox', { name: /문서 이름$/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '업로드' })).toBeNull()
  })

  it('레이블 수정 칸에 이름이 있다', async () => {
    stubServer({ docs: [doc('d1', 'ready')] })
    render(<DocumentsTab />)
    await userEvent.click(await screen.findByTestId('edit-label'))
    expect(screen.getByRole('textbox', { name: '문서 이름 수정' })).toHaveValue('d1.txt')
  })
})

describe('문서 행 요청 중에는 그 행의 버튼이 막힌다 (#417)', () => {
  /** 읽기는 바로 답하고 쓰기(DELETE·PATCH)는 끝나지 않는다. */
  function stubPendingWrites() {
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method && init.method !== 'GET') return new Promise<Response>(() => {})
      return Promise.resolve(url.endsWith('/documents/') ? json([doc('a', 'ready'), doc('b', 'ready')]) : json({ freshness: 'fresh' }))
    }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  }
  const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!

  it('삭제 요청 중에는 그 문서 행의 버튼이 모두 비활성이다', async () => {
    stubPendingWrites()
    render(<DocumentsTab />)
    const row = await rowOf('a.txt')
    await userEvent.click(within(row).getByRole('button', { name: 'a.txt 삭제' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '삭제' }))
    within(row).getAllByRole('button').forEach((b) => expect(b).toBeDisabled())
    within(await rowOf('b.txt')).getAllByRole('button').forEach((b) => expect(b).toBeEnabled())
  })

  it('레이블 저장 요청 중에는 그 문서 행의 버튼이 모두 비활성이다', async () => {
    stubPendingWrites()
    render(<DocumentsTab />)
    const row = await rowOf('a.txt')
    await userEvent.click(within(row).getByTestId('edit-label'))
    await userEvent.click(within(row).getByTestId('save-label'))
    within(row).getAllByRole('button').forEach((b) => expect(b).toBeDisabled())
  })
})

describe('문서 업로드 — 초점(#475)', () => {

  it('업로드가 실패하면 초점이 body 로 빠지지 않고 실패 문구로 간다', async () => {
    stubServer({ upload: () => json({ detail: 'Unsupported file type: application/msword' }, 400) })
    await uploadFile()
    const alert = await screen.findByRole('alert')
    await vi.waitFor(() => expect(alert).toHaveFocus())
  })

  it('올리는 중에는 「문서 올리기」가 aria-disabled 로 초점을 지키고, 끝나면 초점이 단추로 돌아온다', async () => {
    const gate = deferred<Response>()
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return gate.promise
      return url.endsWith('/documents/') ? json([]) : json({ freshness: 'fresh' })
    }))
    render(<DocumentsTab />)
    const pick = screen.getByRole('button', { name: '문서 올리기' })
    pick.focus()
    fireEvent.change(fileInput(), { target: { files: [new File(['x'], 'a.docx', { type: 'application/msword' })] } })
    const busy = await screen.findByRole('button', { name: '올리는 중...' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(busy).not.toBeDisabled()
    gate.resolve(json(doc('new', 'pending'), 201))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /문서 올리기/ })).toHaveFocus())
  })

  it('레이블 수정 단추는 키보드 초점 표시(focus-visible)를 가진다', async () => {
    stubServer({ docs: [doc('d1', 'ready')] })
    render(<DocumentsTab />)
    expect(await screen.findByTestId('edit-label')).toHaveClass('focus-visible:ring-2')
  })
})

describe('DocumentsTab — 자기 설명 문구 없음(#498)', () => {
  it('「3초마다 상태 자동 갱신」이 없다', async () => {
    stubServer()
    render(<DocumentsTab />)
    expect(await screen.findByRole('button', { name: /문서 올리기/ })).toBeInTheDocument()
    expect(screen.queryByText(/3초마다|자동 갱신/)).toBeNull()
  })
})

describe('문서 화면 낱말·상태 낭독(#500)', () => {
  /** 목록·그래프 상태를 시험이 바꿔 가며 돌려주는 fetch 경계. */
  function liveServer(state: { docs: ReturnType<typeof doc>[]; freshness: string }) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/documents/')) return json(state.docs)
      return json({ freshness: state.freshness })
    }))
  }
  const poll = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(3000) }) }
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { vi.useRealTimers() })

  it('낯선 낱말(레이블·청크·재구축)이 없다', async () => {
    liveServer({ docs: [doc('d1', 'ready')], freshness: 'stale' })
    const { container } = render(<DocumentsTab />)
    await screen.findByText('d1.txt')
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByTestId('chunks-toggle-d1'))
    expect(screen.getByRole('button', { name: '나눈 조각 닫기' })).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/레이블|청크|재구축/)
    expect(screen.getByRole('button', { name: '요약 갱신' })).toBeInTheDocument()
    expect(screen.getByTestId('edit-label')).toHaveTextContent('이름 수정')
    expect(container.textContent).not.toMatch(/제품명 표시|엔티티/)
  })

  it('문서가 처리 중이면 전체 요약 상태·「요약 갱신」는 숨고 문서 줄의 「처리 중」 하나만 보이며, 끝난 뒤 갱신이 필요할 때만 나타난다(#609)', async () => {
    const state = { docs: [doc('d1', 'processing')], freshness: 'stale' }
    liveServer(state)
    render(<DocumentsTab />)
    await screen.findByText('d1.txt')
    expect(screen.getByText('처리 중')).toBeInTheDocument()
    expect(screen.queryByTestId('graph-freshness')).toBeNull()
    expect(screen.queryByRole('button', { name: '요약 갱신' })).toBeNull()
    state.docs = [doc('d1', 'ready')]
    await poll()
    expect(screen.getByTestId('graph-freshness')).toHaveTextContent('전체 요약갱신 필요')
    expect(screen.getByRole('button', { name: '요약 갱신' })).toBeInTheDocument()
  })

  it('「요약 갱신」 단추는 갱신이 필요할 때만 있다 — 최신·갱신 중에는 Tab 에 걸리지 않는다', async () => {
    const state = { docs: [doc('d1', 'ready')], freshness: 'fresh' }
    liveServer(state)
    render(<DocumentsTab />)
    expect(await screen.findByTestId('graph-freshness')).toHaveTextContent('최신')
    expect(screen.queryByRole('button', { name: '요약 갱신' })).toBeNull()
    state.freshness = 'stale'
    await poll()
    expect(screen.getByTestId('graph-freshness')).toHaveTextContent('전체 요약갱신 필요')
    expect(screen.getByRole('button', { name: '요약 갱신' })).toBeInTheDocument()
    state.freshness = 'rebuilding'
    await poll()
    expect(screen.getByTestId('graph-freshness')).toHaveTextContent('갱신 중')
    expect(screen.queryByRole('button', { name: '요약 갱신' })).toBeNull()
  })

  it('상태가 바뀔 때만 status 가 낭독 문장을 바꾼다 — 같은 값으로 다시 받으면 그대로', async () => {
    const state = { docs: [doc('d1', 'pending')], freshness: 'fresh' }
    liveServer(state)
    render(<DocumentsTab />)
    await screen.findByText('d1.txt')
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('') // 처음 불러온 목록은 알리지 않는다
    await poll() // 같은 상태로 다시 받음
    expect(status).toHaveTextContent('')
    state.docs = [doc('d1', 'processing')]
    await poll()
    expect(status).toHaveTextContent('d1.txt 처리 중')
    state.docs = [doc('d1', 'ready')]
    await poll()
    expect(status).toHaveTextContent('d1.txt 검색 가능')
    const before = status.textContent
    await poll() // 같은 상태로 다시 받음 — 같은 문장이라 다시 읽히지 않는다
    expect(status.textContent).toBe(before)
  })

  it('문서가 없던 조직의 첫 업로드: 문서·그래프 상태가 같은 갱신에 바뀌어도 「검색 가능」이 읽힌다(#543)', async () => {
    const state = { docs: [] as ReturnType<typeof doc>[], freshness: 'fresh' }
    liveServer(state)
    render(<DocumentsTab />)
    await screen.findByText('문서가 없습니다')
    const status = screen.getByRole('status')
    state.docs = [doc('d1', 'processing')]
    await poll()
    expect(status).toHaveTextContent('d1.txt 처리 중')
    state.docs = [doc('d1', 'ready')]
    state.freshness = 'stale'
    await poll()
    expect(status).toHaveTextContent('d1.txt 검색 가능')
    expect(status).toHaveTextContent('전체 요약 갱신 필요')
  })

  it('제목(h1)은 「문서」이고, 삭제는 문서 이름이 든 화면 안 확인을 거친다 — 취소하면 삭제 단추로 초점이 돌아온다', async () => {
    const state = { docs: [doc('d1', 'ready')], freshness: 'fresh' }
    liveServer(state)
    render(<DocumentsTab />)
    expect(await screen.findByRole('heading', { level: 1, name: '문서' })).toBeInTheDocument()
    const del = await screen.findByRole('button', { name: 'd1.txt 삭제' })
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(del)
    const dialog = await screen.findByRole('alertdialog', { name: 'd1.txt 삭제' })
    expect(dialog).toHaveTextContent('「d1.txt」 문서를 삭제할까요?')
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(within(dialog).getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(del).toHaveFocus()
  })
})
