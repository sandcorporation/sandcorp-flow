// 손님이 보는 챗봇 모습 — 위젯(widget/src/components/ChatWidget.tsx)의 머리·말풍선·입력칸을 그대로 옮긴 그림(#510).
// 글자는 SVG 가 아니라 alt(aria-label)로도 읽힌다. 색은 랜딩 토큰이라 다크에서도 맞는다.
export const WIDGET_PREVIEW_ALT = '손님이 보는 챗봇 화면 예시. 손님이 「배송은 얼마나 걸려요?」라고 묻자 챗봇이 「주문 뒤 보통 2~3일 걸립니다.」라고 답합니다.'

export default function WidgetPreview() {
  return (
    <svg className="widget-shot" viewBox="0 0 320 232" role="img" aria-label={WIDGET_PREVIEW_ALT} xmlns="http://www.w3.org/2000/svg">
      <rect x="0.5" y="0.5" width="319" height="231" rx="6" fill="var(--color-canvas)" stroke="var(--color-line)" />
      <circle cx="18" cy="22" r="4" fill="#48bb78" />
      <text x="32" y="27" fontSize="14" fontWeight="600" fill="var(--color-ink)">AI 상담</text>
      <line x1="0" y1="44" x2="320" y2="44" stroke="var(--color-line)" />
      <rect x="140" y="58" width="168" height="34" rx="14" fill="#4299e1" />
      <text x="154" y="80" fontSize="13" fill="#fff">배송은 얼마나 걸려요?</text>
      <rect x="12" y="104" width="214" height="34" rx="14" fill="var(--color-tint)" />
      <text x="26" y="126" fontSize="13" fill="var(--color-text)">주문 뒤 보통 2~3일 걸립니다.</text>
      <line x1="0" y1="176" x2="320" y2="176" stroke="var(--color-line)" />
      <rect x="12" y="186" width="244" height="34" rx="8" fill="var(--color-canvas)" stroke="var(--color-line)" />
      <text x="24" y="207" fontSize="13" fill="var(--color-muted)">메시지를 입력하세요...</text>
      <rect x="262" y="186" width="46" height="34" rx="8" fill="#4299e1" />
      <text x="271" y="207" fontSize="13" fontWeight="600" fill="#fff">전송</text>
    </svg>
  )
}
