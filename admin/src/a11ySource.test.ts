// @vitest-environment node
/**
 * 구조 시험(#397·#415): 화면에 그려 보지 않은 조건부 상태까지 본다.
 * - 모든 입력 요소는 aria-label · aria-labelledby · 같은 파일의 htmlFor 와 맞는 id · 감싸는 <label> 중 하나를 가진다.
 * - 이름이 Error·error 로 끝나는 값으로 그리는 요소(`{xError && <p>…}`, `xError ? <p>… : …`)는 role="alert"·"status" 를 가진다.
 * - 코드로 만든 문자열 속 `<iframe` 은 `title=` 을 가진다(고객 사이트에 붙는 임베드 코드).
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

function sources(dir: string, exts = ['.tsx']): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    // components/ui 는 속성을 그대로 넘기는 원시 부품이라 쓰는 쪽에서 검사한다.
    if (e.isDirectory()) return e.name === 'generated' || path.endsWith(join('components', 'ui')) ? [] : sources(path, exts)
    return exts.some((x) => e.name.endsWith(x)) && !e.name.includes('.test.') ? [path] : []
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

const isErrorValue = (n: ts.Expression) => (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) && /[eE]rror$/.test(n.getText())
const jsxOpening = (n: ts.Expression): ts.JsxOpeningLikeElement | null => {
  const x = ts.isParenthesizedExpression(n) ? n.expression : n
  if (ts.isJsxElement(x)) return x.openingElement
  if (ts.isJsxSelfClosingElement(x)) return x
  return null
}

/** 오류 값을 조건으로 그리는 기본 요소(소문자 태그)에 role="alert"·"status" 가 없으면 잡는다. 컴포넌트는 제 파일에서 본다. */
export function silentErrorsInSource(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const check = (cond: ts.Expression, branch: ts.Expression) => {
    const el = jsxOpening(branch)
    if (!isErrorValue(cond) || !el || !/^[a-z]/.test(el.tagName.getText())) return
    const role = el.attributes.properties.filter(ts.isJsxAttribute).find((a) => a.name.getText() === 'role')?.initializer?.getText()
    if (role !== '"alert"' && role !== '"status"') found.push(`${fileName}:${file.getLineAndCharacterOfPosition(el.getStart()).line + 1} ${cond.getText()}`)
  }
  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) check(node.left, node.right)
    if (ts.isConditionalExpression(node)) check(node.condition, node.whenTrue)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** 문자열·템플릿 속 `<iframe` 에 `title=` 이 없으면 잡는다(주석은 보지 않는다). */
export function untitledIframesInSource(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const text = node.getText()
      for (const m of text.matchAll(/<iframe\b[^>]*>/g)) {
        if (!/\btitle=/.test(m[0])) found.push(`${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} <iframe>`)
      }
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('오류 문구 낭독·iframe 이름(소스)', () => {
  it('검사는 role 없는 오류 문단과 title 없는 iframe 문자열을 잡는다', () => {
    const code = [
      'const A = () => <div>{saveError && <p className="x">{saveError}</p>}{list.error ? (<span>{list.error}</span>) : null}',
      '{okError && <p role="alert">{okError}</p>}{busyError && <p role="status">{busyError}</p>}{loadError && <LoadError message={loadError} />}{count && <p>{count}</p>}</div>',
      'const s = `<iframe src="${u}"></iframe>`',
      'const t = \'<iframe title="채팅 상담" src="x"></iframe>\' // <iframe 주석은 넘긴다',
    ].join('\n')
    expect(silentErrorsInSource('a.tsx', code)).toEqual(['a.tsx:1 saveError', 'a.tsx:1 list.error'])
    expect(untitledIframesInSource('a.tsx', code)).toEqual(['a.tsx:3 <iframe>'])
  })

  it('admin 의 오류 문구는 모두 낭독된다', () => {
    const files = sources(SRC)
    expect(files.flatMap((f) => silentErrorsInSource(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })

  it('admin 이 만드는 iframe 코드는 모두 title 을 가진다', () => {
    const files = sources(SRC, ['.ts', '.tsx'])
    expect(files.flatMap((f) => untitledIframesInSource(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })
})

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
