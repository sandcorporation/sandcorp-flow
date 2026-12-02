import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import CreatedNotice from './CreatedNotice'

describe('CreatedNotice(#544)', () => {
  it('「조직을 만들었어요」를 알리고, 본문에 h1 이 이미 있으면 거기로 초점이 간다', async () => {
    render(<main id="main-content" tabIndex={-1}><h1>흐름</h1><CreatedNotice onClose={() => {}} /></main>)
    expect(screen.getByRole('status')).toHaveTextContent('조직을 만들었어요')
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: '흐름' })).toHaveFocus())
  })

  it('제목이 늦게 그려져도(화면 전환 뒤) 그려지는 순간 초점이 간다', async () => {
    function Late() {
      return <main id="main-content" tabIndex={-1}><div id="slot" /><CreatedNotice onClose={() => {}} /></main>
    }
    render(<Late />)
    const h1 = document.createElement('h1')
    h1.textContent = '흐름'
    document.getElementById('slot')!.appendChild(h1)
    await waitFor(() => expect(h1).toHaveFocus())
  })
})
