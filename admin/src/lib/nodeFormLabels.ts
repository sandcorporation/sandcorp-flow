// 노드 설정 폼에서 사람이 읽는 말. 필드의 존재·선택지·필수·범위는 백엔드 스키마(nodeForm.ts)가 정하고, 여기는 라벨·보기 값만 둔다.
// 키: `종류.필드` (객체 배열의 한 줄 안은 `종류.필드.하위필드`). 라벨이 없는 필드는 스키마의 필드 이름을 그대로 쓴다.
export type FieldText = { label: string; keyLabel?: string; valueLabel?: string; keyPlaceholder?: string; valuePlaceholder?: string; help?: string; options?: Record<string, string>; add?: string; placeholder?: string }

export const FIELD_TEXT: Record<string, FieldText> = {
  'ai_answer.instructions': { label: '답변 지침' },
  'ai_answer.await_reply': { label: '답한 뒤 손님의 답을 기다립니다(되묻기)' },

  'condition.branches': { label: '갈래 (위에서부터 · 그 밖은 else)', add: '갈래 추가' },
  'condition.branches.name': { label: '갈래 이름 (else·next 제외)' },
  'condition.branches.when': { label: '조건식', placeholder: "label == 'refund' or confidence < 0.5" },

  'ai_classify.instructions': { label: '분류·추출 지침' },
  'ai_classify.labels': { label: '분류 라벨 (한 줄에 하나)' },
  'ai_classify.fields': { label: '추출 필드', add: '추출 필드 추가' },
  'ai_classify.fields.name': { label: '필드 이름 (영문·숫자·밑줄)' },
  'ai_classify.fields.description': { label: '설명' },
  'ai_classify.fields.type': { label: '형식', options: { string: '글', number: '숫자', boolean: '참/거짓' } },

  'knowledge_search.top_k': { label: '가져올 근거 수 (1~20)' },

  'handoff.reason': { label: '넘기는 사유 (상담원용)' },

  'guardrail.rules': {
    label: '검사 종류 (하나 이상)',
    options: { banned_words: '금지어', pii: '개인정보(전화·주민번호·카드·이메일)', price_promise: '가격 약속' },
  },
  'guardrail.action': {
    label: '처리',
    options: { block: '막기(막을 때 문구로 바꿈)', rewrite: '다시 쓰기(AI가 고쳐 씀)', mask: '가리기(금지어·개인정보만)' },
  },
  'guardrail.target': { label: '대상', options: { output: '나가는 말(직전 AI 답변)', input: '들어오는 말(손님 입력)' } },
  'guardrail.banned_words': { label: '금지어 목록 (한 줄에 하나)' },
  'guardrail.block_message': { label: '막을 때 문구', placeholder: '기본 문구' },

  'http_tool.method': { label: '메서드' },
  'http_tool.url': { label: '주소(https)', placeholder: 'https://api.example.com/orders' },
  'http_tool.headers': { label: '헤더', add: '헤더 추가' },
  'http_tool.body_template': { label: '본문 틀', help: '참조: {{state.user_message}} · {{state.label}} · {{state.confidence}} · {{state.fields.이름}} · {{secret.이름}}' },
  'http_tool.save': { label: '응답→상태', add: '저장할 값 추가', keyLabel: '상태 이름', valueLabel: '응답 경로', keyPlaceholder: 'order_status', valuePlaceholder: '$.data.status' },
}

/** 종류별로 폼 위에 붙는 갈래 값. */
export const KIND_NOTE: Record<string, string> = {
  http_tool: 'next: 2xx · error: 차단·시간 초과·크기 초과·HTTP 오류',
}

/** 조건식에서 읽을 수 있는 상태 키(백엔드 expr.SCOPE_NAMES). */
export const WHEN_KEYS: { name: string; help: string }[] = [
  { name: 'label', help: '분류 단계가 고른 라벨' },
  { name: 'confidence', help: '확신도 0~1' },
  { name: 'fields.이름', help: '추출한 값(못 뽑으면 null)' },
  { name: 'user_message', help: '손님의 마지막 말' },
]

export const SENSITIVE_HEADER_RE = /authorization|cookie|token|secret|api[-_]?key|password/i
export const SECRET_REF_RE = /\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/
/** 백엔드 HttpToolConfig 와 같은 판정: 인증 계열 헤더 값은 참조(앞에 스킴 한 단어 허용)만. */
export function headerNeedsSecretRef(name: string, value: string): boolean {
  if (!SENSITIVE_HEADER_RE.test(name)) return false
  const rest = value.replace(new RegExp(SECRET_REF_RE.source, 'g'), '').trim()
  return !SECRET_REF_RE.test(value) || (rest !== '' && !/^[A-Za-z]+$/.test(rest))
}

/** 시험 대화·실제 손님 모두 이 API를 실제로 부른다. */
export const HTTP_LIVE_NOTICE = '시험 대화도 이 API를 실제로 호출합니다(POST면 실제로 접수됨).'
