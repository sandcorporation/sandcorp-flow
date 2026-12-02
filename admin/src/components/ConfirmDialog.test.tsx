import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import { useConfirm } from './ConfirmDialog'

function Harness({ onResult }: { onResult: (ok: boolean) => void }) {
  const { confirm, dialog } = useConfirm()
  return (
    <>
      <button type="button" onClick={async (e) => onResult(await confirm(e.currentTarget, { title: '모래상회 삭제', message: '「모래상회」 조직을 삭제할까요?', confirmLabel: '삭제' }))}>삭제 열기</button>
      <button type="button">다른 단추</button>
      {dialog}
    </>
  )
}

describe('ConfirmDialog(#542)', () => {
  it('열리면 초점은 「취소」, 제목·설명이 대화상자 이름·설명으로 읽힌다', async () => {
    render(<Harness onResult={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: '삭제 열기' }))
    const dialog = await screen.findByRole('alertdialog', { name: '모래상회 삭제' })
    expect(dialog).toHaveAccessibleDescription('「모래상회」 조직을 삭제할까요?')
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus()
  })

  it('Esc·취소는 false 이고 연 단추로 초점이 돌아온다', async () => {
    const onResult = vi.fn()
    render(<Harness onResult={onResult} />)
    const open = screen.getByRole('button', { name: '삭제 열기' })
    await userEvent.click(open)
    await screen.findByRole('alertdialog')
    await userEvent.keyboard('{Escape}')
    expect(onResult).toHaveBeenLastCalledWith(false)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(open).toHaveFocus()

    await userEvent.click(open)
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '취소' }))
    expect(onResult).toHaveBeenLastCalledWith(false)
    expect(open).toHaveFocus()
  })

  it('확인은 true 이고, Tab 은 대화상자 안에서만 돈다', async () => {
    const onResult = vi.fn()
    render(<Harness onResult={onResult} />)
    await userEvent.click(screen.getByRole('button', { name: '삭제 열기' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.tab()
    expect(within(dialog).getByRole('button', { name: '삭제' })).toHaveFocus()
    await userEvent.tab()
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }))
    expect(onResult).toHaveBeenLastCalledWith(true)
  })
})
