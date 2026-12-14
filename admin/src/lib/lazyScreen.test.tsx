import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Component, type ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DashboardLayout from '../components/DashboardLayout'
import { Later, lazyScreen } from './lazyScreen'

const NOTICE = '화면을 불러오지 못했습니다. 연결을 확인하고 새로고침하세요.'
const chunkGone = () => new TypeError('Failed to fetch dynamically imported module')
const Loaded = () => <h1>받은 화면</h1>

/** 옆 메뉴가 있는 셸 안에 나중에 받는 화면을 둔다 — import() 만 시험이 정한다. */
function renderShell(load: () => Promise<{ default: () => ReactNode }>) {
  const Screen = lazyScreen(load)
  return render(
    <MemoryRouter initialEntries={['/late']}>
      <Routes>
        <Route element={<DashboardLayout brand="조직" navItems={[{ to: '/late', label: '늦은 화면', icon: null }, { to: '/other', label: '다른 화면', icon: null }]} onLogout={() => {}} onLogoutAll={() => {}} />}>
          <Route path="/late" element={<Later><Screen /></Later>} />
          <Route path="/other" element={<Later><h1>다른 화면 본문</h1></Later>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

// 받기 실패는 지금처럼 전역 오류(Sentry 가 듣는 길)로도 나간다 — 브라우저의 reportError 만 대역이다(jsdom 에 없다).
const reportError = vi.fn()
beforeEach(() => {
  vi.stubGlobal('reportError', reportError)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('나중에 받는 화면(#724)', () => {
  it('한 번 실패하고 두 번째에 되면 화면이 뜬다', async () => {
    const load = vi.fn().mockRejectedValueOnce(chunkGone()).mockResolvedValue({ default: Loaded })
    renderShell(load)
    expect(await screen.findByRole('heading', { name: '받은 화면' })).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('두 번 다 실패하면 더 받지 않고 안내와 「새로고침」을 보이며 옆 메뉴가 남는다', async () => {
    const error = chunkGone()
    const load = vi.fn().mockRejectedValue(error)
    renderShell(load)
    expect(await screen.findByRole('alert')).toHaveTextContent(NOTICE)
    expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '다른 화면' })).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledWith(error)
  })

  it('안내가 뜬 뒤 다른 메뉴로 옮기면 그 화면이 뜬다', async () => {
    renderShell(vi.fn().mockRejectedValue(chunkGone()))
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('link', { name: '다른 화면' }))
    expect(screen.getByRole('heading', { name: '다른 화면 본문' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('받은 화면 안에서 난 오류는 「못 받음」 안내로 바꾸지 않고 위로 던진다', async () => {
    const boom = new Error('화면 안의 버그')
    const Broken = (): ReactNode => { throw boom }
    class Outer extends Component<{ children: ReactNode }, { error: unknown }> {
      state = { error: null as unknown }
      static getDerivedStateFromError(error: unknown) { return { error } }
      render() { return this.state.error ? <p>바깥이 받음: {(this.state.error as Error).message}</p> : this.props.children }
    }
    const Screen = lazyScreen(async () => ({ default: Broken }))
    render(<MemoryRouter><Outer><Later><Screen /></Later></Outer></MemoryRouter>)
    expect(await screen.findByText('바깥이 받음: 화면 안의 버그')).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('App 의 나중에 받는 화면 열 개가 모두 같은 길을 쓴다', () => {
    const app = readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8')
    expect(app.match(/\blazyScreen\(\(\) => import\(/g)).toHaveLength(10)
    expect(app).not.toMatch(/\blazy\(/)
  })
})
