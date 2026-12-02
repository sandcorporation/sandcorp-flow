// @vitest-environment node
/**
 * 구조 시험(#480): 사용자에게 보이는 글(문자열·템플릿·JSX 글)에 영어 낱말이 섞이지 않는다 — 메뉴 「Visitors」, 캔버스 조작 「Zoom In」·「Fit View」,
 * 「총 비용(USD)」. 코드 식별자·주석·import 경로는 보지 않는다. 「React Flow」는 라이선스 표기라 이 목록에 없다.
 * 낱말을 더 막으려면 FORBIDDEN 에 더한다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it, expect } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const FORBIDDEN = /\b(Visitors|Zoom In|Zoom Out|Fit View|Control Panel|Mini Map|USD)\b/

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'generated' ? [] : sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [path] : []
  })
}

export function englishInVisibleText(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const report = (n: ts.Node, text: string) => {
    const m = FORBIDDEN.exec(text)
    if (m) found.push(`${fileName}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${m[0]}`)
  }
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return // 경로 문자열
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) report(n, n.text ?? n.getText())
    if (ts.isTemplateExpression(n)) report(n, [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' '))
    ts.forEachChild(n, visit)
  }
  visit(file)
  return found
}

describe('보이는 글에 영어가 섞이지 않는다(소스)', () => {
  it('검사는 문자열·템플릿·JSX 글의 금지 낱말을 잡고, 식별자·주석은 넘긴다', () => {
    const code = [
      "const a = 'Visitors'",
      'const b = <span>총 비용(USD)</span>',
      'const c = `Zoom In ${x}`',
      '// Visitors 주석은 넘긴다',
      'const cost_usd = listVisitors()',
      "import x from './Fit View'",
      'const d = <p>React Flow</p>',
    ].join('\n')
    expect(englishInVisibleText('a.tsx', code)).toEqual(['a.tsx:1 Visitors', 'a.tsx:2 USD', 'a.tsx:3 Zoom In'])
  })

  it('admin 소스의 보이는 글에 금지된 영어 낱말이 없다', () => {
    const files = sources(SRC)
    expect(files.length).toBeGreaterThan(60)
    expect(files.flatMap((f) => englishInVisibleText(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })
})
