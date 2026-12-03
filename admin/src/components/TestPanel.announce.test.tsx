// 「새 대화」는 대화 목록만 비운다 — 낭독 영역으로 알린다(#684).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import { TestChat } from './TestPanel'

describe('시험 대화 「새 대화」 낭독', () => {
  it('누르면 「새 대화를 시작했습니다.」를 한 번 알린다', async () => {
    const reset = vi.fn()
    render(<TestChat turns={[{ n: 1, message: '안녕', reply: '네', entries: [], errors: [], pending: false } as never]} busy={false} send={() => {}} reset={reset} readOnly={false} />)
    expect(screen.queryByText('새 대화를 시작했습니다.')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '새 대화' }))
    expect(reset).toHaveBeenCalled()
    expect(screen.getByText('새 대화를 시작했습니다.').closest('[aria-live="polite"]')).not.toBeNull()
  })
})
