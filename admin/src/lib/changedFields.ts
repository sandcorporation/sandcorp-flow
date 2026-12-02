const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `current` 에서 `base` 와 값이 달라진 필드만. */
export function changedFields<T extends object>(base: Partial<T>, current: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(current).filter(([key, value]) => !same(value, base[key as keyof T])),
  ) as Partial<T>
}

/** 화면 값 `now` 에 서버의 새 값 `next` 를 받는다. `before`(보낸 시점의 값) 뒤로 사람이 고친 칸은 그대로 둔다. */
export function mergeSaved<T extends object>(now: T, before: Partial<T>, next: Partial<T>): T {
  const untouched = Object.entries(next).filter(([key]) => same(now[key as keyof T], before[key as keyof T]))
  return { ...now, ...Object.fromEntries(untouched) }
}
