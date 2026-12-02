import { describe, it, expect } from 'vitest'
import { screenOf } from './screenNames'

describe('screenOf — 탭 제목에 쓰는 화면 이름(#606)', () => {
  it.each([
    ['/tenant/documents', '문서'], ['/tenant/config', '설정'], ['/tenant/agents', '팀원'], ['/tenant/flows', '흐름'],
    ['/tenant/flows/abc', '흐름'], ['/tenant/hitl/e1', '사람 상담'], ['/tenant/visitors/v1', '손님'],
    ['/tenant/sessions/s1', '대화 · 손님'], ['/operator/tenants', '조직'], ['/operator/usage', '사용량'],
  ])('%s → %s', (path, name) => { expect(screenOf(path)).toBe(name) })
  it('모르는 주소는 null', () => { expect(screenOf('/tenant')).toBeNull() })
})
