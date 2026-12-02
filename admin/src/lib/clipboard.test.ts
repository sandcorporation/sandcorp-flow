import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

// 클립보드 경계만 대역이다(브라우저 API). 권한 대기가 끝나지 않는 경우를 짧은 한도로 본다(#578).
const setClipboard = (writeText?: (t: string) => Promise<void>) => {
  Object.defineProperty(navigator, 'clipboard', { value: writeText ? { writeText } : undefined, configurable: true })
}
const setExec = (impl?: (cmd: string) => boolean) => {
  Object.defineProperty(document, 'execCommand', { value: impl, configurable: true, writable: true })
}
afterEach(() => { setClipboard(undefined); setExec(undefined) })

describe('copyText', () => {
  it('클립보드에 쓰면 true', async () => {
    const writeText = vi.fn(async () => {})
    setClipboard(writeText)
    expect(await copyText('코드')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('코드')
  })

  it('권한 대기가 끝나지 않으면 한도 뒤 execCommand 로 한 번 더 하고, 그것도 안 되면 false', async () => {
    setClipboard(() => new Promise<void>(() => {}))
    const exec = vi.fn(() => false)
    setExec(exec)
    expect(await copyText('코드', 20)).toBe(false)
    expect(exec).toHaveBeenCalledWith('copy')
  })

  it('권한 대기가 끝나지 않아도 execCommand 가 되면 true', async () => {
    setClipboard(() => new Promise<void>(() => {}))
    setExec(() => true)
    expect(await copyText('코드', 20)).toBe(true)
  })

  it('거부(reject)되면 execCommand 로 간다', async () => {
    setClipboard(async () => { throw new Error('denied') })
    setExec(() => true)
    expect(await copyText('코드')).toBe(true)
  })

  it('http 주소(navigator.clipboard 없음)에서도 execCommand 가 되면 true, 아니면 false', async () => {
    setClipboard(undefined)
    setExec(() => true)
    expect(await copyText('코드')).toBe(true)
    setExec(undefined)
    expect(await copyText('코드')).toBe(false)
  })
})
