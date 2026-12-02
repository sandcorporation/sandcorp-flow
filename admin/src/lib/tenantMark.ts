/** 이름이 겹치는 조직(#402)을 가르는 표시. slug 가 없으면(Operator 가 만든 조직) ID 앞 8자 — 화면마다 같은 값이 나온다. */
export const tenantMark = (id: string, slug?: string | null) => (slug ? `/${slug}` : `#${id.slice(0, 8)}`)

/** 같은 이름의 조직이 둘 이상인 이름들(#608) — 이름이 다르면 가를 표시가 필요 없다. */
export const duplicateNames = (names: string[]): Set<string> => new Set(names.filter((n, i) => names.indexOf(n) !== i))
/** 목록 한 줄에 붙일 조직 표시. slug 가 있으면 늘 slug 이고, id 표시는 같은 이름이 있을 때만 붙는다(없으면 빈 글). */
export const tenantMarkIfNeeded = (t: { id: string; name: string; slug?: string | null }, dup: Set<string>): string =>
  t.slug ? `/${t.slug}` : dup.has(t.name) ? tenantMark(t.id) : ''

/** 조직 선택 화면에서 같은 이름의 조직이 있는 가운데 하나를 골라 들어왔다는 이 탭의 표시(sessionStorage). 머리띠 표식은 이때만 보인다(#545, #608). */
export const MANY_TENANTS_KEY = 'flow:many-tenants'

/** 마지막으로 들어간 조직 id(이 브라우저, #578) — 조직이 둘 이상인 사람의 선택 화면에서 먼저 놓고 초점을 둔다. */
const LAST_TENANT_KEY = 'flow:last-tenant'
export const rememberTenant = (id: string) => { try { localStorage.setItem(LAST_TENANT_KEY, id) } catch { /* 저장소 불가 — 기억만 빠진다 */ } }
export const lastTenant = (): string | null => { try { return localStorage.getItem(LAST_TENANT_KEY) } catch { return null } }
