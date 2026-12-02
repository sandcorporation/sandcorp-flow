import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach } from 'vitest'
import DocumentsTab from './DocumentsTab'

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
  await userEvent.setup({ applyAccept: false }).upload(fileInput(), new File(['x'], 'a.docx', { type: 'application/msword' }))
  await userEvent.click(screen.getByTestId('upload-confirm'))
}

afterEach(() => vi.unstubAllGlobals())

describe('문서 업로드 실패', () => {
  it('지원하지 않는 형식이면 한국어 alert를 보이고 폼을 그대로 둔다', async () => {
    stubServer({ upload: () => json({ detail: 'Unsupported file type: application/msword' }, 400) })
    await uploadFile()
    expect(await screen.findByRole('alert')).toHaveTextContent('지원하지 않는 형식입니다')
    expect(screen.getByRole('alert')).toHaveTextContent('a.docx')
    expect(screen.getByTestId('upload-label-input')).toHaveValue('a.docx')
    expect(screen.getByTestId('upload-confirm')).toBeEnabled()
    expect(screen.getByTestId('upload-confirm')).toHaveTextContent('업로드')
    expect(screen.getByTestId('upload-confirm')).not.toHaveTextContent('업로드 중')
  })

  it('코드가 앞에 붙은 서버 문구는 코드를 떼고 보인다', async () => {
    stubServer({ upload: () => json({ detail: 'try_restricted: 체험에서는 문서를 올릴 수 없습니다.' }, 403) })
    await uploadFile()
    expect(await screen.findByRole('alert')).toHaveTextContent('체험에서는 문서를 올릴 수 없습니다.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('try_restricted')
  })

  it('detail이 없는 실패는 기본 문구를 보이고, 취소하면 alert가 사라진다', async () => {
    stubServer({ upload: () => json({}, 500) })
    await uploadFile()
    expect(await screen.findByRole('alert')).toHaveTextContent('문서를 업로드하지 못했습니다.')
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByTestId('upload-modal')).not.toBeInTheDocument()
  })
})

describe('문서 업로드 형식·상태 표시', () => {
  it('파일 고르기는 서버가 받는 형식을 모두 허용한다', () => {
    stubServer()
    render(<DocumentsTab />)
    // backend/apps/rag/ingesters.py 의 MIME_TO_INGESTER 에 대응하는 확장자
    expect(fileInput().accept.split(',').sort()).toEqual(
      ['.jpeg', '.jpg', '.pdf', '.png', '.txt', '.webp', '.xls', '.xlsx'])
    expect(screen.getByText(/문서 업로드 \(PDF\/TXT\/이미지\/Excel\)/)).toBeInTheDocument()
  })

  it('상태 배지는 한국어 이름이다', async () => {
    stubServer({ docs: ['pending', 'processing', 'ready', 'failed'].map(s => doc(s, s)) })
    render(<DocumentsTab />)
    for (const label of ['대기 중', '처리 중', '사용 가능', '실패']) {
      expect(await screen.findByText(label)).toBeInTheDocument()
    }
    expect(screen.queryByText('ready')).not.toBeInTheDocument()
  })
})

describe('문서 업로드 키보드 진입(#396)', () => {
  it('Tab 으로 「문서 업로드」 버튼에 닿고 Enter·Space 로 파일 고르기를 연다', async () => {
    stubServer()
    render(<DocumentsTab />)
    const picker = vi.spyOn(fileInput(), 'click') // 파일 고르기 창은 브라우저 경계
    const user = userEvent.setup()
    await user.tab()
    expect(screen.getByRole('button', { name: /문서 업로드/ })).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(picker).toHaveBeenCalledTimes(2)
  })

  it('파일을 고른 뒤의 레이블 칸에 이름이 있다', async () => {
    stubServer()
    render(<DocumentsTab />)
    await userEvent.upload(fileInput(), new File(['x'], 'a.txt', { type: 'text/plain' }))
    expect(screen.getByRole('textbox', { name: /문서 레이블/ })).toHaveValue('a.txt')
  })

  it('레이블 수정 칸에 이름이 있다', async () => {
    stubServer({ docs: [doc('d1', 'ready')] })
    render(<DocumentsTab />)
    await userEvent.click(await screen.findByTestId('edit-label'))
    expect(screen.getByRole('textbox', { name: '문서 레이블 수정' })).toHaveValue('d1.txt')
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
    await userEvent.click(within(row).getByRole('button', { name: '삭제' }))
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
  it('파일을 고르면 초점·낭독이 레이블 칸으로 간다(Tab 을 더 누르지 않는다)', async () => {
    stubServer()
    render(<DocumentsTab />)
    fileInput().focus() // 고르기 창이 닫히면 초점은 연 쪽에 남는다
    fireEvent.change(fileInput(), { target: { files: [new File(['x'], 'a.docx', { type: 'application/msword' })] } })
    expect(await screen.findByTestId('upload-label-input')).toHaveFocus()
  })

  it('업로드가 실패하면 초점이 body 로 빠지지 않고 실패 문구로 간다', async () => {
    stubServer({ upload: () => json({ detail: 'Unsupported file type: application/msword' }, 400) })
    await uploadFile()
    const alert = await screen.findByRole('alert')
    await vi.waitFor(() => expect(alert).toHaveFocus())
  })

  it('업로드가 끝나면 카드가 사라져도 초점이 「문서 업로드」 단추로 돌아온다', async () => {
    stubServer()
    await uploadFile()
    await vi.waitFor(() => expect(screen.queryByTestId('upload-modal')).toBeNull())
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /문서 업로드/ })).toHaveFocus())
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
    expect(await screen.findByRole('button', { name: /문서 업로드/ })).toBeInTheDocument()
    expect(screen.queryByText(/3초마다|자동 갱신/)).toBeNull()
  })
})
