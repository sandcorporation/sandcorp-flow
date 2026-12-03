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
const WIDGET_SRC = join(SRC, '..', '..', 'widget', 'src')
const FORBIDDEN = /\b(Visitors|Zoom In|Zoom Out|Fit View|Control Panel|Mini Map|USD)\b/
/**
 * 개발 낱말(#526): 「Provider」「Embedding」「slug」「hash」는 한글 글 속에 섞이거나 JSX 글(화면에 그대로 보이는 글)로 나올 때만 본다 —
 * 식별자·`id`·쿼리 인자(`?slug=`·`get('hash')`)로 쓰는 문자열은 한글이 없어 넘긴다. 화면 낱말은 「연결 서비스」·「공개 주소」·「지식 등록」 같은 말로 쓴다.
 */
const DEV_WORDS = /(?<![\w-])(Provider|Embedding|slug|hash|Memory|fact|feature)(?![\w-])/i
/**
 * 낱말표(#481, CONTEXT.md 「화면 낱말」): 옛 낱말은 보이는 글에 없다. 테넌트→조직 · 노드→단계 · 턴→대화 한 번 · 임베드→사이트에 붙이기 ·
 * HITL→사람 상담 · 웹훅→알림 주소 · Operator→운영자. 9바퀴(#575): 방문자→손님 · 지식그래프→지식 · HTTP 도구→외부 연결 · 「숫자 지문」·visitor_id·Asia/Seoul 은 화면에 없다. 영어(Operator·Tenant)는 글 속 낱말일 때만 본다(경로·식별자는 넘긴다).
 * 검사 대상은 admin 소스와 위젯·랜딩(`widget/src`)이다 — 랜딩·개인정보처리방침의 「노드」「HITL」이 빠져나갔던 탓(#515). 면제 파일은 없다.
 * 위젯 소스는 이 시험이 도는 곳에서 `../widget/src` 로 닿는다(dev compose 는 읽기 전용 마운트, PR 검사는 tar 에 같이 넣는다).
 */
