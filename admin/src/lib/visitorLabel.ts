// 상담 콘솔에서 방문자를 가르는 이름(#505). 위젯이 만든 익명 id(anon-…)는 기계 id 라 사람이 못 읽는다 —
// 「손님 · 21:50」(대화를 시작한 시각)으로 보이고, 같은 분에 시작한 손님이 둘 이상이면 id 끝 네 글자를 꼬리표로 붙인다.
// 카드와 「다른 대화」 목록이 같은 규칙을 쓰도록 한 곳에서 정한다.

const p2 = (n: number) => String(n).padStart(2, '0')
// 위젯이 만든 익명 id: `anon-…`(보안 문맥이 아닐 때) 또는 UUID(randomUUID). 둘 다 기계 id 다.
const ANON = /^(anon-|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$)/i

/** 손님 목록·상세 머리의 이름(#608) — 익명 id(anon-…·UUID)는 기계 id 라 「손님 · 끝 네 글자」로 보인다. 첫 방문 시각·첫 말은 이름 아래에 따로 보인다(#638). */
export const visitorListName = (id: string): string => (ANON.test(id) ? `손님 · ${id.slice(-4)}` : id)

export type VisitorEntry = { key: string; visitorId: string | null | undefined; startedAt: string | null | undefined }

function clock(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${p2(d.getHours())}:${p2(d.getMinutes())}`
}

/** key(세션 id) → 보일 이름. 익명이 아니면 「손님 이름」, id 가 없으면 key 조각으로 돌아간다. */
export function visitorLabels(entries: VisitorEntry[]): Map<string, string> {
  const base = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const e of entries) {
    const id = e.visitorId ?? ''
    let label: string
    if (!id) label = `세션 ${e.key.slice(0, 8)}…`
    else if (ANON.test(id)) { const t = clock(e.startedAt); label = t ? `손님 · ${t}` : '손님' }
    else label = `손님 ${id}`
    base.set(e.key, label)
    if (ANON.test(id)) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const out = new Map<string, string>()
  for (const e of entries) {
    const label = base.get(e.key) ?? ''
    out.set(e.key, (counts.get(label) ?? 0) > 1 ? `${label} · ${(e.visitorId ?? '').slice(-4)}` : label)
  }
  return out
}
