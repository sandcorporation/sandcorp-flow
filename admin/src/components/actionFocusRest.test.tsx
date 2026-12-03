/**
 * #659 남은 자리: 요청 동안 비활성이 되거나 사라지는 단추 뒤 초점이 body 가 아니라 정해진 곳에 있다.
 * fetch 경계만 대역이다. jsdom 은 비활성이 된 단추에 초점을 남기므로, 브라우저처럼 빠지는 것은 held() 가 흉내 낸다.
 */
import { render, screen, waitFor, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import AgentsTab from './AgentsTab'
import DocumentsTab from './DocumentsTab'
import VisitorsTab from './VisitorsTab'
import OperatorTenants from '../pages/OperatorTenants'
import KnowledgeGraphTab from './KnowledgeGraphTab'
import EmbedOriginsField from './EmbedOriginsField'
import LogoutFailedNotice from './LogoutFailedNotice'
import LoadError from './LoadError'
import JoinedNotice from './JoinedNotice'
import AuditSection from './AuditSection'
import ConfigTab from './ConfigTab'
import { TestChat } from './TestPanel'
import { deferred } from '../deferred'
import { setRole } from '../roleStore'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const empty = () => new Response(null, { status: 204 })
type Handler = (url: string, method: string) => Response | Promise<Response> | undefined
function serve(h: Handler) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => h(String(url), init?.method ?? 'GET') ?? json([])))
}
const dropFocus = () => {
  const gone = document.body.appendChild(document.createElement('button'))
  gone.focus()
  gone.remove()
}
/** 요청을 붙잡아 두는 문. release 는 (브라우저처럼 비활성 단추에서 초점을 뺀 뒤) 응답을 보낸다. */
function held() {
  const d = deferred<void>()
  return {
    answer: (res: () => Response) => d.promise.then(res),
    release: async () => {
      if ((document.activeElement as HTMLButtonElement | null)?.disabled) dropFocus()
      await act(async () => { d.resolve() })
    },
  }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = async (el: HTMLElement) => { el.focus(); await userEvent.keyboard('{Enter}') }
const focused = (find: () => Element | null) => waitFor(() => expect(document.activeElement).toBe(find()))
const heading = (name: string) => () => screen.getByRole('heading', { name })

beforeEach(() => setRole('admin'))
afterEach(() => { vi.unstubAllGlobals(); setRole(null) })

describe('팀원 화면: 초대·내보내기', () => {
  const member = (id: string, name: string, role: string) => ({ id, user_id: id, name, email: null, sub_tail: id, is_active: true, role })
  const invite = { id: 'i1', role: 'member', expires_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' }

  async function open({ fail = false } = {}) {
    const members = [member('a1', '김관리', 'admin'), member('a2', '박팀원', 'member')]
    let invites = [invite]
    const gate = held()
    serve((url, m) => {
      if (url.endsWith('/members/me')) return json(members[0])
      if (m !== 'GET') return gate.answer(() => {
        if (fail) return json({}, 500)
        if (url.includes('invite') && m === 'DELETE') { invites = []; return empty() }
        return json({ ...invite, id: 'i2', url: 'https://example.test/invite' }, 201)
      })
      if (url.includes('invite')) return json(invites)
      if (url.endsWith('/members/')) return json(members)
      return undefined
    })
    render(<AgentsTab />)
    await screen.findByRole('button', { name: '팀원 초대 취소' })
    await screen.findByRole('button', { name: '박팀원 내보내기' })
    return gate
  }

  it('「초대 취소」 뒤에는 대기 중인 초대 제목에 있다', async () => {
    const gate = await open()
    await press(button('팀원 초대 취소'))
    await gate.release()
    await screen.findByText('대기 중인 초대가 없습니다.')
    await focused(heading('대기 중인 초대'))
  })

  it('「초대 취소」가 거절되면 그 단추로 돌아온다', async () => {
    const gate = await open({ fail: true })
    await press(button('팀원 초대 취소'))
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => button('팀원 초대 취소'))
  })

  it('「내보내기」가 거절되면 그 단추로 돌아온다', async () => {
    const gate = await open({ fail: true })
    await press(button('박팀원 내보내기'))
    await press(await screen.findByRole('button', { name: '내보내기' }))
    await waitFor(() => expect(button('박팀원 내보내기')).toBeDisabled())
    await gate.release()
    await screen.findByText('내보내지 못했습니다.')
    await focused(() => button('박팀원 내보내기'))
  })

  it('「초대 링크 만들기」가 거절되면 그 단추로 돌아온다', async () => {
    const gate = await open({ fail: true })
    await press(button('초대 링크 만들기'))
    await gate.release()
    await screen.findByText('초대 링크를 만들지 못했습니다.')
    await focused(() => button('초대 링크 만들기'))
  })

  it('새 링크 카드를 닫으면 「초대 링크 만들기」에 있다', async () => {
    const gate = await open()
    await press(button('초대 링크 만들기'))
    await gate.release()
    await screen.findByLabelText('초대 링크')
    await press(button('닫기'))
    await focused(() => button('초대 링크 만들기'))
  })

  it('다음 링크를 만드는 중에 카드를 닫으면 「팀원 초대」 제목에 있다(#680)', async () => {
    const later = deferred<Response>()
    let posts = 0
    const made = () => json({ ...invite, id: 'i2', url: 'https://example.test/invite' }, 201)
    serve((url, m) => {
      if (url.endsWith('/members/me')) return json({ id: 'a1', user_id: 'a1', name: '김관리', role: 'admin', is_active: true })
      if (m === 'POST') return ++posts === 1 ? made() : later.promise
      return json([])
    })
    render(<AgentsTab />)
    await press(await screen.findByRole('button', { name: '초대 링크 만들기' }))
    await screen.findByLabelText('초대 링크')
    await press(button('초대 링크 만들기'))
    await press(button('닫기'))
    await focused(heading('팀원 초대'))
    await act(async () => { later.resolve(made()) })
  })
})

describe('문서 화면', () => {
  async function open({ fail = false, freshness = 'fresh' } = {}) {
    let name = 'a.txt'
    let state = freshness
    const gate = held()
    serve((url, m) => {
      if (m !== 'GET') return gate.answer(() => {
        if (fail) return json({}, 500)
        if (m === 'PATCH') name = 'b.txt'
        if (url.includes('rebuild')) state = 'rebuilding'
        return json({ id: 'd1', name, status: 'ready', error_message: '' })
      })
      if (url.endsWith('/documents/')) return json([{ id: 'd1', name, status: 'ready', error_message: '' }])
      return json({ freshness: state })
    })
    render(<DocumentsTab />)
    await screen.findByRole('button', { name: 'a.txt 이름 수정' })
    return gate
  }

  it('이름을 저장하면 그 행의 「이름 수정」에 있다', async () => {
    const gate = await open()
    await press(button('a.txt 이름 수정'))
    await press(button('저장'))
    await gate.release()
    await screen.findByRole('button', { name: 'b.txt 이름 수정' })
    await focused(() => button('b.txt 이름 수정'))
  })

  it('저장이 거절되면 「저장」으로 돌아온다', async () => {
    const gate = await open({ fail: true })
    await press(button('a.txt 이름 수정'))
    await press(button('저장'))
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => button('저장'))
  })

  it('이름 고치기를 「취소」하면 「이름 수정」에 있다', async () => {
    await open()
    await press(button('a.txt 이름 수정'))
    await press(button('취소'))
    await focused(() => button('a.txt 이름 수정'))
  })

  it('삭제가 거절되면 그 「삭제」로 돌아온다', async () => {
    const gate = await open({ fail: true })
    await press(button('a.txt 삭제'))
    await press(await screen.findByRole('button', { name: '삭제' }))
    await waitFor(() => expect(button('a.txt 삭제')).toBeDisabled())
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => button('a.txt 삭제'))
  })

  it('「요약 갱신」 뒤에는 전체 요약 상태에 있다', async () => {
    const gate = await open({ freshness: 'stale' })
    await press(await screen.findByRole('button', { name: '요약 갱신' }))
    await gate.release()
    await focused(() => screen.getByTestId('graph-freshness'))
  })
})

