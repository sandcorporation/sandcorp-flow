// @vitest-environment node
/**
 * 구조 시험(#421): 「본인인가」는 사람 id 로만 가린다. 표시 이름·이메일은 겹칠 수 있으므로
 * admin 소스의 어떤 비교(===·!==·==·!=·includes)도 `*_by_name` 이나 나(me·user)의 name·email 을 피연산자로 쓰지 않는다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it, expect } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const PERSON_TEXT = /(_by_name|ByName)\b|\b(me|myself|user|currentUser|account|profile|session)\??\.(name|email)\b/
const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
])

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'generated' ? [] : sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [path] : []
  })
}

function comparisonsByPersonText(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  // null·undefined·빈 글과의 비교는 「값이 있나」라 사람을 가리지 않는다.
  const isEmptiness = (n: ts.Expression) =>
    n.kind === ts.SyntaxKind.NullKeyword || n.getText() === 'undefined' || (ts.isStringLiteral(n) && n.text === '')
  const report = (node: ts.Node) =>
    found.push(`${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText()}`)
  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) {
      const sides = [node.left, node.right]
      if (!sides.some(isEmptiness) && sides.some((s) => PERSON_TEXT.test(s.getText()))) report(node)
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'includes') {
      if ([node.expression.expression, ...node.arguments].some((s) => PERSON_TEXT.test(s.getText()))) report(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('본인 판정은 사람 id 로(소스)', () => {
  it('검사는 표시 이름·이메일 비교를 잡고, 값이 있나 보는 비교는 넘긴다', () => {
    const code = [
      'const a = r.requested_by_name === myName',
      'const b = requestedByName === (me.name || me.email)',
      'const c = names.includes(me?.email)',
      'const d = r.requested_by_name !== null && r.requested_by_id === me.user_id',
    ].join('\n')
    expect(comparisonsByPersonText('a.ts', code).map((f) => f.split(' ')[0])).toEqual(['a.ts:1', 'a.ts:2', 'a.ts:3'])
  })

  it('admin 소스에 표시 이름·이메일로 사람을 가리는 비교가 없다', () => {
    const files = sources(SRC)
    expect(files.length).toBeGreaterThan(60)
    expect(files.flatMap((f) => comparisonsByPersonText(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })
})