const OLD_KOREAN = /테넌트|노드|임베드|HITL|웹훅|(?<![가-힣])턴/
/** 어드민 화면에만(#575) — 약관·방침의 법적 정의어 「방문자」는 위젯 소스 몫이라 widget/ 파일은 보지 않는다. */
const ADMIN_OLD = /방문자|지식그래프|HTTP 도구|숫자 지문|visitor_id|세션 목록|상담 콘솔|API 키 재발급|가드레일|세션 합계|일부 미포함|금액 미포함|이 흐름으로 가입/
/** 10바퀴(#613): 기능 이름은 어드민 낱말 「지식」으로, 개정 이력에 내부 작업 표현을 쓰지 않는다. */
const OLD_PHRASE = /올린 문서로 답하|낱말 정리/
const OLD_ENGLISH = /\b(Operator|Tenants?)\b/
const hasOldWord = (raw: string) => {
  const text = raw.replace(/알림 주소\(웹훅\)/g, '알림 주소') // 처음 한 번의 병기는 낱말표가 정한 것
  return hasOld(text)
}
const hasOld = (text: string) => OLD_KOREAN.test(text) || OLD_PHRASE.test(text) || (OLD_ENGLISH.test(text) && (/[가-힣\s]/.test(text.trim()) || /^(Operator|Tenants?)$/.test(text.trim())))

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
  const lineOf = (n: ts.Node) => file.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const report = (n: ts.Node, text: string, jsx = false) => {
    const m = FORBIDDEN.exec(text) ?? (jsx || /[가-힣]/.test(text) ? DEV_WORDS.exec(text) : null)
    if (m) found.push(`${fileName}:${lineOf(n)} ${m[0]}`)
    else if (hasOldWord(text) || (!fileName.startsWith('widget/') && ADMIN_OLD.test(text))) found.push(`${fileName}:${lineOf(n)} 옛 낱말 「${text.trim().slice(0, 30)}」`)
  }
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return // 경로 문자열
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) report(n, n.text ?? n.getText(), ts.isJsxText(n))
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
      'const j = <th>Provider</th>',
      "const k = 'Embedding 모델을 고르세요'",
      "const l = '공개 주소(slug)'",
      "const m = '?hash=값을 붙인다'",
      "const n = new URLSearchParams(q).get('hash')",
      "const o = <input id=\"org-slug\" name=\"slug\" />",
      "const p = `${API}/api/chat/stream?slug=${s}&hash=${h}`",
      "const q = <p>임베딩 모델</p>",
    ].join('\n')
    expect(englishInVisibleText('a.tsx', code)).toEqual([
      'a.tsx:1 Visitors', 'a.tsx:2 USD', 'a.tsx:3 Zoom In',
      'a.tsx:8 옛 낱말 「테넌트 목록」', 'a.tsx:9 옛 낱말 「노드를 고르세요」', 'a.tsx:11 옛 낱말 「Operator 로그인」',
      'a.tsx:13 Provider', 'a.tsx:14 Embedding', 'a.tsx:15 slug', 'a.tsx:16 hash',
    ])
  })

  it('admin 소스의 보이는 글에 금지된 영어 낱말·옛 낱말이 없다', () => {
    const files = sources(SRC)
    expect(files.length).toBeGreaterThan(60)
    expect(files.flatMap((f) => englishInVisibleText(relative(SRC, f), readFileSync(f, 'utf8')))).toEqual([])
  })

  it('위젯·랜딩 소스의 보이는 글에도 옛 낱말이 없다(상담 콘솔 면제 없음)', () => {
    const files = sources(WIDGET_SRC)
    expect(files.length).toBeGreaterThan(10) // 위젯 소스가 이 시험에서 안 보이면(마운트·tar 빠짐) 빈 목록이 통과해 버린다
    expect(files.flatMap((f) => englishInVisibleText(`widget/${relative(WIDGET_SRC, f)}`, readFileSync(f, 'utf8')))).toEqual([])
  })

  it('옛 낱말 검사는 위젯 쪽 글(랜딩·방침)과 상담 콘솔 파일도 잡는다', () => {
    expect(englishInVisibleText('widget/landing/Hero.tsx', "const a = <p>노드와 HITL 로 연결</p>")).toEqual(['widget/landing/Hero.tsx:1 옛 낱말 「노드와 HITL 로 연결」'])
    expect(englishInVisibleText('components/HitlTab.tsx', "const a = '턴 수'")).toEqual(['components/HitlTab.tsx:1 옛 낱말 「턴 수」'])
    expect(englishInVisibleText('widget/landing/Hero.tsx', "const a = ['올린 문서로 답하기', '낱말 정리']")).toHaveLength(2)
  })

  // 정적 html 의 제목·설명(검색·링크 공유 카드)은 .ts·.tsx 검사에 안 걸린다 — admin 과 위젯·랜딩의 html 을 같이 본다(#575·#567).
  const metaTexts = (html: string) => [...html.matchAll(/<title>([^<]*)<\/title>|<meta [^>]*content="([^"]*)"/g)].map((m) => m[1] ?? m[2])
  const staticHtml: [string, string][] = [
    ['admin/index.html', join(SRC, '..', 'index.html')],
    ...['index', 'landing', 'privacy', 'terms'].map((n): [string, string] => [`widget/${n}.html`, join(SRC, '..', '..', 'widget', `${n}.html`)]),
  ]

  it.each(staticHtml)('정적 HTML(%s)의 제목·설명에 옛 낱말이 없고, 설명 셋은 같은 짧은 값이다', (name, file) => {
    const html = readFileSync(file, 'utf8')
    const texts = metaTexts(html)
    expect(texts.length).toBeGreaterThan(0)
    // 약관·방침은 법적 정의어 「방문자」를 쓸 수 있다 — 위젯 html 은 admin 전용 낱말을 보지 않는다
    expect(texts.filter((t) => hasOldWord(t) || (name.startsWith('admin/') && ADMIN_OLD.test(t)))).toEqual([])
    const descriptions = [...html.matchAll(/<meta (?:name|property)="(?:description|og:description|twitter:description)" content="([^"]*)"/g)].map((m) => m[1])
    if (descriptions.length > 0) {
      expect(descriptions).toHaveLength(3)
      expect(new Set(descriptions).size).toBe(1)
      expect(descriptions[0]).not.toMatch(/니다|가입 없이|체험/)
    }
  })
})