describe('손님 기억', () => {
  async function open({ fail = false } = {}) {
    let rows = [{ id: 'm1', key: 'a', value: '1' }]
    const gate = held()
    serve((url, m) => {
      if (m !== 'GET') return gate.answer(() => {
        if (fail) return json({}, 500)
        if (m === 'DELETE') { rows = []; return empty() }
        return json(rows[0])
      })
      if (url.endsWith('/memory/')) return json(rows)
      return undefined
    })
    render(
      <MemoryRouter initialEntries={['/tenant/visitors/v1']}>
        <Routes><Route path="/tenant/visitors/:visitorId" element={<VisitorsTab />} /></Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: '수정' })
    return gate
  }

  it('「수정」은 키 칸으로, 「취소」는 「수정」으로 옮긴다', async () => {
    await open()
    await press(button('수정'))
    await focused(() => screen.getByLabelText('기억 키'))
    const cancel = button('취소')
    await press(cancel)
    expect(cancel).not.toBeInTheDocument() // 「취소」 자리를 「삭제」가 물려받으면 Enter 한 번 더로 지워진다
    await focused(() => button('수정'))
  })

  it('저장하면 「수정」에 있다', async () => {
    const gate = await open()
    await press(button('수정'))
    await press(button('저장'))
    await gate.release()
    await focused(() => button('수정'))
  })

  it('저장이 거절되면 「저장」에 있다', async () => {
    const gate = await open({ fail: true })
    await press(button('수정'))
    await press(button('저장'))
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => button('저장'))
  })

  it('삭제하면 「기억」 제목에, 거절되면 「삭제」에 있다', async () => {
    const gate = await open()
    await press(button('삭제'))
    await gate.release()
    await screen.findByText('기억 없음')
    await focused(heading('기억'))
  })

  it('삭제가 거절되면 「삭제」에 있다', async () => {
    const gate = await open({ fail: true })
    await press(button('삭제'))
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => button('삭제'))
  })
})

