import ConfirmDialog from './ConfirmDialog'

/**
 * 「대화 끝내기」 확인(#506) — 일반 확인 대화상자(ConfirmDialog)의 얇은 감싸기.
 * Esc·취소는 onCancel — 부른 쪽이 눌렀던 단추로 초점을 돌려놓는다.
 */
export default function HitlCloseConfirm({ visitorName, message, onConfirm, onCancel }: {
  visitorName: string; message: string; onConfirm: () => void; onCancel: () => void
}) {
  return <ConfirmDialog title={`${visitorName} 대화 끝내기`} message={message} confirmLabel="대화 끝내기" onConfirm={onConfirm} onCancel={onCancel} />
}
