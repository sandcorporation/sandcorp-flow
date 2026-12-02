// 탭 목록(role="tablist") 공통 규칙(#476, WAI-ARIA 탭 패턴): 고른 탭만 tab stop(roving tabindex), ← → Home End 로 옮기면 곧 선택,
// 각 탭은 `aria-controls` 로 패널을, 패널은 `aria-labelledby` 로 탭을 가리킨다.
import type { KeyboardEvent } from 'react'

export const tabDomId = (group: string, key: string) => `${group}-tab-${key}`
export const panelDomId = (group: string) => `${group}-panel`

/** 탭 버튼에 펼칠 속성. */
export function tabProps(group: string, key: string, current: string) {
  const selected = key === current
  return { id: tabDomId(group, key), role: 'tab' as const, 'aria-selected': selected, 'aria-controls': panelDomId(group), tabIndex: selected ? 0 : -1 }
}

/** 패널(`role="tabpanel"`)에 펼칠 속성. */
export function panelProps(group: string, current: string) {
  return { id: panelDomId(group), role: 'tabpanel' as const, 'aria-labelledby': tabDomId(group, current) }
}

/** 탭에서 누른 키가 ← → Home End 면 이웃 탭을 고르고 초점을 옮긴다(맨 끝에서 돌아 들어온다). 처리했으면 true. */
export function tabsKeyDown<T extends string>(e: KeyboardEvent, keys: readonly T[], current: T, select: (key: T) => void, group: string): boolean {
  const i = keys.indexOf(current)
  let next: number
  if (e.key === 'ArrowRight') next = (i + 1) % keys.length
  else if (e.key === 'ArrowLeft') next = (i - 1 + keys.length) % keys.length
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = keys.length - 1
  else return false
  e.preventDefault()
  select(keys[next])
  document.getElementById(tabDomId(group, keys[next]))?.focus()
  return true
}