describe('조직 화면', () => {
  async function open({ fail = false } = {}) {
    const rows = [{ id: 't1', name: '모래상회', slug: 'morae', is_active: true, created_at: null, active_admin_count: 1 }]
    const gate = held()
    serve((url, m) => {
      if (m !== 'GET') return gate.answer(() => {
        if (fail) return json({}, 500)
        if (url.includes('invite')) return json({ url: 'https://example.test/i' })
        if (m === 'DELETE' || url.includes('suspend')) return json({})
        return json({ id: 't2', name: '새상회', tenant_key: 'k', admin_invite_url: 'https://example.test/n' }, 201)
      })
      return json(rows)
    })
    render(<OperatorTenants />)
    await screen.findByRole('button', { name: '모래상회 정지' })
    return gate
  }
  const add = async () => {
    await userEvent.type(screen.getByLabelText('조직 이름'), '새상회')
    await press(button('추가'))
  }

  it('「추가」 뒤에는 새 키 안내에 있고, 닫으면 이름 칸에 있다', async () => {
    const gate = await open()
    await add()
    await gate.release()
    await focused(() => screen.getByTestId('created-key'))
    await press(button('✕ 닫기'))
    await focused(() => screen.getByLabelText('조직 이름'))
  })

  it('「추가」가 거절되면 이름 칸에 있다', async () => {
    const gate = await open({ fail: true })
    await add()
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => screen.getByLabelText('조직 이름'))
  })

  it('초대 링크를 만들면 링크 안내에, 닫으면 그 단추에 있다', async () => {
    const gate = await open()
    await press(button('모래상회 관리자 초대 링크 만들기'))
    await gate.release()
    await focused(() => screen.getByTestId('admin-invite'))
    await press(button('✕ 닫기'))
    await focused(() => button('모래상회 관리자 초대 링크 만들기'))
  })

  it('그 행이 잠긴 사이 링크 안내를 닫으면 조직 목록 제목에 있다(#680)', async () => {
    const rows = [{ id: 't1', name: '모래상회', slug: 'morae', is_active: true, created_at: null, active_admin_count: 1 }]
    const later = deferred<Response>()
    serve((url, m) => {
      if (m === 'GET') return json(rows)
      return url.includes('invite') ? json({ url: 'https://example.test/i' }) : later.promise
    })
    render(<OperatorTenants />)
    await press(await screen.findByRole('button', { name: '모래상회 관리자 초대 링크 만들기' }))
    await screen.findByTestId('admin-invite')
    await press(button('모래상회 정지'))
    await press(await screen.findByRole('button', { name: '정지' }))
    await waitFor(() => expect(button('모래상회 관리자 초대 링크 만들기')).toBeDisabled())
    await press(button('✕ 닫기'))
    await focused(() => screen.getByRole('heading', { name: /조직 목록/ }))
    await act(async () => { later.resolve(json({}, 500)) })
  })

  it.each([['정지', '정지'], ['삭제', '삭제']])('%s 가 거절되면 그 단추로 돌아온다', async (action, confirm) => {
    const gate = await open({ fail: true })
    await press(button(`모래상회 ${action}`))
    await press(await screen.findByRole('button', { name: confirm }))
    await waitFor(() => expect(button(`모래상회 ${action}`)).toBeDisabled())
    await gate.release()
    await screen.findByRole('alert')
    await focused(() => button(`모래상회 ${action}`))
  })
})

