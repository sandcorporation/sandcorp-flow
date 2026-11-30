/** 클립보드에 쓴다. 권한 거부·http 주소(`navigator.clipboard` 없음)면 false. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** 손으로 복사할 수 있게 그 칸의 글을 통째로 선택한다. */
export function selectContents(el: Node | null): void {
  if (el) window.getSelection()?.selectAllChildren(el)
}
