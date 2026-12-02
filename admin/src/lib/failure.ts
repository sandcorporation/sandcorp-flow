// API 실패를 한 길로 다룬다(#412·#413). 화면은 조회는 `useLoad`, 버튼 동작은 `runAction` 을 거친다 —
// `src/failureSource.test.ts` 가 이 헬퍼나 try·catch 없이 API 를 받는 곳을 막는다.
import { HttpError } from '../mutator'

export type Settled<T> = { ok: true; value: T; status: number } | { ok: false; status: number; error: unknown }

/** 실패를 던지지 않고 값으로 돌려준다. status 는 HTTP 상태, 응답이 없는 실패(네트워크 거절)는 0 이다(#398). */
export async function settle<T>(call: () => Promise<T>): Promise<Settled<T>> {
  try {
    const value = await call()
    const status = (value as { status?: unknown } | null)?.status
    return { ok: true, value, status: typeof status === 'number' ? status : 200 }
  } catch (error) {
    return { ok: false, status: error instanceof HttpError ? error.status : 0, error }
  }
}

export const LOAD_FAILED = '불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.'
export const ACTION_FAILED = '요청을 처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.'

/** 사용자에게 보일 문구. api.ts 가 사용자 문구로 바꿔 던진 Error 는 그 문구를, 그 밖(HTTP·네트워크)은 fallback 을 쓴다. */
/**
 * 서버가 준 detail 을 화면에 쓸지 가른다(#541). 한글이 든 문장만 그대로 쓰고, 영어·코드 식별자(`Invalid slug format` 같은)는 일반 문구로 바꾼다.
 * 서버 문구가 한국어로 고쳐지면(#532) 저절로 그대로 보인다.
 */
export function koreanDetail(detail: unknown, fallback: string): string {
  return typeof detail === 'string' && /[가-힣]/.test(detail) ? detail : fallback
}

export function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpError) {
    if (error.status === 401) return '로그인이 만료되었습니다. 다시 로그인하세요.'
    if (error.status === 403) return '권한이 없습니다.'
    return fallback
  }
  if (error instanceof TypeError || !(error instanceof Error) || !error.message) return fallback
  return error.message
}

/**
 * 버튼 동작을 감싼다: 시작할 때 오류를 비우고 busy 를 켜고, 끝나면 busy 를 풀고, 실패면 문구를 setError 로 넘긴다.
 * 결과(`Settled`)를 돌려주니 성공일 때만 뒤 갱신을 이어 간다.
 */
export async function runAction<T>(
  call: () => Promise<T>,
  setError: (message: string) => void,
  { fallback = ACTION_FAILED, setBusy }: { fallback?: string; setBusy?: (busy: boolean) => void } = {},
): Promise<Settled<T>> {
  setError('')
  setBusy?.(true)
  const result = await settle(call)
  setBusy?.(false)
  if (!result.ok) setError(failureMessage(result.error, fallback))
  return result
}
