// @vitest-environment node
/**
 * 구조 시험(#604): 제품 원칙 — 화면에 자기 설명 문장을 넣지 않는다. 제목·라벨·값으로 읽히게 하고, 설명 문장은 빈 상태·오류·되돌릴 수 없는 동작
 * 경고에만 둔다. 10바퀴에서 걷어 낸 문장이 소스에 다시 들어오면 실패한다. 꼭 필요한 한마디는 ⓘ 툴팁(InfoTip)에 둔다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const GONE = [
  '시작 단계는 설정할 항목이 없습니다',
  '많을수록 넓게 찾지만',
  '상담원이 보는 한 문장',
  '단계 더하기는 넓은 화면에서',
  '위젯 헤더 상단에 표시',
  '비워두면 표시 안 함',
  '비우면 상태 텍스트만',
  '주제 범위 제어 (응대',
  '한 줄에 하나씩, https',
  '비어 있음 — 조직 목록을 따름',
  '한 번만 보이니 지금 복사하세요',
  '지금 한 번만 보입니다 —',
]

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'generated' ? [] : sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [path] : []
  })
}

describe('걷어 낸 자기 설명 문장이 소스에 없다(#604)', () => {
  it.each(GONE)('「%s」', (phrase) => {
    const hits = sources(SRC).filter((f) => readFileSync(f, 'utf8').includes(phrase)).map((f) => relative(SRC, f))
    expect(hits).toEqual([])
  })
})
