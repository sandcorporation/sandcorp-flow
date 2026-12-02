import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect } from 'vitest'
import { panelProps, tabProps, tabsKeyDown } from './tabs'

const KEYS = ['a', 'b', 'c'] as const
function Demo() {
  const [cur, setCur] = useState<(typeof KEYS)[number]>('a')
  return (
    <div>
      <div role="tablist" aria-label="데모">
        {KEYS.map((k) => <button key={k} type="button" {...tabProps('demo', k, cur)} onClick={() => setCur(k)} onKeyDown={(e) => tabsKeyDown(e, KEYS, cur, setCur, 'demo')}>{k}</button>)}
      </div>
      <div {...panelProps('demo', cur)}>패널 {cur}</div>
    </div>
  )
}

describe('탭 공통 규칙(#476)', () => {
  it('고른 탭만 tab stop 이고 패널과 서로 가리킨다', () => {
    render(<Demo />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1])
    expect(tabs[0]).toHaveAttribute('aria-controls', 'demo-panel')
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[0].id)
  })

  it('→ ← Home End 로 옮기면 선택과 초점이 같이 가고 끝에서 돈다', async () => {
    render(<Demo />)
    const user = userEvent.setup()
    await user.tab()
    expect(screen.getByRole('tab', { name: 'a' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'b' })).toHaveFocus()
    expect(screen.getByRole('tab', { name: 'b' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('패널 b')
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'c' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'a' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'c' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('tab', { name: 'a' })).toHaveFocus()
  })

  it('Tab 은 탭 목록을 한 번에 지난다', async () => {
    render(<Demo />)
    const user = userEvent.setup()
    await user.tab()
    await user.tab()
    expect(screen.getByRole('tab', { name: 'a' })).not.toHaveFocus()
    expect(screen.getByRole('tab', { name: 'b' }).tabIndex).toBe(-1)
  })
})
