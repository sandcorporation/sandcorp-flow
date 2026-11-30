/** 복사 실패 알림(#387). 부른 쪽은 이 문구와 함께 복사하려던 칸을 선택해 둔다. */
export default function CopyFailed() {
  return <p role="alert" className="text-sm text-destructive">복사하지 못했어요 — 코드를 직접 선택해 복사하세요</p>
}
