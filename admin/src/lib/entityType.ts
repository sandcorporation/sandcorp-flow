/** 지식 낱말의 종류 이름(#605). 추출 모델이 영어로 돌려주는 흔한 종류를 한국어로 읽는다. 표에 없는 종류는 받은 그대로 둔다. */
const NAMES: Record<string, string> = {
  fact: '사실', feature: '특징', document: '문서', person: '사람', organization: '기관', org: '기관', company: '회사',
  product: '상품', service: '서비스', concept: '개념', event: '사건', location: '장소', place: '장소', policy: '정책',
  process: '절차', rule: '규칙', term: '용어', topic: '주제', date: '날짜', number: '숫자',
}

export const entityTypeLabel = (type: string | null | undefined): string => {
  const t = (type ?? '').trim()
  return NAMES[t.toLowerCase()] ?? t
}