describe('단추 하나짜리 요청', () => {
  it('낱말 「검색」 뒤에는 그 단추에 있다', async () => {
    const gate = held()
    serve(() => gate.answer(() => json({ nodes: [], edges: [] })))
    render(<MemoryRouter><KnowledgeGraphTab /></MemoryRouter>)
    await userEvent.type(screen.getByLabelText('낱말 검색'), '환불')
    await press(button('검색'))
    await gate.release()
    await screen.findByTestId('kg-no-results')
    await focused(() => button('검색'))
  })

  it('「허용 사이트 저장」 뒤에는 그 단추에 있다', async () => {
    const later = deferred<string[]>()
    render(<EmbedOriginsField origins={[]} canManage emptyHint="어디서나" onSave={() => later.promise} />)
    await press(button('허용 사이트 저장'))
    dropFocus()
    await act(async () => { later.resolve(['https://example.com']) })
    await focused(() => button('✓ 저장됨'))
  })

  it('「로그아웃 다시 시도」가 다시 실패해도 초점은 그 단추에 있다', async () => {
    const later = deferred<void>()
    render(<LogoutFailedNotice message="로그아웃하지 못했습니다." onRetry={() => later.promise} />)
    await press(button('로그아웃 다시 시도'))
    expect(button('로그아웃 다시 시도')).not.toBeDisabled()
    expect(button('로그아웃 다시 시도')).toHaveAttribute('aria-disabled', 'true')
    await act(async () => { later.resolve() })
    expect(document.activeElement).toBe(button('로그아웃 다시 시도'))
  })

  it('「새 대화」 뒤에는 입력칸에 있다', async () => {
    function Chat() {
      const [turns, setTurns] = useState([{ n: 1, message: '안녕', reply: '네', errors: [], pending: false } as never])
      return <TestChat turns={turns} busy={false} send={() => {}} reset={() => setTurns([])} readOnly={false} />
    }
    render(<Chat />)
    await press(button('새 대화'))
    await focused(() => screen.getByLabelText('시험 메시지'))
  })

  const turn = { n: 1, message: '안녕', reply: '네', entries: [], errors: [], pending: false } as never
  const exhausted = { code: 'try_turns_exhausted', title: '체험 대화를 모두 썼어요', text: '가입하면 이어서 시험할 수 있어요.', closed: true }
  const chat = () => screen.getByRole('region', { name: '시험 대화' })

  it('읽기 전용이라 입력칸이 잠겨 있으면 「새 대화」 뒤에는 「시험 대화」 구역에 있다(#680)', async () => {
    function Chat() {
      const [turns, setTurns] = useState([turn])
      return <TestChat turns={turns} busy={false} send={() => {}} reset={() => setTurns([])} readOnly />
    }
    render(<Chat />)
    await press(button('새 대화'))
    expect(screen.getByLabelText('시험 메시지')).toBeDisabled()
    await focused(chat)
  })

  const Closing = ({ closed }: { closed: boolean }) => (
    <>
      <button type="button">밖</button>
      <TestChat turns={[turn]} busy={false} send={() => {}} reset={() => {}} readOnly={false} refusal={closed ? exhausted : null} />
    </>
  )

  it('대화를 다 써 쓰던 입력칸이 잠기면 「시험 대화」 구역에 있다(#680)', async () => {
    const view = render(<Closing closed={false} />)
    screen.getByLabelText('시험 메시지').focus()
    view.rerender(<Closing closed />)
    await focused(chat)
  })

  it('다 쓴 때 초점이 이미 밖에 있으면 두고, 잠긴 채 다시 그려진 대화는 초점을 가져오지 않는다(#680)', async () => {
    const view = render(<Closing closed={false} />)
    button('밖').focus()
    view.rerender(<Closing closed />)
    expect(document.activeElement).toBe(button('밖'))
    view.unmount()
    render(<Closing closed />)
    expect(document.activeElement).toBe(document.body)
  })
})

