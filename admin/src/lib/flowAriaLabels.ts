import type { AriaLabelConfig } from '@xyflow/react'

/** React Flow 가 그리는 영어 이름·안내를 한국어로(#480). 「React Flow」 출처 표기는 라이선스 표기라 건드리지 않는다. */
export const FLOW_ARIA_LABELS: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default': '단계를 고르려면 Enter 나 Space 를, 지우려면 Delete 를, 취소하려면 Esc 를 누르세요.',
  'node.a11yDescription.keyboardDisabled': '단계를 고르려면 Enter 나 Space 를 누르세요. 고른 뒤 방향키로 옮기고, Delete 로 지우고, Esc 로 취소합니다.',
  'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) => `고른 단계를 ${{ ArrowUp: '위', ArrowDown: '아래', ArrowLeft: '왼쪽', ArrowRight: '오른쪽' }[direction] ?? direction}로 옮겼습니다. 새 위치 x: ${x}, y: ${y}`,
  'edge.a11yDescription.default': '선을 고르려면 Enter 나 Space 를 누르세요. 고른 뒤 Delete 로 지우거나 Esc 로 취소합니다.',
  'controls.ariaLabel': '캔버스 조작',
  'controls.zoomIn.ariaLabel': '확대',
  'controls.zoomOut.ariaLabel': '축소',
  'controls.fitView.ariaLabel': '전체 보기',
  'controls.interactive.ariaLabel': '편집 잠금 전환',
  'minimap.ariaLabel': '미니맵',
  'handle.ariaLabel': '연결점',
}
