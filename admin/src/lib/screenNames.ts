// 화면 이름 한 곳(#572) — 사이드바 메뉴·화면 제목(h1)·탭 제목(document.title)이 같은 낱말을 쓴다.
export const SCREEN = {
  operatorTenants: '조직',
  operatorUsage: '사용량',
  documents: '문서',
  graph: '지식',
  visitors: '손님',
  config: '설정',
  agents: '팀원',
  flows: '흐름',
  hitl: '사람 상담',
  usage: '사용량',
} as const

/** 탭 제목에 쓰는 화면 이름 — 메뉴에 없는 화면(팀원이 주소로 연 설정·팀원, 대화 상세)도 이름이 있다(#606). 가장 긴 접두 일치. */
const ROUTE_SCREENS: [string, string][] = [
  ['/operator/tenants', SCREEN.operatorTenants], ['/operator/usage', SCREEN.operatorUsage],
  ['/tenant/documents', SCREEN.documents], ['/tenant/graph', SCREEN.graph], ['/tenant/visitors', SCREEN.visitors],
  ['/tenant/sessions', `대화 · ${SCREEN.visitors}`], ['/tenant/config', SCREEN.config], ['/tenant/agents', SCREEN.agents],
  ['/tenant/flows', SCREEN.flows], ['/tenant/hitl', SCREEN.hitl], ['/tenant/usage', SCREEN.usage],
]
export function screenOf(pathname: string): string | null {
  const hit = ROUTE_SCREENS.filter(([to]) => pathname === to || pathname.startsWith(`${to}/`)).sort((a, b) => b[0].length - a[0].length)[0]
  return hit ? hit[1] : null
}
