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
 * 6. 화면 소스에 더해 lib/·hooks/ 도 본다(#479). API 를 부르는 lib 함수·객체 메서드(`backend.loadFlow(id)`)를 거친 호출도 API 호출로 센다.
 * 7. 결과를 버리고 부르는 API 호출(`loadX()`·`void loadX()`)과 API 함수를 처리기에 그대로 넘기는 꼴(`onClick={rebuildGraph}`)을 막는다 — 실패가 어디서도 안 잡힌다.
 * 예외는 같은 줄 주석 `// failure-ok: 이유` 로만 둔다. 면제는 둘로 나뉜다(#515): 영구 면제(이유만 — 「표시만 빠진다」·「부르는 쪽이 받는다」)와
 * 미뤄 둔 면제(`#123` 필수 — 그 번호가 `DEFERRED_WAIVERS` 에 있어야 하고, PR 검사 `scripts/ci/check-waiver-issues.sh` 가 열린 이슈인지 본다).
 * 미룬다는 말(잠깐·나중·임시·TODO)이 든 면제는 번호가 없으면 실패한다 — 이슈가 닫히면 거기서 지우고 면제를 고친다(`#409(hold)` 꼴이 남지 않게).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it, expect } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const HELPERS = new Set(['settle', 'runAction', 'useLoad'])
/** 미뤄 둔 면제가 기대는 열린 이슈 번호. 시험은 네트워크를 못 쓰므로 사람이 이 목록을 이슈 상태와 맞춘다. 지금은 없다. */
/** 미루는 뜻의 말 — 이런 면제는 영구 면제가 아니라 미뤄 둔 면제라 이슈 번호가 있어야 한다. */
const DEFERRAL_WORDS = /잠깐|잠시|나중|임시|미뤄|미룸|미룬|보류|다음에|TODO|FIXME|XXX|추후|이후에|\bhold\b/i
export const DEFERRED_WAIVERS: ReadonlySet<number> = new Set<number>()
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
/** lib·hooks: API 를 직접 부르는 곳도 같은 규칙을 따른다(#479). */
const libSources = () => [...sources(join(SRC, 'lib')), ...sources(join(SRC, 'hooks'))]

/** API 를 (깊이) 부르는 함수 본문인가 — 함수 안의 함수까지 본다. */
function deepCallsApi(node: ts.Node, apiNames: Set<string>): boolean {
  let hit = false
  const visit = (x: ts.Node) => {
    if (hit) return
    if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && apiNames.has(x.expression.text)) { hit = true; return }
    ts.forEachChild(x, visit)
  }
  visit(node)
  return hit
}
const importedApiNames = (file: ts.SourceFile): Set<string> => {
  const names = new Set<string>()
  for (const st of file.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !isApiModule(st.moduleSpecifier.text)) continue
    const b = st.importClause?.namedBindings
    if (b && ts.isNamedImports(b)) for (const el of b.elements) if (!el.isTypeOnly && !NEVER_THROWS.has(el.name.text)) names.add(el.name.text)
  }
  return names
}
/**
 * lib·hooks 가 내보내는 「API 를 부르는 함수」와 객체 메서드 이름(`backend.loadFlow(id)` 의 loadFlow). 화면이 이것을 거쳐 부르면 API 호출로 센다(#479).
 * 이름만 보므로 겹치는 이름은 더 많이 잡는 쪽(안전한 쪽)으로 틀린다.
 */
function wrapperNames(): { functions: Set<string>; methods: Set<string> } {
  const functions = new Set<string>()
  const methods = new Set<string>()
  for (const f of libSources()) {
    const file = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const api = importedApiNames(file)
    if (api.size === 0) continue
    for (const st of file.statements) {
      if (ts.isFunctionDeclaration(st) && st.name && st.body && deepCallsApi(st.body, api)) functions.add(st.name.text)
      if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && ts.isFunctionLike(d.initializer) && deepCallsApi(d.initializer, api)) functions.add(d.name.text)
      }
    }
    const visit = (n: ts.Node) => {
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && ts.isFunctionLike(n.initializer) && deepCallsApi(n.initializer, api)) methods.add(n.name.text)
      if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.body && ts.isObjectLiteralExpression(n.parent) && deepCallsApi(n.body, api)) methods.add(n.name.text)
      ts.forEachChild(n, visit)
    }
    visit(file)
  }
  return { functions, methods }
}
const WRAPPERS = wrapperNames()

