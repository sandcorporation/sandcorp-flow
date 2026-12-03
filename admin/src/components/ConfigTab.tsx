import { useState, useEffect, useRef } from 'react'
import { APPROVER_SHORTAGE } from '@/lib/deploy'
import { useSearchParams } from 'react-router-dom'
import { getTenantConfig, updateTenantConfig, resetTenantKey, updateTenantSlug, fetchProviderModels, quickSetupOpenAI } from '../api'
import type { FlowOut, TenantConfigOut } from '../generated/model'
import { appsFlowsApiFlowsList } from '../generated/endpoints/flows/flows'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import PricingSection from './PricingSection'
import SecretsSection from './SecretsSection'
import { SettingsFormsContext, useSettingsForms } from '../lib/settingsForms'
import { changedFields, mergeSaved } from '../lib/changedFields'
import AuditSection from './AuditSection'
import InfoTip from './InfoTip'
import EmbedGuideCard from './EmbedGuideCard'
import { useIsAdmin } from '../lib/useAgentRole'
import { HttpError } from '../mutator'
import CopyFailed from './CopyFailed'
import CopiedStatus from './CopiedStatus'
import LoadError from './LoadError'
import { ACTION_FAILED, LOAD_FAILED, failureMessage, koreanDetail, settle } from '../lib/failure'
import { copyText, selectContents } from '../lib/clipboard'
import { useAnnouncer } from '../lib/useAnnouncer'
import { panelProps, tabProps, tabsKeyDown } from '../lib/tabs'
import ScreenTitle from './ScreenTitle'
import { SCREEN } from '../lib/screenNames'
import { focusSettled } from '../lib/focus'
import { useFocusNext } from '../lib/useFocusNext'
import { useArrivalFocus } from '../lib/useArrivalFocus'

type DaySchedule = { enabled?: boolean; start?: string; end?: string }
/** 상담 시간 기준 시간대 — 서버에는 IANA 이름을 그대로 보낸다. 목록에 없는 저장값은 그 값이 선택지로 더해진다(#575). */
const TIMEZONES: [string, string][] = [
  ['Asia/Seoul', '서울'], ['Asia/Tokyo', '도쿄'], ['Asia/Shanghai', '상하이'], ['Asia/Singapore', '싱가포르'], ['Asia/Bangkok', '방콕'],
  ['Europe/London', '런던'], ['Europe/Paris', '파리'], ['America/New_York', '뉴욕'], ['America/Los_Angeles', '로스앤젤레스'], ['UTC', '협정 세계시(UTC)'],
]

const WEEKDAYS: [string, string][] = [
  ['mon', '월'], ['tue', '화'], ['wed', '수'], ['thu', '목'], ['fri', '금'], ['sat', '토'], ['sun', '일'],
]

// 모델 드롭다운 후보 = provider에서 실제 조회한 모델 + 현재 저장값(중복 제거). 하드코딩 제안은
// 두지 않는다 — provider-agnostic하게 섞이면(예: OpenAI인데 anthropic/* 노출) 혼란·오작동한다.
// 목록에 없는 모델은 바로 아래 "직접 입력"으로 넣는다.
function modelOptions(loaded: string[], current: string): string[] {
  return Array.from(new Set([...loaded, current].filter(Boolean)))
}

const WEBHOOK_TYPES = [
  { value: '', label: '없음' }, { value: 'slack', label: 'Slack' },
  { value: 'discord', label: 'Discord' }, { value: 'generic', label: '일반' },
]
// 탭 머리 설명 문장은 두지 않는다 — 탭 이름만으로 읽힌다(#498). 쓸모 있는 한 마디만 탭의 짧은 툴팁(`tip`)으로 둔다.
const SECTIONS: { id: string; label: string; tip?: string }[] = [
  { id: 'general', label: '일반' },
  { id: 'ai', label: 'AI 모델', tip: '모르면 담당 개발자와 함께 설정하세요' },
  { id: 'handoff', label: '사람 상담 넘김' },
  { id: 'deploy', label: '배포' },
  { id: 'security', label: '공개 주소·보안' },
  { id: 'secrets', label: '비밀·허용 도메인' },
  { id: 'billing', label: '요금' },
  { id: 'audit', label: '연결 기록' }, // 관리자만 보인다(감사 로그 읽기는 Admin 권한, #552)
]

const ADMIN_ONLY_SECTIONS = ['audit']

const hint = 'mt-1 text-xs text-muted-foreground'
const errorCls = 'mt-1 text-sm text-destructive'

