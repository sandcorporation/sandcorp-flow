// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { approveState, deployAction, isMyRequest, needsTestConfirm, rollbackState } from './deploy'

const base = { canDeploy: true, requiresApproval: false, version: 3, deployedVersion: 2 as number | null, pendingVersion: null as number | null }

describe('deployAction — 배포 버튼의 이름과 상태', () => {
  it('승인이 필요 없으면 「배포」', () => {
    expect(deployAction(base)).toMatchObject({ label: '배포', mode: 'deploy', disabled: false })
  })
  it('승인이 필요하면 「배포 요청」', () => {
    expect(deployAction({ ...base, requiresApproval: true })).toMatchObject({ label: '배포 요청', mode: 'request', disabled: false })
  })
  it('권한이 없으면 꺼 두고 이유를 준다', () => {
    const a = deployAction({ ...base, canDeploy: false })
    expect(a.disabled).toBe(true)
    expect(a.reason).toContain('관리자')
  })
  it('이미 배포 중인 버전은 누를 수 없다', () => {
    const a = deployAction({ ...base, version: 2 })
    expect(a).toMatchObject({ label: '배포 중', disabled: true })
    expect(a.reason).toContain('이미')
  })
  it('같은 버전의 대기 요청이 있으면 다시 요청할 수 없다, 다른 버전이면 새 요청(이전 것은 대체)', () => {
    expect(deployAction({ ...base, requiresApproval: true, pendingVersion: 3 })).toMatchObject({ disabled: true })
    expect(deployAction({ ...base, requiresApproval: true, pendingVersion: 1 })).toMatchObject({ disabled: false })
  })
})

describe('approveState — 승인 버튼', () => {
  it('권한이 있고 남의 요청이면 켠다', () => {
    expect(approveState({ canApprove: true, isMine: false })).toEqual({ disabled: false, reason: '' })
  })
  it('본인 요청이면 끄고 이유를 준다', () => {
    const a = approveState({ canApprove: true, isMine: true })
    expect(a.disabled).toBe(true)
    expect(a.reason).toContain('다른')
  })
  it('권한이 없으면 끄고 이유를 준다', () => {
    expect(approveState({ canApprove: false, isMine: false }).disabled).toBe(true)
  })
})

describe('isMyRequest', () => {
  const me = { user_id: 'u1' }
  // 실제 응답처럼 표시 이름도 실어 넘긴다 — 판정은 id 만 본다.
  const req = (requested_by_id: string | null, requested_by_name: string | null) => ({ requested_by_id, requested_by_name })
  it('요청자 사람 id 가 내 id 와 같으면 본인', () => {
    expect(isMyRequest(req('u1', '김관리'), me)).toBe(true)
  })
  it('표시 이름이 같아도 id 가 다르면 본인이 아니다(#421)', () => {
    expect(isMyRequest(req('u2', '김관리'), me)).toBe(false)
  })
  it('사람이 올린 요청이 아니면(TENANT_KEY) 본인이 아니다', () => {
    expect(isMyRequest(req(null, null), me)).toBe(false)
  })
})

describe('needsTestConfirm', () => {
  it('시험 대화가 없으면 확인을 한 번 더 받는다', () => {
    expect(needsTestConfirm(0)).toBe(true)
    expect(needsTestConfirm(2)).toBe(false)
  })
})

describe('rollbackState — 바로 앞 번호 버전으로', () => {
  const vs = [{ number: 3 }, { number: 2 }, { number: 1 }]
  it('배포 중 버전 앞에 버전이 있으면 그 번호', () => {
    expect(rollbackState(vs, 3)).toMatchObject({ target: 2, disabled: false })
  })
  it('배포 전이거나 앞선 버전이 없으면 끄고 이유', () => {
    expect(rollbackState(vs, null)).toMatchObject({ target: null, disabled: true })
    expect(rollbackState(vs, 1)).toMatchObject({ target: null, disabled: true })
    expect(rollbackState(vs, 1).reason).not.toBe('')
  })
})

describe('isMyRequest — 옛 백엔드 응답(#473)', () => {
  it('요청자 id 도 내 id 도 없으면 본인이 아니다(둘 다 undefined 가 같다고 보지 않는다)', () => {
    expect(isMyRequest({}, { user_id: undefined as unknown as string })).toBe(false)
    expect(isMyRequest({ requested_by_id: undefined }, { user_id: undefined as unknown as string })).toBe(false)
  })
})

describe('deployAction — 승인 필요 여부를 모를 때(#473)', () => {
  it('null 이면 「배포」도 「배포 요청」도 아닌 이름, 단추는 켠다(서버가 판정)', () => {
    expect(deployAction({ canDeploy: true, requiresApproval: null, version: 3, deployedVersion: 2, pendingVersion: null })).toMatchObject({ label: '배포 또는 요청', disabled: false })
  })
})
