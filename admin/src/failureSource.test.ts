// @vitest-environment node
/**
 * 구조 시험(#412·#413·#414): 화면이 API 실패를 흘려 「불러오는 중」에 굳거나 「없음」으로 거짓 표시되고,
 * 버튼이 눌러도 말이 없는 꼴을 소스에서 막는다. 그려 보지 않은 경로까지 본다.
 *
 * 1. `api.ts`·`generated` 함수 호출을 `.then(` 으로 받으면 같은 사슬에 `.catch` 가 있어야 한다.
 * 2. 그 함수를 `await` 하면 catch 가 있는 try 안이거나, 공용 헬퍼(`settle`·`runAction`·`useLoad`)에 넘긴 함수 안이어야 한다.
 * 3. `new EventSource(` 는 `api.ts` 의 `openEscalationStream` 한 곳뿐이다(끊김·재연결을 한 곳에서 다룬다).
 * 4. `settle(...)` 의 결과를 버리지 않는다 — 버리면 실패를 성공처럼 지나간다(#424).
 * 5. 실패를 삼키는 빈 갈래(`.catch(() => {})`·`.catch(() => null)`·빈 `catch {}`)는 왜 괜찮은지 적는다(#424) —
 *    `.catch` 는 그 줄의 면제 주석, 빈 `catch {}` 는 블록 안 주석.
 * 예외는 같은 줄 주석 `// failure-ok: 이유` 로만 둔다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it, expect } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const HELPERS = new Set(['settle', 'runAction', 'useLoad'])
const isApiModule = (spec: string) => /(^|\/)api$/.test(spec) || /(^|\/)generated\//.test(spec)
/** api.ts 에서 실패를 값({status, ok})으로 정규화해 돌려주는 함수 — 던지지 않으니 받는 쪽 갈래가 필요 없다. */
const NEVER_THROWS = new Set(
  [...readFileSync(join(SRC, 'api.ts'), 'utf8').matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\s*return (?:escalationAction|settle)\(/g)].map((m) => m[1]),
)

function sources(dir: string, exts = ['.tsx', '.ts']): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'generated' || e.name === 'ui' ? [] : sources(path, exts)
    return exts.some((x) => e.name.endsWith(x)) && !e.name.includes('.test.') ? [path] : []
  })
}

/** 화면 소스: components/·pages/·App.tsx */
const screenSources = () => [...sources(join(SRC, 'components')), ...sources(join(SRC, 'pages')), join(SRC, 'App.tsx')]

