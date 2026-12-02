/** 클립보드 쓰기를 기다리는 길이. 권한 안내가 떠 있는 채 끝나지 않는 경우(#578)에 실패 안내로 넘어가는 한도다. */
export const CLIPBOARD_WAIT_MS = 1500

/** `execCommand('copy')` 대체 — 보안 문맥이 아니라 `navigator.clipboard` 가 없거나 권한이 걸려도 클릭 안에서는 되는 경우가 있다. */
function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.setAttribute('aria-hidden', 'true')
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.body.appendChild(area)
  try {
    area.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
    before?.focus({ preventScroll: true })
  }
}

/**
 * 클립보드에 쓴다. 권한 거부·http 주소(`navigator.clipboard` 없음)·권한 대기가 끝나지 않을 때는 `execCommand('copy')` 로 한 번 더 해 보고,
 * 그래도 안 되면 false — 부른 쪽이 실패 안내와 글 선택을 보인다.
 */
export async function copyText(text: string, waitMs = CLIPBOARD_WAIT_MS): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const done = await Promise.race([
        navigator.clipboard.writeText(text).then(() => true),
        new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), waitMs) }),
      ])
      if (done) return true
    } catch { /* 거부 — 아래 대체 길 */ } finally { clearTimeout(timer) }
  }
  return legacyCopy(text)
}

/** 손으로 복사할 수 있게 그 칸의 글을 통째로 선택한다. */
export function selectContents(el: Node | null): void {
  if (el) window.getSelection()?.selectAllChildren(el)
}
