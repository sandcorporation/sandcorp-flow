/** 사용량 표의 호출 유형 이름(#500). 서버가 주는 값(call_type)은 그대로 두고 화면에서만 풀어 쓴다. */
const CALL_TYPE_LABEL: Record<string, string> = {
  chat: '대화',
  embedding: '문서 색인',
  extraction: '정보 추출',
  ocr: '이미지 글자 읽기',
}

export const callTypeLabel = (callType: string): string => CALL_TYPE_LABEL[callType] ?? callType
