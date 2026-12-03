// 손님 이름의 한 규칙(#505·#660): 손님 목록·상세, 사람 상담 카드·「다른 대화」, 대화 상세 제목이 같은 이름을 쓴다.
// 위젯이 만든 익명 id(anon-…)는 기계 id 라 사람이 못 읽는다 — 「손님 · 21:50」(첫 방문 시각)으로 보이고,
// 같은 분에 처음 온 손님이 둘 이상이면 id 끝 네 글자를 꼬리표로 붙인다.

const p2 = (n: number) => String(n).padStart(2, '0')
// 위젯이 만든 익명 id: `anon-…`(보안 문맥이 아닐 때) 또는 UUID(randomUUID). 둘 다 기계 id 다.
const ANON = /^(anon-|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$)/i

export type VisitorSeen = { visitorId: string | null | undefined; firstSeenAt?: string | null }

function clock(iso: string | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${p2(d.getHours())}:${p2(d.getMinutes())}`
}

/**
 * 화면이 아는 손님 모음으로 이름 짓는 함수를 만든다. 같은 손님이 여러 번 들어 있으면 가장 이른 시각이 첫 방문이다.
 * 익명이 아니면 「손님 이름」, id 가 없으면 세션 조각(`sessionKey`)으로 돌아간다.
 */
export function visitorNamer(seen: VisitorSeen[]): (visitorId: string | null | undefined, sessionKey?: string) => string {
  const first = new Map<string, string>()
  for (const { visitorId, firstSeenAt } of seen) {
    if (!visitorId || !ANON.test(visitorId)) continue
    const known = first.get(visitorId)
    if (known === undefined || (firstSeenAt && (!known || Date.parse(firstSeenAt) < Date.parse(known)))) first.set(visitorId, firstSeenAt ?? '')
  }
  const base = (id: string) => { const t = clock(first.get(id)); return t ? `손님 · ${t}` : '손님' }
  const counts = new Map<string, number>()
  for (const id of first.keys()) counts.set(base(id), (counts.get(base(id)) ?? 0) + 1)
  return (visitorId, sessionKey = '') => {
    if (!visitorId) return `세션 ${sessionKey.slice(0, 8)}…`
    if (!ANON.test(visitorId)) return `손님 ${visitorId}`
    const label = base(visitorId)
    return (counts.get(label) ?? 0) > 1 ? `${label} · ${visitorId.slice(-4)}` : label
  }
}
