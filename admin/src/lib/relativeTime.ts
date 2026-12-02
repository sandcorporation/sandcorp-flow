/** 「N분 전」식 상대 시각(#467). 한 분 안은 「방금」, 그 뒤로 분·시간·일. 미래 시각(시계 어긋남)도 「방금」이다. */
export function agoLabel(iso: string, now: number = Date.now()): string {
  const ms = now - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 60_000) return '방금'
  const min = Math.floor(ms / 60_000)
  if (min < 60) return `${min}분 전`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours}시간 전`
  return `${Math.floor(hours / 24)}일 전`
}
