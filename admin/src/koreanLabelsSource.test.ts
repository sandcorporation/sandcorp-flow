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
/**
 * 낱말표(#481, CONTEXT.md 「화면 낱말」): 옛 낱말은 보이는 글에 없다. 테넌트→조직 · 노드→단계 · 턴→대화 한 번 · 임베드→사이트에 붙이기 ·
 * HITL→사람 상담 · 웹훅→알림 주소 · Operator→운영자. 영어(Operator·Tenant)는 글 속 낱말일 때만 본다(경로·식별자는 넘긴다).
 * 상담 콘솔(HitlTab.tsx)은 사슬 C 가 맞춘다.
 */
const OLD_KOREAN = /테넌트|노드|임베드|HITL|웹훅|(?<![가-힣])턴/
const OLD_ENGLISH = /\b(Operator|Tenants?)\b/
const EXEMPT_FILES = new Set(['components/HitlTab.tsx'])
const hasOldWord = (raw: string) => {
  const text = raw.replace(/알림 주소\(웹훅\)/g, '알림 주소') // 처음 한 번의 병기는 낱말표가 정한 것
  return hasOld(text)
}
const hasOld = (text: string) => OLD_KOREAN.test(text) || (OLD_ENGLISH.test(text) && (/[가-힣\s]/.test(text.trim()) || /^(Operator|Tenants?)$/.test(text.trim())))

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
    else if (!EXEMPT_FILES.has(fileName) && hasOldWord(text)) found.push(`${fileName}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1} 옛 낱말 「${text.trim().slice(0, 30)}」`)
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
      "const e = '테넌트 목록'",
      'const f = <p>노드를 고르세요</p>',
      "const g = ['/operator/tenants', 'OperatorLogin']",
      "const h = 'Operator 로그인'",
      "const i = '조직 · 단계 · 사람 상담'",
    ].join('\n')
    expect(englishInVisibleText('a.tsx', code)).toEqual([
      'a.tsx:1 Visitors', 'a.tsx:2 USD', 'a.tsx:3 Zoom In',
      'a.tsx:8 옛 낱말 「테넌트 목록」', 'a.tsx:9 옛 낱말 「노드를 고르세요」', 'a.tsx:11 옛 낱말 「Operator 로그인」',
    ])
  })

  it('admin 소스의 보이는 글에 금지된 영어 낱말이 없다', () => {
    const files = sources(SRC)
    expect(files.length).toBeGreaterThan(60)
    expect(files.flatMap((f) => englishInVisibleText(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })
})
