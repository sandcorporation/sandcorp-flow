// 버전·배포 화면의 순수 규칙. 서버가 최종 판정을 하고, 여기서는 버튼의 이름·꺼짐·이유만 정한다(ADR-0027).

export type DeployMode = 'deploy' | 'request'
export type ButtonState = { disabled: boolean; reason: string }

export function deployAction(i: {
  canDeploy: boolean
  /** null = 승인 필요 여부를 읽지 못했다 — 이름을 단정하지 않고 서버가 판정한다(#473). */
  requiresApproval: boolean | null
  version: number
  deployedVersion: number | null
  pendingVersion: number | null
}): ButtonState & { label: string; mode: DeployMode } {
  const mode: DeployMode = i.requiresApproval ? 'request' : 'deploy'
  const label = i.requiresApproval === null ? '배포 또는 요청' : mode === 'request' ? '배포 요청' : '배포'
  if (!i.canDeploy) return { label, mode, disabled: true, reason: '배포는 관리자만 할 수 있습니다.' }
  if (i.version === i.deployedVersion) return { label: '배포 중', mode, disabled: true, reason: '이미 배포 중인 버전입니다.' }
  if (mode === 'request' && i.pendingVersion === i.version) return { label, mode, disabled: true, reason: '이 버전은 이미 승인 대기 중입니다.' }
  return { label, mode, disabled: false, reason: '' }
}

export const APPROVER_SHORTAGE = '요청자 말고 승인할 관리자가 없습니다.'

export function approveState(i: { canApprove: boolean; isMine: boolean; shortage?: boolean }): ButtonState {
  if (i.shortage) return { disabled: true, reason: APPROVER_SHORTAGE }
  if (!i.canApprove) return { disabled: true, reason: '승인은 관리자만 할 수 있습니다.' }
  if (i.isMine) return { disabled: true, reason: '본인이 올린 요청은 다른 관리자가 승인해야 합니다.' }
  return { disabled: false, reason: '' }
}

/** 화면이 「나」를 아는 전부. 표시 이름·이메일은 겹칠 수 있어 일부러 담지 않는다(#421). */
export type Viewer = { user_id: string }

/**
 * 본인 요청인지는 사람 id 로만 가린다 — 서버가 다시 막는다(self_approval).
 * 둘 다 없으면(옛 백엔드 응답) 같다고 보지 않는다 — 그러면 모든 요청이 「본인 요청」으로 승인 단추가 꺼진다(#473).
 */
export function isMyRequest(request: { requested_by_id?: string | null }, me: Viewer): boolean {
  return !!request.requested_by_id && request.requested_by_id === me.user_id
}

/** 시험 대화를 한 번도 하지 않고 배포하려 하면 한 번 더 확인한다. */
export function needsTestConfirm(testedTurns: number): boolean {
  return testedTurns === 0
}

export function rollbackState(versions: { number: number }[], deployedVersion: number | null): ButtonState & { target: number | null } {
  if (deployedVersion === null) return { target: null, disabled: true, reason: '배포 중인 버전이 없어 되돌릴 수 없습니다.' }
  const target = versions.map((v) => v.number).filter((n) => n < deployedVersion).sort((a, b) => b - a)[0] ?? null
  if (target === null) return { target: null, disabled: true, reason: `v${deployedVersion}보다 앞선 버전이 없습니다.` }
  return { target, disabled: false, reason: '' }
}
