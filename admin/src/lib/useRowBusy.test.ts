import { act, renderHook } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { deferred } from '../deferred'
import { useRowBusy } from './useRowBusy'

describe('useRowBusy (#417)', () => {
  it('렌더 전에 같은 행의 동작이 겹쳐 오면 둘째는 보내지 않고, 다른 행은 보낸다', async () => {
    const { result } = renderHook(() => useRowBusy())
    const first = deferred()
    const second = vi.fn(async () => {})
    const other = vi.fn(async () => {})
    let running!: Promise<void>
    await act(async () => {
      running = result.current.runRow('a', () => first.promise)
      await result.current.runRow('a', second)
      await result.current.runRow('b', other)
    })
    expect(second).not.toHaveBeenCalled()
    expect(other).toHaveBeenCalledOnce()
    expect(result.current.isRowBusy('a')).toBe(true)

    await act(async () => { first.resolve(); await running })
    expect(result.current.isRowBusy('a')).toBe(false)
  })
})
