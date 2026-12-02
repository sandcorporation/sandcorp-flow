// 날짜·시각 표기는 이 한 곳에서 정한다(#480): 「2026.10.02 09:30」·「2026.10.02」(로컬 시각). 상대 시각(몇 분 전)이 필요한 곳은 따로 둔다.
const p2 = (n: number) => String(n).padStart(2, '0')

/** 「2026.10.02 09:30」. 못 읽는 값이면 빈 글. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}

/** 「2026.10.02」. 못 읽는 값이면 빈 글. */
export function formatDate(iso: string | null | undefined): string {
  return formatDateTime(iso).slice(0, 10)
}
