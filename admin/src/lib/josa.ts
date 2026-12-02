// 한국어 조사 고르기(#538). 이름 끝 글자의 받침으로 가른다 — 받침 없음·ㄹ 받침이면 「로」, 그 밖이면 「으로」.
// 한글이 아닌 끝 글자는 숫자만 읽는 법으로 가르고(1·3·6·7·8·0 의 받침은 ㄹ·ㅁ·ㄱ·ㄹ·ㄹ·ㅇ), 알파벳은 받침 없음으로 본다.

const DIGIT_BATCHIM: Record<string, number> = { 0: 21, 1: 8, 2: 0, 3: 16, 4: 0, 5: 0, 6: 1, 7: 8, 8: 8, 9: 0 } // 영·일·이·삼·사·오·육·칠·팔·구

/** 끝 글자의 받침 번호(0=없음, 8=ㄹ). 따옴표·괄호는 건너뛴다. */
function batchim(word: string): number {
  const chars = [...word.trim()].filter((c) => !/[\s'’‘"”“)\]」』.,!?)]/.test(c))
  const last = chars[chars.length - 1]
  if (!last) return 0
  const code = last.charCodeAt(0)
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28
  if (/[0-9]/.test(last)) return DIGIT_BATCHIM[last]
  return 0
}

/** 「‘이름’으로」·「‘이름’로」 의 조사 부분 — 이름 뒤에 붙인다. */
export const euro = (word: string): '로' | '으로' => { const b = batchim(word); return b === 0 || b === 8 ? '로' : '으로' }

/** 「v3이」·「배포가」 의 주격 조사 — 이름 뒤에 붙인다(받침 있으면 「이」, 없으면 「가」). */
export const iga = (word: string): '이' | '가' => (batchim(word) === 0 ? '가' : '이')