describe('사라지는 안내·다시 시도', () => {
  it('「다시 시도」가 성공해 안내가 사라지면 그 구역 제목에 있다', async () => {
    function Page() {
      const [failed, setFailed] = useState(true)
      return <section><h2>흐름 목록</h2>{failed && <LoadError message="못 불러왔습니다." onRetry={async () => setFailed(false)} />}</section>
    }
    render(<Page />)
    await press(button('다시 시도'))
    await focused(heading('흐름 목록'))
  })

  it('초점이 다른 곳에 있으면 사라져도 옮기지 않는다', async () => {
    function Page() {
      const [failed, setFailed] = useState(true)
      return <section><h2>제목</h2><input aria-label="끝내기" onFocus={() => setFailed(false)} />
        {failed && <LoadError message="못 불러왔습니다." onRetry={() => {}} />}</section>
    }
    render(<Page />)
    screen.getByLabelText('끝내기').focus()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(document.activeElement).toBe(screen.getByLabelText('끝내기'))
  })

  it('합류 안내를 닫으면 화면 제목에 있다', async () => {
    function Page() {
      const [open, setOpen] = useState(true)
      return <main>{open && <JoinedNotice tenantName="모래상회" role="member" onClose={() => setOpen(false)} />}<h1>문서</h1></main>
    }
    render(<Page />)
    await press(button('합류 안내 닫기'))
    await focused(heading('문서'))
  })

  it('마지막 「더 보기」 뒤에는 「연결 기록」 제목에 있다', async () => {
    const event = (id: string) => ({ id, tool: 'x', result_code: 'ok', created_at: '2026-12-01T00:00:00Z', user_sub: 'sub-000001', client_id: '' })
    serve((url) => (url.includes('cursor=') ? json({ items: [event('2')], next_cursor: null }) : json({ items: [event('1')], next_cursor: 'c' })))
    render(<AuditSection />)
    await press(await screen.findByRole('button', { name: '더 보기' }))
    await focused(heading('연결 기록'))
  })
})

describe('설정 화면에서 사라지는 단추', () => {
  const config = {
    model_id: 'm', system_prompt: 's', agent_display_name: 'a', webhook_url: '', webhook_type: '', welcome_message: '', brand_name: '',
    hitl_enabled: true, require_identity_verification: false, llm_provider_type: '', llm_base_url: '', llm_api_key: '', extraction_model: '',
    embed_provider_type: '', embed_base_url: '', embed_api_key: '', embed_model: '', embed_dim: 1024, ocr_provider_type: '', ocr_base_url: '',
    ocr_api_key: '', ocr_model: '', platform_default_providers_enabled: true,
  }
  function open(section: string) {
    serve((url, m) => {
      if (url.includes('quick')) return json({ ...config, llm_provider_type: 'openai', embed_provider_type: 'openai', ocr_provider_type: 'openai' })
      if (m === 'POST' && url.includes('key')) return json({ new_tenant_key: 'new-key' })
      if (url.includes('config') && m === 'GET') return json(config)
      return undefined
    })
    render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)
  }

  it('빠른 시작이 끝나 카드가 사라지면 「AI 제공자」 요약에 있다', async () => {
    open('ai')
    await userEvent.type(await screen.findByLabelText('OpenAI API 키'), 'sk-x')
    await press(button('시작하기'))
    await focused(() => screen.getByTestId('provider-summary'))
  })

  it('휴일을 지우면 「휴일 추가」 칸에 있다', async () => {
    open('handoff')
    const day = await screen.findByLabelText('휴일 추가')
    await userEvent.type(day, '2026-12-25')
    await userEvent.click(within(day.parentElement!).getByRole('button', { name: '추가' }))
    await press(button('휴일 2026-12-25 삭제'))
    await focused(() => screen.getByLabelText('휴일 추가'))
  })

  it('키 재발급 취소는 「재발급」, 재발급 끝은 「복사」, 「확인 완료」는 「재발급」에 있다', async () => {
    open('security')
    const reissue = () => button('서버 연동 키 재발급')
    await press(await screen.findByRole('button', { name: '서버 연동 키 재발급' }))
    await press(button('취소'))
    await focused(reissue)
    await press(reissue())
    await press(button(/정말 재발급/))
    await focused(() => button('복사'))
    await press(button('확인 완료'))
    await focused(reissue)
  })
})
