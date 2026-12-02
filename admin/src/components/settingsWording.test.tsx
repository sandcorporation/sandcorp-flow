/**
 * 설정·붙이기 화면 낱말(#499, #481 낱말표 잇기): Slug·URL·API KEY·Provider·HMAC·escalation·iframe 같은 영어·개발 낱말이 화면에 없고,
 * 「설정 > …」 안내는 실제로 있는 탭 이름을 가리킨다. 코드 식별자·API·저장 값은 그대로다.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import ConfigTab from './ConfigTab'
import FlowEmbedPanel from './FlowEmbedPanel'
import * as api from '../api'

vi.mock('../api')

const CONFIG = {
  slug: 'acme', model_id: 'm', system_prompt: 's', agent_display_name: 'a', webhook_url: '', webhook_type: 'generic', welcome_message: '',
  brand_name: '', hitl_enabled: true, require_identity_verification: false,
  llm_provider_type: '', llm_base_url: '', llm_api_key: '', extraction_model: '',
  embed_provider_type: '', embed_base_url: '', embed_api_key: '', embed_model: '', embed_dim: 1024,
  ocr_provider_type: '', ocr_base_url: '', ocr_api_key: '', ocr_model: '', platform_default_providers_enabled: true,
}

const renderConfig = (section: string) => render(<MemoryRouter initialEntries={[`/tenant/config?section=${section}`]}><ConfigTab /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getTenantConfig).mockResolvedValue(CONFIG as never)
  vi.mocked(api.currentAgentRole).mockReturnValue('admin')
  vi.mocked(api.listSecrets).mockResolvedValue([])
  vi.mocked(api.listAllowedDomains).mockResolvedValue([])
})

// 화면 글(눈에 보이는 글 + 낭독 이름 + 툴팁은 제외) — 영어·개발 낱말이 남지 않았는지 본다.
const OLD_WORDS = /Slug|slug|API KEY|\bKEY\b|Provider|HMAC|visitor_id|escalation|Generic|iframe|scheme:\/\/|OCR|Base URL|Base System Prompt|URL 복사|공개 URL/
const visibleWords = (root: HTMLElement) => {
  const clone = root.cloneNode(true) as HTMLElement
  clone.querySelectorAll('[title]').forEach((el) => el.removeAttribute('title')) // 형식 세부는 툴팁에서만 쓴다
  clone.querySelectorAll('pre').forEach((el) => el.remove()) // 붙여 넣을 코드 예시는 코드다(낱말이 아니다)
  const names = Array.from(clone.querySelectorAll('[aria-label]')).map((el) => el.getAttribute('aria-label')).join(' ')
  return `${clone.textContent} ${names}`
}

describe('설정 화면 낱말(#499)', () => {
  it.each(['general', 'ai', 'handoff', 'security'])('%s 탭에 영어·개발 낱말이 없다', async (section) => {
    const { container } = renderConfig(section)
    await screen.findByRole('tabpanel')
    await screen.findByText('저장')
    if (section === 'ai') await userEvent.click(screen.getByRole('button', { name: /고급 설정/ }))
    expect(visibleWords(container)).not.toMatch(OLD_WORDS)
  })

  it('칸 이름(label)이 새 낱말로 읽힌다', async () => {
    renderConfig('security')
    expect(await screen.findByLabelText('조직 공개 주소')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '공개 주소 저장' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '방문자 신원 확인 요구' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'API 키 재발급' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '주소 복사' })).toBeInTheDocument()
  })

  it('AI 모델 탭: 기본 지시문·OpenAI API 키·이미지 글자 읽기·공급자', async () => {
    renderConfig('general')
    expect(await screen.findByLabelText('기본 지시문')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'AI 모델' }))
    expect(await screen.findByLabelText('OpenAI API 키')).toBeInTheDocument()
    expect(screen.getAllByText(/이미지 글자 읽기/).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: '▸ 고급 설정 (공급자 상세)' }))
    expect(screen.getByLabelText('LLM 공급자 유형')).toBeInTheDocument()
    expect(screen.getByLabelText('이미지 글자 읽기 공급자 유형')).toBeInTheDocument()
  })

  it('알림 주소 유형의 「Generic」은 「일반」이다(저장 값 generic 은 그대로)', async () => {
    renderConfig('handoff')
    const select = await screen.findByLabelText('알림 주소 유형 선택')
    expect(within(select).getByRole('option', { name: '일반' })).toHaveValue('generic')
    expect(screen.getByLabelText('알림 주소')).toBeInTheDocument()
  })

  it('허용 사이트 안내는 https://내사이트.com 꼴이고, 형식 세부(scheme://host)는 툴팁에만 있다', async () => {
    renderConfig('security')
    const hint = await screen.findByText(/https:\/\/내사이트\.com 꼴/)
    expect(hint).toHaveAttribute('title', expect.stringContaining('scheme://host[:port]'))
    expect(hint.textContent).not.toMatch(/scheme|localhost|iframe/)
  })
})

describe('「설정 > …」 안내는 있는 탭 이름을 가리킨다(#499)', () => {
  it('붙이기 칸의 「비어 있음」 안내가 가리키는 탭이 설정에 있다', async () => {
    const f = { id: 'f1', name: '상담', is_public: false, embed_key: 'k', embed_enabled: true, embed_path: '/chatbot/acme/k/', deployed_version: 1, updated_at: '', has_pending_request: false, embed_origins: [] }
    render(<FlowEmbedPanel flow={f as never} deployed canManage={false} origin="https://x.example" onChange={() => {}} />)
    const hint = screen.getByText(/조직 목록을 따름/)
    const target = /설정 > ([^)]+)\)/.exec(hint.textContent ?? '')?.[1]
    expect(target).toBeTruthy()
    renderConfig('general')
    expect(await screen.findByRole('tab', { name: target! })).toBeInTheDocument()
  })
})
