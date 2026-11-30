import { HttpError } from '../mutator'

// 서버가 받는 형식은 backend/apps/rag/ingesters.py 의 MIME_TO_INGESTER 다 — 거기를 바꾸면 여기도 바꾼다.
export const DOCUMENT_ACCEPT = '.pdf,.txt,.png,.jpg,.jpeg,.webp,.xlsx,.xls'
export const DOCUMENT_KINDS = 'PDF/TXT/이미지/Excel'

/** 업로드 실패를 화면 문구로. 서버 detail 은 영문 형식 오류를 옮기고, 한국어면 앞의 `code: ` 만 떼어 쓴다. */
export function uploadErrorMessage(error: unknown, fileName: string): string {
  const fallback = '문서를 업로드하지 못했습니다.'
  let reason = ''
  if (error instanceof HttpError) {
    const detail = (error.body as { detail?: unknown } | undefined)?.detail
    if (error.status === 413) reason = '파일이 너무 큽니다.'
    else if (typeof detail === 'string' && detail.startsWith('Unsupported file type')) {
      reason = `지원하지 않는 형식입니다. ${DOCUMENT_KINDS} 파일을 올려 주세요.`
    } else if (typeof detail === 'string' && /[가-힣]/.test(detail)) reason = detail.replace(/^[a-z_]+:\s*/, '')
  }
  return `「${fileName}」 ${reason || fallback}`
}
