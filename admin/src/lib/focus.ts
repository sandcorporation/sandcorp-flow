// 동작 뒤 초점을 둘 곳(#475). 눌린 단추가 사라지거나 비활성이 되면 초점이 body 로 빠져 키보드·낭독기 사용자가 화면 맨 위에서 다시 시작한다.
// 규칙: 동작이 끝나면 (1) 결과 알림(role="status"·"alert", tabIndex=-1) 또는 (2) 새로 생긴 칸으로 초점을 둔다.
// 늦게 끝나는 동작(클립보드·업로드)이 그 사이 사용자가 옮긴 초점을 빼앗지 않게, 초점이 body 로 빠졌거나 그 동작의 구역(scope) 안일 때만 옮긴다.

const isLost = (active: Element | null) => !active || active === document.body || active === document.documentElement

/**
 * target 으로 초점을 옮긴다. 옮겼으면 true.
 * - 초점이 body 로 빠졌다(`allowLost`, 기본 true) 또는 scope 안에 있을 때만 옮긴다. 그 밖(사용자가 이미 다른 곳으로 옮김)이면 건드리지 않는다.
 * - tabIndex 가 없는 알림 칸도 받도록 target 에는 `tabIndex={-1}` 을 단다.
 */
export function focusSettled(target: HTMLElement | null | undefined, scope?: Element | null, { allowLost = true }: { allowLost?: boolean } = {}): boolean {
  if (!target || !target.isConnected) return false
  const active = document.activeElement
  const near = !!scope && !!active && scope.contains(active)
  if (!(near || (allowLost && isLost(active)))) return false
  target.focus({ preventScroll: true })
  return document.activeElement === target
}

/**
 * 단추를 눌러 시작한 일의 결과·확인으로 초점을 옮긴다(#633). 초점이 빠졌거나, scope 안이거나, 아직 누른 단추(opener)에 있거나,
 * target 을 품은 대화상자(막 열린 폰 시트) 자체에 있을 때만 — 사람이 다른 곳으로 옮겼으면 false 를 돌려주고 그대로 둔다.
 */
export function focusResult(target: HTMLElement | null | undefined, scope?: Element | null, opener?: Element | null): boolean {
  if (focusSettled(target, scope)) return true
  if (opener && opener !== document.body && focusSettled(target, opener, { allowLost: false })) return true
  const active = document.activeElement
  if (!target || !active || active.getAttribute('role') !== 'dialog' || !active.contains(target)) return false
  target.focus({ preventScroll: true })
  return document.activeElement === target
}

/** 사라진 것의 조상들(가까운 것부터) 가운데 아직 화면에 있는 가장 가까운 구역의 제목으로 초점을 둔다. 제목은 tabIndex 가 없어도 받게 한다. */
export function focusNearestHeading(ancestors: Element[]): boolean {
  for (const area of ancestors) {
    if (!area.isConnected) continue
    const heading = area.querySelector<HTMLElement>('h1, h2, h3')
    if (!heading) continue
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
    return focusSettled(heading, null)
  }
  return false
}
