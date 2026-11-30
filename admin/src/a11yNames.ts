/**
 * 입력칸 접근성 이름 검사(#397). 시험 전용 — setupTests.js 가 모든 vitest 에 건다.
 * 이름으로 치는 것: aria-labelledby · aria-label · 연결된 <label>. placeholder·title·값은 이름이 아니다.
 */
const CONTROLS = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea, select'

/** 라벨 글. 라벨이 감싼 컨트롤의 글(textarea 값·select 선택지)은 뺀다. */
function labelText(label: Element): string {
  const copy = label.cloneNode(true) as Element
  copy.querySelectorAll('input, textarea, select').forEach((el) => el.remove())
  return copy.textContent?.trim() ?? ''
}

function hasName(el: Element): boolean {
  const ids = el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) ?? []
  if (ids.some((id) => el.ownerDocument.getElementById(id)?.textContent?.trim())) return true
  if (el.getAttribute('aria-label')?.trim()) return true
  return Array.from((el as HTMLInputElement).labels ?? []).some((l) => labelText(l) !== '')
}

/** root 와 그 아래에서 이름 없는 입력칸의 여는 태그를 돌려준다. hidden 속성 아래는 접근성 트리 밖이라 뺀다. */
export function unnamedControls(root: Element): string[] {
  const found = Array.from(root.querySelectorAll(CONTROLS))
  if (root.matches(CONTROLS)) found.unshift(root)
  return found
    .filter((el) => !el.closest('[hidden]') && !hasName(el))
    .map((el) => el.cloneNode(false) as Element)
    .map((el) => el.outerHTML)
}

/** 문서에 붙는 모든 입력칸을 지켜본다. 돌려주는 함수는 지금까지의 위반을 꺼내고 비운다. */
export function watchUnnamedControls(doc: Document): () => string[] {
  const violations = new Set<string>()
  const inspect = (records: MutationRecord[]) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        // 이미 떨어져 나간 노드는 라벨을 확인할 수 없어 건너뛴다.
        if (node instanceof Element && node.isConnected) unnamedControls(node).forEach((v) => violations.add(v))
      }
    }
  }
  // 콜백은 마이크로태스크라 React 한 commit 의 라벨·입력이 모두 붙은 뒤에 돈다.
  const observer = new MutationObserver(inspect)
  observer.observe(doc, { childList: true, subtree: true })
  return () => {
    inspect(observer.takeRecords())
    const out = [...violations]
    violations.clear()
    return out
  }
}
