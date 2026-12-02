/** 이름이 겹치는 조직(#402)을 가르는 표시. slug 가 없으면(Operator 가 만든 조직) ID 앞 8자 — 화면마다 같은 값이 나온다. */
export const tenantMark = (id: string, slug?: string | null) => (slug ? `/${slug}` : `#${id.slice(0, 8)}`)

/** 조직 선택 화면에서 둘 이상 중 하나를 골라 들어왔다는 이 탭의 표시(sessionStorage). 머리띠 표식은 이때만 보인다(#545). */
export const MANY_TENANTS_KEY = 'flow:many-tenants'
