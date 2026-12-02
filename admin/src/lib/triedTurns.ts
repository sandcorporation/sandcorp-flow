/** 체험(/try)에서 한 시험 대화 수를 옮긴 흐름까지 가져간다(#577) — 옮긴 흐름의 배포 확인이 「시험 대화를 한 기록이 없습니다」로 잘못 막지 않게.
 *  체험 편집기가 차례 수를 적어 두고, 옮기기가 끝나면 새 흐름 id 로 옮겨 적는다. 저장소를 못 쓰면(차단) 없는 것으로 본다. */
const TRY_KEY = 'flow-try-tested-turns'
const claimedKey = (flowId: string) => `flow-claimed-tested-turns:${flowId}`

const read = (key: string): number => {
  try { return Math.max(0, Number(window.localStorage.getItem(key)) || 0) } catch { return 0 }
}
const write = (key: string, n: number) => {
  try { if (n > 0) window.localStorage.setItem(key, String(n)); else window.localStorage.removeItem(key) } catch { /* 저장소 불가 */ }
}

/** 체험 편집기: 지금까지 한 시험 대화 수를 적어 둔다. */
export const noteTriedTurns = (n: number) => write(TRY_KEY, n)
/** 옮기기가 끝났다 — 체험에서 한 차례 수를 새 흐름의 몫으로 옮겨 적고 체험 쪽 기록을 지운다. */
export function carryTriedTurns(flowId: string) {
  const n = read(TRY_KEY)
  if (n > 0) write(claimedKey(flowId), n)
  write(TRY_KEY, 0)
}
/** 이 흐름이 체험에서 가져온 시험 대화 수(없으면 0). */
export const carriedTurns = (flowId: string) => read(claimedKey(flowId))
