import { waitFor } from '@testing-library/react'

/** 시험용: 캔버스 카드를 단계 id 로 찾는다. 카드에 N-01 같은 코드를 더는 보이지 않아(#501) 화면 글 대신 `data-node-id` 로 찾는다. */
export const cardEl = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)
export const findCard = (id: string): Promise<HTMLElement> =>
  waitFor(() => { const el = cardEl(id); if (!el) throw new Error(`카드 ${id} 없음`); return el })