export default function ConfigTab() {
  const [searchParams, setSearchParams] = useSearchParams()
  const isAdmin = useIsAdmin()  // Slug 변경·키 재발급은 Admin 전용(ADR-0025)
  const sections = SECTIONS.filter(s => isAdmin || !ADMIN_ONLY_SECTIONS.includes(s.id))
  const SECTION_IDS = sections.map(s => s.id)
  const section = searchParams.get('section') || 'general'
  const setSection = (id: string) => setSearchParams({ section: id }, { replace: true })
  const tabCurrent = SECTION_IDS.includes(section) ? section : SECTION_IDS[0] // 모르는 값이어도 tab stop 하나는 남긴다

  const [config, setConfig] = useState<TenantConfigOut>({
    model_id: '', system_prompt: '', agent_display_name: '상담원',
    webhook_url: '', webhook_type: '', welcome_message: '',
  } as unknown as TenantConfigOut)
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [keyCopyFailed, setKeyCopyFailed] = useState(false)
  const [keyCopied, setKeyCopied] = useState(false)
  const newKeyRef = useRef<HTMLElement>(null)
  // 눌린 단추가 사라지는 동작 뒤 초점(#659)
  const focusNext = useFocusNext()
  const summaryRef = useRef<HTMLDivElement>(null)
  const holidayRef = useRef<HTMLInputElement>(null)
  const resetKeyRef = useRef<HTMLButtonElement>(null)
  const copyKeyRef = useRef<HTMLButtonElement>(null)
  const [flows, setFlows] = useState<FlowOut[] | undefined>(undefined) // 「내 사이트에 붙이기」 카드의 임베드 켠 흐름(#247)
  const [resetConfirm, setResetConfirm] = useState(false)
  const [slug, setSlug] = useState('')
  const [slugSaved, setSlugSaved] = useState(false)
  const [llmModels, setLlmModels] = useState<string[]>([])
  const [embedModels, setEmbedModels] = useState<string[]>([])
  const [ocrModels, setOcrModels] = useState<string[]>([])
  const [llmModelError, setLlmModelError] = useState('')
  const [embedModelError, setEmbedModelError] = useState('')
  const [ocrModelError, setOcrModelError] = useState('')
  // OpenAI 한방 + Provider 상세(고급) collapse 상태
  const [oneShotKey, setOneShotKey] = useState('')
  const [oneShotError, setOneShotError] = useState('')
  const [oneShotBusy, setOneShotBusy] = useState(false)
  const oneShotKeyRef = useRef<HTMLInputElement>(null)
  const oneShotCardRef = useRef<HTMLDivElement>(null)
  const [slugError, setSlugError] = useState('')
  const [resetError, setResetError] = useState('')
  const [showProviderAdvanced, setShowProviderAdvanced] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [scopeError, setScopeError] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [approvalError, setApprovalError] = useState('') // 승인할 다른 관리자가 없어 켜지 못했다(서버 409, #610)
  const approvalErrorRef = useRef<HTMLParagraphElement>(null)
  // 늦게 온 409 가 사람이 그 사이 옮긴 초점을 빼앗지 않는다 — 초점이 누른 「저장」에 있거나 빠졌을 때만 옮긴다(#633).
  const saveButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (approvalError) focusSettled(approvalErrorRef.current, saveButtonRef.current) }, [approvalError])
  // 마지막으로 서버에서 받은 값 — 전체 저장은 이것과 달라진 필드만 보낸다(#634): 같은 값까지 되돌려 보내면 그 사이 다른 관리자가 바꾼 칸이 옛 값이 된다.
  const savedConfig = useRef<Partial<TenantConfigOut>>({})
  const receive = (next: TenantConfigOut) => { savedConfig.current = next; setConfig(next) }
  // 폼을 저장하면 다른 폼에 남은 앞 오류를 지운다(공개 주소·허용 사이트·비밀·도메인·전체 저장·키 재발급, #606)
  const forms = useSettingsForms((form) => {
    if (form !== 'slug') setSlugError('')
    if (form !== 'save') { setSaveError(''); setScopeError('') }
    if (form !== 'reset') setResetError('')
  })
  const announceForm = forms.announce
  const [holidayInput, setHolidayInput] = useState('')
  const { region: doneRegion, announce: say } = useAnnouncer() // 한 번에 설정·키 재발급·모델 불러오기는 화면만 바뀐다 — 말로 알린다(#684)
  const loaded = (kind: string, models: string[]) => { say(`${kind} ${models.length}개를 불러왔습니다.`); return models }
  // 링크로 도착하면(#659) section 이 있으면 그 섹션 제목에, 없으면 화면 제목(h1)에 초점을 둔다.
  const rootRef = useRef<HTMLDivElement>(null)
  const sectionTitle = sections.find(s => s.id === section)?.label
  useArrivalFocus(!loading, () => {
    const head = rootRef.current?.querySelector<HTMLElement>(searchParams.get('section') ? 'h2' : 'h1')
    head?.setAttribute('tabindex', '-1')
    return head
  })

  const schedule = ((config as TenantConfigOut).hitl_schedule || {}) as Record<string, DaySchedule>
  const holidays = ((config as TenantConfigOut).hitl_holidays || []) as string[]
  const setDay = (key: string, patch: DaySchedule) =>
    setConfig(c => {
      const sched = ((c as TenantConfigOut).hitl_schedule || {}) as Record<string, DaySchedule>
      return { ...c, hitl_schedule: { ...sched, [key]: { ...(sched[key] || {}), ...patch } } } as TenantConfigOut
    })
  const addHoliday = (d: string) => {
    if (d && !holidays.includes(d)) setConfig(c => ({ ...c, hitl_holidays: [...holidays, d] }) as TenantConfigOut)
  }
  const removeHoliday = (d: string) =>
    setConfig(c => ({ ...c, hitl_holidays: holidays.filter(x => x !== d) }) as TenantConfigOut)

  const loadLlmModels = async () => {
    setLlmModelError('')
    try {
      setLlmModels(loaded('대화 모델', await fetchProviderModels('llm', config.llm_provider_type, config.llm_base_url, config.llm_api_key, config.model_id)))
    } catch { setLlmModelError('대화 모델 목록을 불러오지 못했습니다 — 접속 주소와 API 키를 확인하세요') }
  }
  const loadEmbedModels = async () => {
    setEmbedModelError('')
    try {
      setEmbedModels(loaded('문서 색인 모델', await fetchProviderModels('embed', config.embed_provider_type, config.embed_base_url, config.embed_api_key, config.embed_model)))
    } catch { setEmbedModelError('문서 색인 모델 목록을 불러오지 못했습니다 — 접속 주소와 API 키를 확인하세요') }
  }
  const loadOcrModels = async () => {
    setOcrModelError('')
    try {
      setOcrModels(loaded('이미지 글자 읽기 모델', await fetchProviderModels('ocr', config.ocr_provider_type, config.ocr_base_url, config.ocr_api_key, config.ocr_model)))
    } catch { setOcrModelError('이미지 글자 읽기 모델 조회 실패 — 접속 주소 / API 키를 확인하세요') }
  }
  // OpenAI 키 1개로 3종(대화·문서 색인·이미지 글자 읽기)을 기본값으로 한 번에 설정한다(한방).
  const handleQuickSetup = async () => {
    if (oneShotBusy) return // 처리 중 단추는 disabled 가 아니라 aria-disabled — 초점이 body 로 빠지지 않게(#495)
    setOneShotError(''); setOneShotBusy(true)
    try {
      const updated = await quickSetupOpenAI(oneShotKey.trim())
      receive(updated as TenantConfigOut)   // 3종이 openai가 됨 → 요약 카드로 전환
      setOneShotKey('')
      say('OpenAI 설정을 저장했습니다.')
      focusNext({ target: () => summaryRef.current }) // 카드가 사라진다 — 요약으로
    } catch (e) {
      // 키를 서버가 거절(400)했을 때만 「키를 확인하세요」 — 응답 없음·5xx 는 일반 문구(#474).
      setOneShotError(e instanceof HttpError && e.status === 400 ? '설정 실패 — OpenAI API 키를 확인하세요.' : `설정 실패 — ${failureMessage(e, ACTION_FAILED)}`)
    }
    finally { setOneShotBusy(false) }
    focusSettled(oneShotKeyRef.current, oneShotCardRef.current) // 성공하면 카드가 사라져 ref 가 비어 있다 — 실패 때만 키 칸으로
  }
  const handleSaveSlug = async () => {
    announceForm('slug')
    setSlugError('')
    try {
      await updateTenantSlug(slug)
      setSlugSaved(true)
      setTimeout(() => setSlugSaved(false), 2000)
    } catch (e) { setSlugError(failureMessage(e, ACTION_FAILED)) } // 400 은 api.ts 가 이유를 말하는 Error 로 바꿔 준다 — 그 밖은 일반 문구
  }

  const loadConfig = async () => {
    setLoadError('')
    const r = await settle(getTenantConfig)
    if (!r.ok) { setLoadError(failureMessage(r.error, LOAD_FAILED)); return }
    receive(r.value)
    setSlug(r.value.slug || '')   // 새로고침 시 저장된 공개 주소를 입력에 복원
    setLoading(false)
  }

  useEffect(() => {
    void loadConfig()
    appsFlowsApiFlowsList().then(r => setFlows(r.data as unknown as FlowOut[])).catch(() => {}) // failure-ok: 못 받아도 카드는 기본 흐름 코드만 보인다
  }, [])

  const handleSave = async () => {
    announceForm('save')
    setSaveError(''); setScopeError(''); setApprovalError('')
    // 주제 범위 제어를 켜려면 응대 범위가 있어야 한다(빈 채로 켜면 백엔드가 400으로 막는다 — 미리 안내).
    if (config.topic_scope_enabled && !(config.scope_description || '').trim()) {
      setScopeError('주제 범위 제어를 켜려면 응대 범위를 입력하세요.')
      return
    }
    const sent = changedFields(savedConfig.current, config)
    try {
      const response = (await updateTenantConfig(sent)) as Partial<TenantConfigOut> | undefined
      // 응답은 서버의 지금 값이다 — 저장 사이에 내가 고치지 않은 칸은 다른 관리자가 바꾼 값까지 화면에 받는다.
      const before = savedConfig.current
      savedConfig.current = { ...before, ...sent, ...response }
      setConfig(now => mergeSaved(now, { ...before, ...sent }, savedConfig.current))
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      // 승인할 다른 관리자가 없으면 서버가 409 로 막는다 — 까닭을 켜려던 칸 옆에 보이고 칸은 꺼진 채로 둔다(#610).
      if (e instanceof HttpError && e.status === 409 && (e.body as { code?: string } | undefined)?.code === 'approval_needs_second_admin') {
        setApprovalError(koreanDetail((e.body as { detail?: unknown }).detail, '승인할 다른 관리자가 없습니다.'))
        setConfig(c => ({ ...c, deploy_requires_approval: false }))
        return
      }
      // 400 은 서버 문구 그대로(상담 시간 형식·Provider 연결 검증 실패처럼 서버가 이유를 구분해 준다). 응답 없음·5xx 는 일반 문구.
      const detail = e instanceof HttpError && e.status === 400 ? (e.body as { detail?: unknown } | undefined)?.detail : undefined
      setSaveError(`저장 실패 — ${koreanDetail(detail, '') || failureMessage(e, ACTION_FAILED)}`)
    }
  }
  const handleResetKey = async () => {
    if (!resetConfirm) { setResetConfirm(true); return }
    announceForm('reset')
    setResetError('')
    try {
      const data = await resetTenantKey()
      setNewKey(data.new_tenant_key)
      setKeyCopyFailed(false)
      setKeyCopied(false)
      setResetConfirm(false)
      say('새 서버 연동 키를 발급했습니다. 한 번만 보입니다.')
      focusNext({ target: () => copyKeyRef.current })
    } catch (e) { setResetError(failureMessage(e, '재발급하지 못했습니다. 잠시 뒤 다시 시도하세요.')); setResetConfirm(false) }
  }

  const copyNewKey = async (key: string) => {
    const ok = await copyText(key)
    setKeyCopied(ok)
    setKeyCopyFailed(!ok)
    if (!ok) selectContents(newKeyRef.current)
  }

  if (loading) return loadError
    ? <LoadError message={loadError} onRetry={loadConfig} />
    : <p className="text-sm text-muted-foreground">로딩 중...</p>

  // Provider 상태: 미설정(LLM 빈값) / 3종 동일 타입 / 섞임. 상단 카드·고급 collapse 결정.
  const llmType = config.llm_provider_type || ''
  const isUnset = llmType === ''
  const allSameProvider = !isUnset && llmType === (config.embed_provider_type || '') && llmType === (config.ocr_provider_type || '')
  const isMixedProvider = !isUnset && !allSameProvider
  const providerAdvancedOpen = isMixedProvider || showProviderAdvanced
  const providerLabel = (t: string) => ({ openai: 'OpenAI', anthropic: 'Claude', custom: '직접 연결' } as Record<string, string>)[t] || '기본'

  return (
    <SettingsFormsContext.Provider value={forms}>
    <div ref={rootRef} className="max-w-3xl">
      <ScreenTitle>{SCREEN.config}</ScreenTitle>
      {doneRegion}
      <div role="tablist" className="mb-1 flex flex-wrap gap-x-1 border-b border-border">
        {sections.map(s => (
          <button key={s.id} type="button" title={s.tip} {...tabProps('config', s.id, tabCurrent)} onClick={() => setSection(s.id)}
            onKeyDown={e => tabsKeyDown(e, SECTION_IDS, tabCurrent, setSection, 'config')}
            className={cn('shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors',
              section === s.id ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {s.label}
          </button>
        ))}
      </div>
      <div {...panelProps('config', tabCurrent)} className="pt-4">
      {/* 낭독용 섹션 제목 — 「연결 기록」은 자기 제목이 있다 */}
      {sectionTitle && section !== 'audit' && <h2 className="sr-only">{sectionTitle}</h2>}

      {/* ── 일반 ─────────────────────────────────────────── */}
      {section === 'general' && (
        <div className="space-y-6">
          <div className="space-y-2">
            <Label>브랜드 텍스트</Label>
            <Input aria-label="브랜드 텍스트" value={config.brand_name || ''}
              onChange={e => setConfig(c => ({ ...c, brand_name: e.target.value }))} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="welcome-message">환영 메시지</Label>
            <Textarea id="welcome-message" value={config.welcome_message}
              onChange={e => setConfig(c => ({ ...c, welcome_message: e.target.value }))} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="system-prompt">기본 지시문</Label>
            <Textarea id="system-prompt" data-testid="system-prompt-input" className="min-h-[200px] font-mono text-xs"
              value={config.system_prompt} onChange={e => setConfig(c => ({ ...c, system_prompt: e.target.value }))} />
            <InfoTip label="지시문 예시">예: "친절한 쇼핑몰 상담원처럼 존댓말로 답하라."</InfoTip>
          </div>
          <div className="space-y-2">
            <Label htmlFor="agent-display-name">상담원 표시 이름</Label>
            <Input id="agent-display-name" value={config.agent_display_name}
              onChange={e => setConfig(c => ({ ...c, agent_display_name: e.target.value }))} placeholder="상담원" />
          </div>

          {/* ── 주제범위 제어 ── */}
          <div className="space-y-2 border-t border-border pt-6">
            <div className="flex items-center gap-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4 rounded border-input" aria-label="주제 범위 제어"
                  checked={!!config.topic_scope_enabled}
                  onChange={e => setConfig(c => ({ ...c, topic_scope_enabled: e.target.checked }))} />
                주제 범위 제어
              </label>
              <InfoTip label="주제 범위 제어 안내">응대 범위 밖 질문을 거절합니다.</InfoTip>
            </div>
            {config.topic_scope_enabled && (
              <div className="space-y-4 border-l-2 border-border pl-3 pt-2">
                <div className="space-y-2">
                  <Label>응대 범위</Label>
                  <Textarea aria-label="응대 범위" value={config.scope_description || ''}
                    onChange={e => setConfig(c => ({ ...c, scope_description: e.target.value }))}
                    placeholder="예: 주문·배송·반품·상품 문의" />
                  {scopeError && <p role="alert" className={errorCls}>{scopeError}</p>}
                </div>
                <div className="space-y-2">
                  <Label>거절 문구 (선택)</Label>
                  <Input aria-label="거절 문구" value={config.scope_refusal_message || ''}
                    onChange={e => setConfig(c => ({ ...c, scope_refusal_message: e.target.value }))}
                    placeholder="비우면 응대 범위를 인용한 표준 문구로 거절" />
                  <InfoTip label="자동 문구 안내">비우면 응대 범위를 인용한 표준 문구로 자동으로 만들어 줍니다.</InfoTip>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── AI 모델 ───────────────────────────────────────── */}
      {section === 'ai' && (
        <fieldset disabled={!isAdmin} className="m-0 min-w-0 space-y-6 border-0 p-0" data-testid="provider-fieldset">
          {!isAdmin && <p className="text-sm text-muted-foreground">AI 제공자 키·주소·모델은 관리자만 바꿀 수 있습니다.</p>}
          {/* 미설정 → OpenAI 한방 카드 */}
          {isUnset && (
            <div ref={oneShotCardRef} className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
              <div>
                <h3 className="flex items-center gap-1 text-sm font-semibold">빠른 시작 — OpenAI 키로 한 번에 설정
                  <InfoTip label="빠른 시작 안내">{config.platform_default_providers_enabled ? '개발 환경은 키 없이 아래 고급에서 기본 제공자로도 됩니다.' : '키를 넣기 전에는 체험 한도 안에서 플랫폼 키로 답합니다.'}</InfoTip>
                  <InfoTip label="AI 모델 키란?">AI 모델 키는 OpenAI·Claude 같은 AI 서비스가 내 계정에 발급해 주는 비밀 번호입니다. 해당 서비스 사이트의 계정 메뉴에서 「API 키」를 만들어 붙여 넣으세요. 모르면 담당 개발자와 함께 설정하세요.</InfoTip>
                </h3>
              </div>
              <Input ref={oneShotKeyRef} type="password" aria-label="OpenAI API 키" value={oneShotKey}
                aria-invalid={oneShotError ? true : undefined} aria-describedby={oneShotError ? 'oneshot-error' : undefined}
                onChange={e => setOneShotKey(e.target.value)} placeholder="sk-..." />
              {oneShotError && <p id="oneshot-error" role="alert" className={errorCls}>{oneShotError}</p>}
              <Button type="button" disabled={!oneShotKey.trim()} aria-disabled={oneShotBusy || undefined} onClick={handleQuickSetup}>
                {oneShotBusy ? '설정 중…' : '시작하기'}
              </Button>
            </div>
          )}
          {/* 3종 동일 → 컴팩트 요약 카드 */}
          {allSameProvider && (
            <div ref={summaryRef} tabIndex={-1} data-testid="provider-summary" className="rounded-lg border border-border bg-card p-4 text-sm">
              <span className="font-medium">AI 제공자: {providerLabel(llmType)}</span>
              <span className="ml-2 text-muted-foreground">· 답변 {config.llm_provider_type ? config.model_id : '기본 모델'} · 지식 등록 {config.embed_model || '(미설정)'} · 이미지 글자 읽기 {config.ocr_model || '(미설정)'}</span>
            </div>
          )}
          {/* 고급 설정 토글(섞임이면 항상 펼침이라 토글 숨김) */}
          {!isMixedProvider && (
            <Button type="button" variant="ghost" size="sm" className="px-0 text-muted-foreground hover:bg-transparent"
              onClick={() => setShowProviderAdvanced(v => !v)}>{providerAdvancedOpen ? '▾' : '▸'} 고급 설정 (공급자 상세)</Button>
          )}

          <div className={providerAdvancedOpen ? 'space-y-6' : 'hidden'}>
          <div className="space-y-4">
            <div>
              <h3 className="flex items-center gap-1 text-sm font-semibold">대화 모델 공급자 (비용 부담)
                <InfoTip label="대화 모델 안내">{config.platform_default_providers_enabled ? '미설정 시 플랫폼 기본(OpenRouter)을 씁니다.' : '넣기 전에는 체험 한도(대화 횟수) 안에서 플랫폼 키로 답합니다.'}</InfoTip>
              </h3>
            </div>
            <div className="space-y-2">
              <Label>대화 모델 공급자 유형</Label>
              <Select aria-label="대화 모델 공급자 유형" value={config.llm_provider_type || ''}
                onChange={e => { const v = e.target.value; setConfig(c => ({ ...c, llm_provider_type: v, llm_base_url: v === 'custom' ? c.llm_base_url : '' })) }}>
                {config.platform_default_providers_enabled && <option value="">기본</option>}
                <option value="openai">OpenAI</option>
                <option value="anthropic">Claude (Anthropic)</option>
                <option value="custom">직접 연결(OpenAI 호환)</option>
              </Select>
            </div>
            {config.llm_provider_type === 'custom' && (
              <div className="space-y-2">
                <Label>대화 모델 접속 주소</Label>
                <Input aria-label="대화 모델 접속 주소" value={config.llm_base_url || ''}
                  onChange={e => setConfig(c => ({ ...c, llm_base_url: e.target.value }))} placeholder="예: https://openrouter.ai/api/v1" />
                <InfoTip label="직접 연결 안내">사용량을 세려고 요청에 사용량 옵션을 함께 보냅니다. 이 옵션을 받지 않는 오래된 OpenAI 호환 서버는 오류가 날 수 있습니다.</InfoTip>
              </div>
            )}
            <div className="space-y-2">
              <Label>대화 모델 API 키</Label>
              <Input type="password" aria-label="대화 모델 API 키" value={config.llm_api_key || ''}
                onChange={e => setConfig(c => ({ ...c, llm_api_key: e.target.value }))} placeholder="설정됨이면 ******** (변경할 때만 입력)" />
              <InfoTip label="키 안내">AI 서비스에서 발급받은 비밀 키입니다. 모르면 담당 개발자에게 「OpenAI(또는 Claude) API 키」를 요청하세요.</InfoTip>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" type="button" onClick={loadLlmModels}>대화 모델 불러오기</Button>
              </div>
              {llmModelError && <p role="alert" className={errorCls}>{llmModelError}</p>}
            </div>
            <div className="space-y-2">
              <Label>AI 모델</Label>
              <Select aria-label="AI 모델" value={config.model_id} onChange={e => setConfig(c => ({ ...c, model_id: e.target.value }))}>
                {modelOptions(llmModels, config.model_id).map(m => <option key={m} value={m}>{!config.llm_provider_type && m === config.model_id ? '기본 모델' : m}</option>)}
              </Select>
              {/* 기본 공급자일 때 모델 이름은 플랫폼 몫 — 원문(openrouter/…)을 보이지 않는다(#578). 직접 쓰려면 공급자를 고른다. */}
              {config.llm_provider_type && (
                <Input aria-label="AI 모델 직접 입력" className="text-xs" value={config.model_id}
                  onChange={e => setConfig(c => ({ ...c, model_id: e.target.value }))} placeholder="직접 입력(목록에 없는 모델)" />
              )}
            </div>
            <Button type="button" variant="ghost" size="sm" className="px-0 text-muted-foreground hover:bg-transparent"
              onClick={() => setShowAdvanced(v => !v)}>{showAdvanced ? '▾' : '▸'} 자료 정리 모델</Button>
            {showAdvanced && (
              <div className="space-y-2 border-l-2 border-border pl-3">
                <Label>자료 정리 모델</Label>
                <Select aria-label="자료 정리 모델" value={config.extraction_model || ''}
                  onChange={e => setConfig(c => ({ ...c, extraction_model: e.target.value }))}>
                  <option value="">(대화 모델과 동일)</option>
                  {modelOptions(llmModels, config.extraction_model).map(m => <option key={m} value={m}>{m}</option>)}
                </Select>
                <Input aria-label="자료 정리 모델 직접 입력" className="text-xs" value={config.extraction_model || ''}
                  onChange={e => setConfig(c => ({ ...c, extraction_model: e.target.value }))} placeholder="비우면 대화 모델과 동일" />
                <InfoTip label="자료 정리 모델 안내">문서를 올릴 때 내용을 정리하는 모델입니다. 보통 비워두면 됩니다.</InfoTip>
              </div>
            )}
          </div>

          <div className="space-y-4 border-t border-border pt-6">
            <div>
              <h3 className="flex items-center gap-1 text-sm font-semibold">문서 색인 모델 공급자
                <InfoTip label="문서 색인 모델 안내">{config.platform_default_providers_enabled ? '미설정 시 플랫폼 기본(ollama)을 씁니다.' : 'AI 모델 키 없이 체험 중일 때만 플랫폼 키로 돌고, AI 모델 키를 넣으면 이것도 설정해야 합니다.'}</InfoTip>
              </h3>
            </div>
            <div className="space-y-2">
              <Label>문서 색인 모델 공급자 유형</Label>
              <Select aria-label="문서 색인 모델 공급자 유형" value={config.embed_provider_type || ''}
                onChange={e => { const v = e.target.value; setConfig(c => ({ ...c, embed_provider_type: v, embed_base_url: v === 'custom' ? c.embed_base_url : '' })) }}>
                {config.platform_default_providers_enabled && <option value="">기본</option>}
                <option value="openai">OpenAI</option>
                <option value="custom">직접 연결(OpenAI 호환)</option>
              </Select>
            </div>
            {config.embed_provider_type === 'custom' && (
              <div className="space-y-2">
                <Label>문서 색인 모델 접속 주소</Label>
                <Input aria-label="문서 색인 모델 접속 주소" value={config.embed_base_url || ''}
                  onChange={e => setConfig(c => ({ ...c, embed_base_url: e.target.value }))} />
              </div>
            )}
            <div className="space-y-2">
              <Label>문서 색인 모델 API 키</Label>
              <Input type="password" aria-label="문서 색인 모델 API 키" value={config.embed_api_key || ''}
                onChange={e => setConfig(c => ({ ...c, embed_api_key: e.target.value }))} placeholder="설정됨이면 ******** (변경할 때만 입력)" />
            </div>
            <div>
              <Button size="sm" variant="outline" type="button" onClick={loadEmbedModels}>문서 색인 모델 불러오기</Button>
              {embedModelError && <p role="alert" className={errorCls}>{embedModelError}</p>}
            </div>
            <div className="space-y-2">
              <Label>문서 색인 모델</Label>
              <Select aria-label="문서 색인 모델" value={config.embed_model || ''}
                onChange={e => setConfig(c => ({ ...c, embed_model: e.target.value }))}>
                <option value="">(선택)</option>
                {modelOptions(embedModels, config.embed_model).map(m => <option key={m} value={m}>{m}</option>)}
              </Select>
              <Input aria-label="문서 색인 모델 직접 입력" className="text-xs" value={config.embed_model || ''}
                onChange={e => setConfig(c => ({ ...c, embed_model: e.target.value }))} placeholder="직접 입력(목록에 없는 모델)" />
            </div>
            <div className="space-y-2">
              <Label>문서 색인 값 길이</Label>
              <Input type="number" aria-label="문서 색인 값 길이" className="w-40" value={config.embed_dim ?? 1024}
                onChange={e => setConfig(c => ({ ...c, embed_dim: Number(e.target.value) }))} />
              <InfoTip label="값 길이 안내">문서를 검색용 값으로 바꿀 때 모델이 만드는 값의 길이입니다. 모델 기본값을 쓰면 됩니다(예: 1024).</InfoTip>
            </div>
          </div>

          <div className="space-y-4 border-t border-border pt-6">
            <div>
              <h3 className="flex items-center gap-1 text-sm font-semibold">이미지 글자 읽기 공급자
                <InfoTip label="이미지 글자 읽기 안내">미설정 시 이미지·스캔 문서 업로드는 막힙니다(이미지를 쓰면 설정 필요).</InfoTip>
              </h3>
            </div>
            <div className="space-y-2">
              <Label>이미지 글자 읽기 공급자 유형</Label>
              <Select aria-label="이미지 글자 읽기 공급자 유형" value={config.ocr_provider_type || ''}
                onChange={e => { const v = e.target.value; setConfig(c => ({ ...c, ocr_provider_type: v, ocr_base_url: v === 'custom' ? c.ocr_base_url : '' })) }}>
                <option value="">(미설정)</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Claude (Anthropic)</option>
                <option value="custom">직접 연결(OpenAI 호환)</option>
              </Select>
            </div>
            {config.ocr_provider_type === 'custom' && (
              <div className="space-y-2">
                <Label>이미지 글자 읽기 접속 주소</Label>
                <Input aria-label="이미지 글자 읽기 접속 주소" value={config.ocr_base_url || ''}
                  onChange={e => setConfig(c => ({ ...c, ocr_base_url: e.target.value }))} />
              </div>
            )}
            <div className="space-y-2">
              <Label>이미지 글자 읽기 API 키</Label>
              <Input type="password" aria-label="이미지 글자 읽기 API 키" value={config.ocr_api_key || ''}
                onChange={e => setConfig(c => ({ ...c, ocr_api_key: e.target.value }))} placeholder="설정됨이면 ******** (변경할 때만 입력)" />
            </div>
            <div>
              <Button size="sm" variant="outline" type="button" onClick={loadOcrModels}>이미지 글자 읽기 모델 불러오기</Button>
              {ocrModelError && <p role="alert" className={errorCls}>{ocrModelError}</p>}
            </div>
            <div className="space-y-2">
              <Label>이미지 글자 읽기 모델</Label>
              <Select aria-label="이미지 글자 읽기 모델" value={config.ocr_model || ''}
                onChange={e => setConfig(c => ({ ...c, ocr_model: e.target.value }))}>
                <option value="">(선택)</option>
                {modelOptions(ocrModels, config.ocr_model).map(m => <option key={m} value={m}>{m}</option>)}
              </Select>
              <Input aria-label="이미지 글자 읽기 모델 직접 입력" className="text-xs" value={config.ocr_model || ''}
                onChange={e => setConfig(c => ({ ...c, ocr_model: e.target.value }))} placeholder="직접 입력(이미지를 읽을 수 있는 모델)" />
            </div>
          </div>
          </div>
        </fieldset>
      )}

      {/* ── 상담 전환(HITL) ───────────────────────────────── */}
      {section === 'handoff' && (
        <div className="space-y-6">
          <div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 rounded border-input" checked={!!config.hitl_enabled}
                onChange={e => setConfig(c => ({ ...c, hitl_enabled: e.target.checked }))} />
              사람 상담 사용
            </label>
            <InfoTip label="사용 안내">끄면 AI 전용으로 운영되며 사람 상담 넘김이 일어나지 않습니다.</InfoTip>
          </div>
          <fieldset disabled={!isAdmin} className="m-0 min-w-0 space-y-6 border-0 p-0" data-testid="webhook-fieldset">
          <div className="space-y-2">
            <Label>알림 주소 종류</Label>
            <Select aria-label="알림 주소 유형 선택" value={config.webhook_type}
              onChange={e => setConfig(c => ({ ...c, webhook_type: e.target.value }))}>
              {WEBHOOK_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
            <InfoTip label="알림 안내">상담 요청이 생기면 Slack·Discord 등으로 알림을 보낼 곳입니다(선택).</InfoTip>
          </div>
          {config.webhook_type && (
            <div className="space-y-2">
              <Label htmlFor="webhook-url">알림 주소</Label>
              <Input id="webhook-url" value={config.webhook_url} onChange={e => setConfig(c => ({ ...c, webhook_url: e.target.value }))}
                placeholder="https://hooks.slack.com/..." />
            </div>
          )}
          {!isAdmin && <p className={hint}>알림 주소는 관리자만 바꿀 수 있습니다.</p>}
          </fieldset>

          {/* ── 상담 가능 시간(영업시간) ─ HITL 켜진 경우에만 ── */}
          {config.hitl_enabled && (
            <div className="space-y-4 border-t border-border pt-6">
              <div>
                <h3 className="flex items-center gap-1 text-sm font-semibold">상담 가능 시간 (영업시간)
                  <InfoTip label="상담 가능 시간 안내">이 시간 밖에는 AI만 답하고 상담원 자동 연결은 없습니다. 비워 두면 24시간 연결됩니다.</InfoTip>
                </h3>
              </div>
              <div className="space-y-2">
                <Label>시간대</Label>
                <Select aria-label="시간대" className="w-64" value={config.hitl_timezone || ''}
                  onChange={e => setConfig(c => ({ ...c, hitl_timezone: e.target.value }))}>
                  <option value="">선택 안 함</option>
                  {config.hitl_timezone && !TIMEZONES.some(([v]) => v === config.hitl_timezone) && <option value={config.hitl_timezone}>{config.hitl_timezone}</option>}
                  {TIMEZONES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>요일별 시간</Label>
                {WEEKDAYS.map(([key, label]) => {
                  const day = schedule[key] || {}
                  return (
                    <div key={key} className="flex items-center gap-2 text-sm">
                      <label className="flex w-14 cursor-pointer items-center gap-1.5">
                        <input type="checkbox" aria-label={`${label} 영업`} className="h-4 w-4 rounded border-input"
                          checked={!!day.enabled} onChange={e => setDay(key, { enabled: e.target.checked })} />
                        {label}
                      </label>
                      <Input aria-label={`${label} 시작`} type="time" className="w-32" value={day.start || ''}
                        disabled={!day.enabled} onChange={e => setDay(key, { start: e.target.value })} />
                      <span className="text-muted-foreground">~</span>
                      <Input aria-label={`${label} 종료`} type="time" className="w-32" value={day.end || ''}
                        disabled={!day.enabled} onChange={e => setDay(key, { end: e.target.value })} />
                    </div>
                  )
                })}
              </div>
              <div className="space-y-2">
                <Label>휴일 (쉬는 날)</Label>
                <div className="flex items-center gap-2">
                  <Input ref={holidayRef} aria-label="휴일 추가" type="date" className="w-44" value={holidayInput}
                    onChange={e => setHolidayInput(e.target.value)} />
                  <Button size="sm" variant="outline" type="button"
                    onClick={() => { addHoliday(holidayInput); setHolidayInput('') }}>추가</Button>
                </div>
                {holidays.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {holidays.map(d => (
                      <li key={d}>
                        <Badge variant="secondary" className="gap-1">{d}
                          <button type="button" aria-label={`휴일 ${d} 삭제`} className="ml-1 leading-none"
                            onClick={() => { removeHoliday(d); focusNext({ target: () => holidayRef.current }) }}>×</button>
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
                <InfoTip label="쉬는 날 안내">공휴일·정기휴무처럼 요일과 상관없이 쉬는 날입니다. 그날은 상담원 연결이 꺼집니다.</InfoTip>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── 공개 주소·보안 ─────────────────────────────────── */}
      {section === 'secrets' && <SecretsSection isAdmin={isAdmin} />}
      {section === 'billing' && <PricingSection />}
      {section === 'audit' && isAdmin && <AuditSection />}

      {/* ── 배포 절차(ADR-0027) ───────────────────────────── */}
      {section === 'deploy' && (
        <div className="space-y-2">
          <label className={`flex items-center gap-2 text-sm ${isAdmin ? 'cursor-pointer' : 'opacity-60'}`}>
            <input type="checkbox" className="h-4 w-4 rounded border-input" disabled={!isAdmin} checked={!!config.deploy_requires_approval}
              aria-invalid={approvalError ? true : undefined} aria-describedby={approvalError ? 'approval-error' : config.deploy_approver_shortage ? 'approver-shortage' : undefined}
              onChange={e => { setApprovalError(''); setConfig(c => ({ ...c, deploy_requires_approval: e.target.checked })) }} />
            배포에 관리자 승인 필요
          </label>
          <InfoTip label="배포 승인 안내">켜면 「배포」가 「배포 요청」으로 바뀌고, 요청한 사람이 아닌 다른 관리자가 승인해야 손님 대화에 적용됩니다. 되돌리기는 승인 없이 바로 됩니다.</InfoTip>
          {config.deploy_approver_shortage && <p id="approver-shortage" role="alert" className={errorCls}>{APPROVER_SHORTAGE} 「승인 필요」를 끄고 저장한 뒤 다시 배포하세요.</p>}
          {approvalError && <p id="approval-error" ref={approvalErrorRef} tabIndex={-1} role="alert" className={`${errorCls} outline-none`}>{approvalError}</p>}
          {!isAdmin && <p className={hint}>이 설정은 관리자만 바꿀 수 있습니다.</p>}
        </div>
      )}

      {section === 'security' && (
        <div className="space-y-6">
          <div className="space-y-2">
            {/* 배포 전 흐름은 플랫폼 기본 흐름으로 답하지 않는다(#463) — 위젯이 닫히는 조건은 툴팁으로 알린다 */}
            <div className="flex items-center gap-1">
              <Label>조직 공개 주소</Label>
              <InfoTip label="배포 전 위젯 안내">배포한 버전이 없는 흐름은 손님 위젯에서 「아직 준비 중입니다」로 닫히고 입력도 막혀요. 공개 주소가 띄우는 기본 흐름도 배포해야 손님이 대화할 수 있습니다.</InfoTip>
            </div>
            {isAdmin ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">/chatbot/</span>
                  <Input aria-label="조직 공개 주소" className="w-64 min-w-0" value={slug} onChange={e => setSlug(e.target.value)}
                    aria-invalid={slugError ? true : undefined} aria-describedby={slugError ? 'slug-error' : undefined}
                    placeholder="우리가게 · abc-shop" />
                  <span className="shrink-0 text-sm text-muted-foreground">/</span>
                  <Button size="sm" variant="outline" className="shrink-0" onClick={handleSaveSlug}>{slugSaved ? '✓ 저장됨' : '공개 주소 저장'}</Button>
                </div>
                {slugError && <p id="slug-error" role="alert" className={errorCls}>{slugError}</p>}
                <p className={hint}>공개 주소를 바꾸면 이미 붙여 둔 코드가 끊깁니다.</p>
              </>
            ) : (
              <p className={hint}>공개 주소 변경은 관리자만 할 수 있습니다.</p>
            )}
            <EmbedGuideCard origin={window.location.origin} slug={slug} isAdmin={isAdmin} flows={flows}
              embedOrigins={config.embed_origins ?? []}
              onSaveOrigins={async (origins) => {
                // 허용 사이트만 따로 저장한다(#248) — 검증 거절은 칸 안에 그대로 보인다.
                const saved = ((await updateTenantConfig({ embed_origins: origins })) as TenantConfigOut).embed_origins ?? [] // failure-ok: EmbedOriginsField 의 save 가 catch 해 칸 안에 보인다
                savedConfig.current = { ...savedConfig.current, embed_origins: saved }
                setConfig(c => ({ ...c, embed_origins: saved }))
                return saved
              }} />
          </div>
          <div className="space-y-1.5">
            <label className={`flex items-center gap-2 text-sm ${isAdmin ? 'cursor-pointer' : 'opacity-60'}`}>
              <input type="checkbox" className="h-4 w-4 rounded border-input" aria-label="공개 흐름 보기" disabled={!isAdmin}
                checked={!!config.public_flow_view}
                onChange={e => setConfig(c => ({ ...c, public_flow_view: e.target.checked }))} />
              공개 흐름 보기
            </label>
            <InfoTip label="열람 안내">켜면 로그인 없이 누구나 공개 흐름(위젯이 쓰는 흐름)의 배포 버전을 읽기 전용으로 볼 수 있어요. 비밀·내부 주소·요청 헤더·본문·금지어는 보이지 않습니다.</InfoTip>
            {!isAdmin && <p className={hint}>이 설정은 관리자만 바꿀 수 있습니다.</p>}
            {config.public_flow_view && slug && (
              <code className="block whitespace-pre-wrap break-all rounded bg-muted px-2 py-1 text-xs">{`${window.location.origin}/flows/${slug}`}</code>
            )}
          </div>
          <div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 rounded border-input" aria-label="손님 신원 확인 요구"
                checked={!!config.require_identity_verification}
                onChange={e => setConfig(c => ({ ...c, require_identity_verification: e.target.checked }))} />
              손님 신원 확인 요구
            </label>
            <InfoTip label="신원 확인 안내">켜면 식별된 손님은 내 서버가 만든 확인 값이 있어야 연결됩니다(위조 방지). 익명 손님은 영향 없음. 모르면 꺼두세요.</InfoTip>
          </div>
          {isAdmin && (
          <div className="space-y-3 border-t border-border pt-6">
            <div>
              <h3 className="text-sm font-semibold">서버 연동 키 재발급</h3>
              <p className="text-xs text-muted-foreground">재발급하면 기존 키는 바로 쓸 수 없게 됩니다. 서버 설정을 바로 바꿔 주세요.</p>
            </div>
            {newKey ? (
              <Card className="border-primary bg-primary/15">
                <CardContent className="space-y-2 pt-5">
                  <p className="text-xs font-semibold text-foreground">새 서버 연동 키 (지금만 표시됩니다. 반드시 복사하세요.)</p>
                  <code ref={newKeyRef} className="block break-all text-sm">{newKey}</code>
                  <div className="flex gap-2">
                    <Button ref={copyKeyRef} size="sm" onClick={() => copyNewKey(newKey)}>{keyCopied ? '복사됨' : '복사'}</Button>
                    <Button size="sm" variant="outline" onClick={() => { setNewKey(null); focusNext({ target: () => resetKeyRef.current }) }}>확인 완료</Button>
                  </div>
                  <CopiedStatus copied={keyCopied} />
                  {keyCopyFailed && <CopyFailed />}
                </CardContent>
              </Card>
            ) : (
              <div className="flex items-center gap-3">
                <Button ref={resetKeyRef} variant={resetConfirm ? 'destructive' : 'outline'} onClick={handleResetKey}>
                  {resetConfirm ? '정말 재발급하시겠습니까? (클릭 시 즉시 실행)' : '서버 연동 키 재발급'}
                </Button>
                {resetConfirm && <Button size="sm" variant="ghost" onClick={() => { setResetConfirm(false); focusNext({ target: () => resetKeyRef.current }) }}>취소</Button>}
              </div>
            )}
            {resetError && <p role="alert" className={errorCls}>{resetError}</p>}
          </div>
          )}
        </div>
      )}

      </div>

      {/* 승인 칸을 떠난 뒤에 온 거절도 알린다(#633) */}
      {approvalError && section !== 'deploy' && <p role="alert" className={errorCls}>{approvalError}</p>}

      {/* 항상 보이는 atomic 저장 (공개 주소 저장·키 재발급은 별도) */}
      {section !== 'billing' && section !== 'secrets' && (
        <div className="mt-8 space-y-2 border-t border-border pt-6">
          {saveError && <p role="alert" className={errorCls}>{saveError}</p>}
          {/* 버튼 글 바뀜은 낭독되지 않아 따로 알린다 — 영역은 늘 있어야 바뀐 글이 읽힌다(#397). */}
          <p role="status" className="sr-only">{saved ? '설정을 저장했습니다.' : slugSaved ? '공개 주소를 저장했습니다.' : ''}</p>
          <Button ref={saveButtonRef} onClick={handleSave}>{saved ? '✓ 저장됨' : '저장'}</Button>
        </div>
      )}
    </div>
    </SettingsFormsContext.Provider>
  )
}
