// @vitest-environment node
/**
 * 구조 시험(#397): 화면에 그려 보지 않은 조건부 상태까지 — admin 소스의 모든 입력 요소는
 * aria-label · aria-labelledby · 같은 파일의 htmlFor 와 맞는 id · 감싸는 <label> 중 하나를 가진다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it, expect } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const CONTROL_TAGS = new Set(['input', 'textarea', 'select', 'Input', 'Textarea', 'Select'])
const LABEL_TAGS = new Set(['label', 'Label'])
const UNNAMED_TYPES = new Set(['"hidden"', '"submit"', '"button"', '"reset"'])

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    // components/ui 는 속성을 그대로 넘기는 원시 부품이라 쓰는 쪽에서 검사한다.
    if (e.isDirectory()) return e.name === 'generated' || path.endsWith(join('components', 'ui')) ? [] : sources(path)
    return e.name.endsWith('.tsx') && !e.name.includes('.test.') ? [path] : []
  })
}

function unnamedInSource(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const htmlFors = new Set<string>()
  const controls: ts.JsxOpeningLikeElement[] = []
  const attrs = (el: ts.JsxOpeningLikeElement) => new Map(
    el.attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(), a.initializer?.getText() ?? 'true']),
  )
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const htmlFor = attrs(node).get('htmlFor')
      if (htmlFor) htmlFors.add(htmlFor)
      if (CONTROL_TAGS.has(node.tagName.getText())) controls.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)

  const insideLabel = (node: ts.Node): boolean => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isJsxElement(p) && LABEL_TAGS.has(p.openingElement.tagName.getText())) return true
    }
    return false
  }
  return controls
    .filter((el) => {
      const a = attrs(el)
      if (UNNAMED_TYPES.has(a.get('type') ?? '') || a.has('hidden')) return false
      const label = a.get('aria-label')
      if ((label && label !== '""') || a.has('aria-labelledby')) return false
      const id = a.get('id')
      return !(id && htmlFors.has(id)) && !insideLabel(el)
    })
    .map((el) => `${fileName}:${file.getLineAndCharacterOfPosition(el.getStart()).line + 1} <${el.tagName.getText()}>`)
}

describe('입력칸 접근성 이름(소스)', () => {
  it('검사는 이름 없는 입력과 이어지지 않은 Label 을 잡는다', () => {
    const code = 'const A = () => <div><Label>환영</Label><Textarea /><Label htmlFor="b">B</Label><Input id="b" /><input placeholder="x" /></div>'
    expect(unnamedInSource('a.tsx', code)).toEqual(['a.tsx:1 <Textarea>', 'a.tsx:1 <input>'])
  })

  it('admin 의 모든 input·textarea·select 에 이름이 있다', () => {
    const files = sources(SRC)
    expect(files.length).toBeGreaterThan(30)
    expect(files.flatMap((f) => unnamedInSource(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })
})
