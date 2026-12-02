/** 복사 성공을 낭독기에 알린다(#578) — 눈에는 단추 이름이 「복사됨」으로 바뀌는 것으로 보인다. 실패는 `CopyFailed`(alert). */
export default function CopiedStatus({ copied }: { copied: boolean }) {
  return copied ? <span role="status" className="sr-only">복사했습니다.</span> : null
}
