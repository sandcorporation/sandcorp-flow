// orval custom instance (ADR-0014). 생성된 모든 클라이언트 함수가 이걸 거친다.
// orval `client: fetch` 계약: customInstance<T>(url, init) → Promise<{data,status,headers}>.
// ADR-0013의 authFetch 로직을 흡수하되, URL 프리픽스로 kind를 판정한다.

import { AuthKind, getAccess, refresh, refreshEnded } from './auth'
import { reloadRole } from './roleStore'

const BASE: string = import.meta.env.VITE_API_BASE || ''

export class HttpError extends Error {
  constructor(public status: number, public url: string, public body?: unknown) {
    super(`HTTP ${status} ${url}`)
    this.name = 'HttpError'
  }
}

/** 공개 체험 API(/api/try, #37): 로그인 없이 `sf_try` 쿠키만 쓴다 — Bearer·refresh 를 타지 않는다. */
const isTry = (url: string) => url.startsWith('/api/try/')
/** 익명 공개 API(/api/try·/api/public, #39): 로그인한 사람이 열어도 Bearer 를 싣지 않는다. */
const isAnonymous = (url: string) => isTry(url) || url.startsWith('/api/public/')
/** 체험 세션 쿠키가 없거나 만료됐다(401 try_no_session). 체험 화면이 템플릿 고르기로 돌려보낸다. */
export const TRY_SESSION_LOST = 'flow:try-session-lost'
export const notifyTrySessionLost = () => window.dispatchEvent(new Event(TRY_SESSION_LOST))

/** 로그인해 있던 세션이 서버에서 끝났다(access 401 → refresh 401: 만료·폐기·조직 정지). App 이 로그인 화면으로 보낸다(#477). */
export const SESSION_ENDED = 'flow:session-ended'
export const notifySessionEnded = (kind: AuthKind) => window.dispatchEvent(new CustomEvent(SESSION_ENDED, { detail: { kind } }))
/** 로그아웃·refresh 같은 인증 호출의 401 은 「세션이 끝났다」는 신호가 아니다. */
const isAuthCall = (url: string) => url.includes('/auth/')

function kindForUrl(url: string): AuthKind {
  // 라우터 마운트와 일치: /api/operator/* → operator, 그 외(/api/tenant/*) → agent
  return url.startsWith('/api/operator') ? 'operator' : 'agent'
}

async function parseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined
  const text = await res.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text // 에러 응답 등 비-JSON body는 원문 그대로
  }
}

export async function customInstance<T>(url: string, init: RequestInit = {}): Promise<T> {
  const kind = kindForUrl(url)
  const fullUrl = `${BASE}${url}`
  const isForm = init.body instanceof FormData

  const send = (): Promise<Response> => {
    const headers = new Headers(init.headers)
    const access = isAnonymous(url) ? null : getAccess(kind)
    if (access) headers.set('Authorization', `Bearer ${access}`)
    if (isForm) headers.delete('Content-Type') // multipart boundary는 브라우저가 설정
    return fetch(fullUrl, { ...init, credentials: 'include', headers }) // refresh 쿠키 동봉
  }

  let res = await send()
  if (res.status === 401 && !isAnonymous(url)) {
    const hadAccess = !!getAccess(kind)
    if (await refresh(kind)) {
      res = await send() // 새 access로 1회 재시도
    } else if (hadAccess && !isAuthCall(url) && refreshEnded(kind)) {
      notifySessionEnded(kind) // 정지된 조직·폐기된 세션이면 화면이 새로고침 전까지 그대로 남지 않게(#477)
    }
  }
  const data = await parseBody(res)
  if (!res.ok) {
    if (isTry(url) && res.status === 401 && (data as { code?: string } | undefined)?.code === 'try_no_session') notifyTrySessionLost()
    // 테넌트 쓰기가 403 이면 역할이 바뀌었을 수 있다 — 서버 역할을 다시 읽어 화면을 맞춘다(#120).
    if (res.status === 403 && kind === 'agent' && !url.endsWith('/members/me')) void reloadRole()
    throw new HttpError(res.status, fullUrl, data)
  }
  // orval fetch 클라이언트가 기대하는 응답 래퍼
  return { data, status: res.status, headers: res.headers } as T
}

export default customInstance
