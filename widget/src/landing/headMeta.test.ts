// 공개 3페이지의 head 설명(검색·링크 공유 카드). 화면 낱말 검사(admin koreanLabelsSource)는 .ts·.tsx 만 읽어
// 정적 HTML 이 빠진다 — 여기서 본다(낱말표: CONTEXT.md 「화면 낱말」).
import { describe, it, expect } from 'vitest'
import landing from '../../landing.html?raw'
import terms from '../../terms.html?raw'
import privacy from '../../privacy.html?raw'

describe.each([['landing', landing], ['terms', terms], ['privacy', privacy]])('%s.html head (#580)', (_name, html) => {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const content = (selector: string) => doc.querySelector(selector)?.getAttribute('content')
  const descriptions = ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]'].map(content)

  it('설명 셋(description·og·twitter)이 같은 짧은 값이고 자기 설명 문장이 아니다', () => {
    expect(new Set(descriptions).size).toBe(1)
    expect(descriptions[0]).toBeTruthy()
    expect(descriptions[0]).not.toMatch(/니다|가입 없이|체험/)
  })

  it('head 의 제목·설명·그림 설명에 옛 낱말이 없다', () => {
    const texts = [doc.title, ...[...doc.querySelectorAll('meta[content]')].map(m => m.getAttribute('content'))]
    expect(texts.join('\n')).not.toMatch(/테넌트|노드|임베드|HITL|웹훅|(?<![가-힣])턴/)
  })
})

// 페이지마다 제 설명을 가진다 — 약관·방침을 공유해도 랜딩 소개가 뜨지 않는다(#613).
it.each([['privacy', privacy, 'Sandcorp Flow 개인정보처리방침'], ['terms', terms, 'Sandcorp Flow 이용약관']])('%s.html 설명은 그 페이지의 것이다', (_name, html, expected) => {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  expect(doc.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(expected)
})