export function unhandledInSource(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines = code.split('\n')
  const apiNames = new Set<string>()
  for (const st of file.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !isApiModule(st.moduleSpecifier.text)) continue
    const b = st.importClause?.namedBindings
    if (b && ts.isNamedImports(b)) for (const el of b.elements) if (!el.isTypeOnly && !NEVER_THROWS.has(el.name.text)) apiNames.add(el.name.text)
  }
  const lineOf = (n: ts.Node) => file.getLineAndCharacterOfPosition(n.getStart()).line
  const waived = (n: ts.Node) => /\/\/\s*failure-ok:\s*\S/.test(lines[lineOf(n)] ?? '')
  const callsApi = (n: ts.Node): boolean => {
    let hit = false
    const visit = (x: ts.Node) => {
      if (hit || ts.isFunctionLike(x)) return
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && apiNames.has(x.expression.text)) { hit = true; return }
      ts.forEachChild(x, visit)
    }
    visit(n)
    return hit
  }
  const chainMethod = (n: ts.Node) => (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : null)
  const guardedAwait = (n: ts.Node): boolean => {
    for (let p: ts.Node = n; p.parent; p = p.parent) {
      const parent = p.parent
      if (ts.isTryStatement(parent) && parent.tryBlock === p && parent.catchClause) return true
      if (ts.isFunctionLike(p)) {
        const call = parent
        return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && HELPERS.has(call.expression.text) && call.arguments.includes(p as ts.Expression)
      }
    }
    return false
  }

  /** 결과가 어디에도 쓰이지 않는 호출: 문장 그 자체이거나, await·void 를 거쳐 문장이 된다. */
  const discarded = (call: ts.Node): boolean => {
    let p = call.parent
    while (ts.isAwaitExpression(p) || ts.isParenthesizedExpression(p) || ts.isVoidExpression(p)) p = p.parent
    return ts.isExpressionStatement(p)
  }
  /** 실패를 받아 아무것도 하지 않는 처리기: `() => {}`·`() => null`·`() => undefined`. */
  const swallows = (fn: ts.Node): boolean => {
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false
    const body = fn.body
    if (ts.isBlock(body)) return body.statements.length === 0
    return body.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(body) && body.text === 'undefined')
  }

  const found: string[] = []
  const report = (n: ts.Node, what: string) => { if (!waived(n)) found.push(`${fileName}:${lineOf(n) + 1} ${what}`) }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && chainMethod(node) === 'then') {
      // 사슬 맨 아래(첫 .then 의 받는 쪽)가 API 를 부르고, 사슬 위쪽 어디에도 .catch 가 없으면 잡는다.
      const receiver = (node.expression as ts.PropertyAccessExpression).expression
      const isFirstThen = !['then', 'catch', 'finally'].includes(chainMethod(receiver) ?? '')
      if (isFirstThen && callsApi(receiver)) {
        let top: ts.Node = node
        let caught = false
        while (ts.isPropertyAccessExpression(top.parent) && ts.isCallExpression(top.parent.parent)) {
          top = top.parent.parent
          if (chainMethod(top) === 'catch') caught = true
        }
        if (!caught) report(node, '.then 에 .catch 없음')
      }
    }
    if (ts.isAwaitExpression(node) && callsApi(node.expression) && !guardedAwait(node)) report(node, 'try·헬퍼 없는 await')
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'settle' && discarded(node)) report(node, '버린 settle 결과')
    if (ts.isCallExpression(node) && chainMethod(node) === 'catch' && node.arguments.length === 1 && swallows(node.arguments[0])) report((node.expression as ts.PropertyAccessExpression).name, '실패를 삼키는 빈 .catch')
    if (ts.isCatchClause(node) && node.block.statements.length === 0 && !/\/[/*]/.test(node.block.getText())) report(node, '실패를 삼키는 빈 catch')
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('API 실패 처리(소스)', () => {
  it('검사는 catch 없는 .then 과 지켜지지 않은 await 를 잡고, 헬퍼·try·catch·면제 주석은 넘긴다', () => {
    const code = [
      "import { listA, delA } from '../api'",
      "import { gen } from '../generated/endpoints/x/x'",
      'listA().then(setA)',
      'listA().then(setA).catch(onFail)',
      'Promise.all([listA(), gen()]).then(setA).finally(done)',
      'const f = async () => { await delA() }',
      'const g = async () => { try { await delA() } catch { bad() } }',
      'const h = () => runAction(async () => { await delA() }, setErr)',
      'const i = async () => { await delA() } // failure-ok: 시험',
      'useLoad(async () => (await listA()).items, [])',
      'other().then(x)',
    ].join('\n')
    expect(unhandledInSource('a.tsx', code)).toEqual([
      'a.tsx:3 .then 에 .catch 없음',
      'a.tsx:5 .then 에 .catch 없음',
      'a.tsx:6 try·헬퍼 없는 await',
    ])
  })

  it('버린 settle 결과와 실패를 삼키는 빈 갈래를 잡고, 쓴 결과·면제 주석은 넘긴다 (#424)', () => {
    const code = [
      'const a = async () => { await settle(logout); done() }',
      'const b = async () => { const r = await settle(logout); if (r.ok) done() }',
      'const c = () => { void settle(logout) }',
      'load().catch(() => {})',
      'load().catch(() => null)',
      'load().catch(() => setError(x))',
      'const d = async () => { try { await x() } catch {} }',
      'load().catch(() => {}) // failure-ok: 없어도 화면이 같다',
      'const e = async () => { try { await x() } catch { /* 표시만 빠진다 */ } }',
      'load()',
      '  .catch(() => {})',
    ].join('\n')
    expect(unhandledInSource('b.tsx', code)).toEqual([
      'b.tsx:1 버린 settle 결과',
      'b.tsx:3 버린 settle 결과',
      'b.tsx:4 실패를 삼키는 빈 .catch',
      'b.tsx:5 실패를 삼키는 빈 .catch',
      'b.tsx:7 실패를 삼키는 빈 catch',
      'b.tsx:11 실패를 삼키는 빈 .catch',
    ])
  })

  it('정규화된 상담 동작은 던지지 않는 함수로 안다', () => {
    expect([...NEVER_THROWS].sort()).toEqual(['claimEscalation', 'closeEscalation', 'resolveEscalation', 'sendEscalationMessage', 'sendTypingIndicator', 'takeoverSession'])
  })

  it('화면 소스의 모든 API 호출은 실패 갈래를 가진다', () => {
    const files = screenSources()
    expect(files.length).toBeGreaterThan(30)
    expect(files.flatMap((f) => unhandledInSource(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })

  it('화면 밖(lib·hooks)도 settle 결과를 버리거나 실패를 말없이 삼키지 않는다 (#424)', () => {
    const files = [...sources(join(SRC, 'lib')), ...sources(join(SRC, 'hooks'))]
    const found = files.flatMap((f) => unhandledInSource(relative(SRC, f), readFileSync(f, 'utf8')))
    expect(found.filter((x) => /버린 settle|삼키는/.test(x))).toEqual([])
  })

  it('new EventSource 는 api.ts 에만 있다', () => {
    const offenders = sources(SRC)
      .filter((f) => relative(SRC, f) !== 'api.ts' && /new EventSource\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f))
    expect(offenders).toEqual([])
    expect(readFileSync(join(SRC, 'api.ts'), 'utf8').match(/new EventSource\(/g)).toHaveLength(1)
  })
})
