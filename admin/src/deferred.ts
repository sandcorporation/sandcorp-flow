/** 시험이 원하는 때에 끝내는 Promise — 「요청이 아직 안 끝난 동안」의 화면을 시간 추측 없이 본다. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