export function unhandledInSource(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines = code.split('\n')
  const apiNames = importedApiNames(file)
  // lib 의 API 래퍼 함수를 가져다 쓰면 그것도 API 호출이다(자기 파일 안에서는 이미 api 를 직접 본다).
  for (const st of file.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !/(^|\/)(lib|hooks)\//.test(st.moduleSpecifier.text)) continue
    const b = st.importClause?.namedBindings
    if (b && ts.isNamedImports(b)) for (const el of b.elements) if (!el.isTypeOnly && WRAPPERS.functions.has(el.name.text)) apiNames.add(el.name.text)
  }
  /** `x.method(...)` — method 가 API 를 부르는 객체 메서드 이름이면 API 호출이다(`backend.loadFlow(id)`). */
  const isApiCall = (x: ts.Node): x is ts.CallExpression =>
    ts.isCallExpression(x) && ((ts.isIdentifier(x.expression) && apiNames.has(x.expression.text))
      || (ts.isPropertyAccessExpression(x.expression) && WRAPPERS.methods.has(x.expression.name.text)))
  const lineOf = (n: ts.Node) => file.getLineAndCharacterOfPosition(n.getStart()).line
  /** 같은 줄 `// failure-ok: 이유`. 면제는 둘로 나뉜다(#479·#515): 영구 면제(이유만 — 왜 괜찮은지)와 미뤄 둔 면제(`#번호` 필수,
   *  DEFERRED_WAIVERS 에 있어야 인정). 미룬다는 말(잠깐·나중·임시·TODO…)이 든 면제는 번호가 없으면 인정하지 않는다. */
  /** 면제 이유 하나의 판정. 번호가 없으면 영구 면제(이유만)라 통과하되 미룬다는 말이 들면 안 된다. 번호가 있으면 모두 DEFERRED_WAIVERS 에 있어야 한다. */
  const reasonOk = (reason: string) => {
    const numbers = [...reason.matchAll(/#(\d+)/g)].map((r) => Number(r[1]))
    if (numbers.length === 0) return !DEFERRAL_WORDS.test(reason)
    return numbers.every((r) => DEFERRED_WAIVERS.has(r))
  }
  const waived = (n: ts.Node) => {
    const m = /(?:\/\/|\/\*)\s*failure-ok:\s*(\S.*?)(?:\*\/)?\s*$/.exec(lines[lineOf(n)] ?? '')
    return m ? reasonOk(m[1]) : false
  }
  /** 빈 catch 블록 안 주석(`/* 이유 */`·`// 이유`)도 같은 판정을 받는다 — 주석이 있어도 미룬다는 말이 번호 없이 들면 면제가 아니다. */
  const emptyCatchWaived = (block: ts.Block) => {
    const text = block.getText().replace(/^\{|\}$/g, '')
    const comments = [...text.matchAll(/\/\*([\s\S]*?)\*\/|\/\/(.*)$/gm)].map((c) => (c[1] ?? c[2] ?? '').replace(/^\s*failure-ok:\s*/, '').trim())
    return comments.length > 0 && comments.every((c) => c !== '' && reasonOk(c))
  }
  const callsApi = (n: ts.Node): boolean => {
    let hit = false
    const visit = (x: ts.Node) => {
      if (hit || ts.isFunctionLike(x)) return
      if (isApiCall(x)) { hit = true; return }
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

  /** 부른 결과(Promise)가 어디에도 안 쓰인다: 문장이거나, 화면 처리기 `on…={() => 호출()}` 의 반환값이다. */
  const droppedCall = (call: ts.Node): boolean => {
    let p = call.parent
    while (ts.isParenthesizedExpression(p) || ts.isVoidExpression(p)) p = p.parent
    if (ts.isExpressionStatement(p)) return true
    if (ts.isArrowFunction(p) && !ts.isBlock(p.body)) {
      const h = p.parent
      return ts.isJsxExpression(h) && ts.isJsxAttribute(h.parent) && /^on[A-Z]/.test(h.parent.name.getText())
    }
    return false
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
    // 결과를 버리고 부르거나(`loadX()`·`void loadX()`), 처리기에 API 함수를 그대로 넘기거나(`onClick={rebuildGraph}`), 처리기가 결과를 돌려주고 끝내면(`() => loadX()`)
    // 거절이 어디서도 안 잡힌다(#479).
    if (isApiCall(node) && droppedCall(node)) report(node, '결과를 버린 API 호출(실패가 안 잡힘)')
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText()) && node.initializer && ts.isJsxExpression(node.initializer)
      && node.initializer.expression && ts.isIdentifier(node.initializer.expression) && apiNames.has(node.initializer.expression.text)) {
      report(node, `API 함수 ${node.initializer.expression.text} 를 처리기에 그대로 넘김`)
    }
    if (ts.isAwaitExpression(node) && callsApi(node.expression) && !guardedAwait(node)) report(node, 'try·헬퍼 없는 await')
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'settle' && discarded(node)) report(node, '버린 settle 결과')
    if (ts.isCallExpression(node) && chainMethod(node) === 'catch' && node.arguments.length === 1 && swallows(node.arguments[0])) report((node.expression as ts.PropertyAccessExpression).name, '실패를 삼키는 빈 .catch')
    if (ts.isCatchClause(node) && node.block.statements.length === 0 && !emptyCatchWaived(node.block)) report(node, '실패를 삼키는 빈 catch')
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

  it('lib 래퍼를 거친 호출·결과를 버린 호출·처리기에 그대로 넘기는 꼴·미룬 면제를 잡는다 (#479)', () => {
    expect(WRAPPERS.methods.has('loadFlow')).toBe(true) // flowEditorBackend 의 객체 메서드를 래퍼로 안다
    expect(libSources().some((f) => f.endsWith('flowEditorBackend.tsx'))).toBe(true)
    const code = [
      "import { listA } from '../api'",
      'const a = async () => { await backend.loadFlow(id) }',
      'const b = async () => { try { await backend.loadFlow(id) } catch { bad() } }',
      'const c = () => { listA() }',
      'const d = () => { void listA() }',
      'const e = () => <B onClick={listA} />',
      'const f = () => <B onClick={() => listA()} />',
      'const g = () => <B onClick={() => run(listA)} />',
      'const h = () => <B onClick={() => void listA()} />',
      'const i = async () => { await backend.loadFlow(id) } // failure-ok: 잠깐 둔다 (#409)',
      'const j = async () => { await backend.loadFlow(id) } // failure-ok: 부르는 쪽이 받는다',
      'const l = async () => { await backend.loadFlow(id) } // failure-ok: 나중에 고친다',
      'const k = () => backend.loadAccount?.().then(setA)',
    ].join('\n')
    expect(unhandledInSource('c.tsx', code)).toEqual([
      'c.tsx:2 try·헬퍼 없는 await',
      'c.tsx:4 결과를 버린 API 호출(실패가 안 잡힘)',
      'c.tsx:5 결과를 버린 API 호출(실패가 안 잡힘)',
      'c.tsx:6 API 함수 listA 를 처리기에 그대로 넘김',
      'c.tsx:7 결과를 버린 API 호출(실패가 안 잡힘)',
      'c.tsx:9 결과를 버린 API 호출(실패가 안 잡힘)',
      'c.tsx:10 try·헬퍼 없는 await',
      'c.tsx:12 try·헬퍼 없는 await',
      'c.tsx:13 .then 에 .catch 없음',
    ])
  })

  it('면제의 빈틈: 보류·hold·다음에·FIXME·XXX, 블록 주석 면제, 빈 catch 안의 미루는 주석을 번호 없이는 인정하지 않는다 (#526)', () => {
    const code = [
      "import { listA } from '../api'",
      'const a = async () => { await backend.loadFlow(id) } // failure-ok: 보류',
      'const b = async () => { await backend.loadFlow(id) } // failure-ok: hold',
      'const c = async () => { await backend.loadFlow(id) } // failure-ok: 다음에 본다',
      'const d = async () => { await backend.loadFlow(id) } // failure-ok: FIXME',
      'const e = async () => { await backend.loadFlow(id) } // failure-ok: XXX',
      'const f = async () => { await backend.loadFlow(id) } /* failure-ok: 나중에 */',
      'const g = async () => { await backend.loadFlow(id) } /* failure-ok: 부르는 쪽이 받는다 */',
      'const h = async () => { try { await x() } catch { /* 나중에 */ } }',
      'const i = async () => { try { await x() } catch { /* 표시만 빠진다 */ } }',
      'const j = async () => { try { await x() } catch { /* failure-ok: 다음에 #999 */ } }',
      'const k = async () => { try { await x() } catch { // 보류\n } }',
      'const l = async () => { await backend.loadFlow(id) } // failure-ok: threshold 는 다른 낱말이다',
    ].join('\n')
    expect(unhandledInSource('d.tsx', code)).toEqual([
      'd.tsx:2 try·헬퍼 없는 await',
      'd.tsx:3 try·헬퍼 없는 await',
      'd.tsx:4 try·헬퍼 없는 await',
      'd.tsx:5 try·헬퍼 없는 await',
      'd.tsx:6 try·헬퍼 없는 await',
      'd.tsx:7 try·헬퍼 없는 await',
      'd.tsx:9 실패를 삼키는 빈 catch',
      'd.tsx:11 실패를 삼키는 빈 catch',
      'd.tsx:12 실패를 삼키는 빈 catch',
    ])
  })

  it('정규화된 상담 동작은 던지지 않는 함수로 안다', () => {
    expect([...NEVER_THROWS].sort()).toEqual(['claimEscalation', 'closeEscalation', 'resolveEscalation', 'sendEscalationMessage', 'sendTypingIndicator', 'takeoverSession'])
  })

  it('화면 소스의 모든 API 호출은 실패 갈래를 가진다', () => {
    const files = [...screenSources(), ...libSources()]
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
