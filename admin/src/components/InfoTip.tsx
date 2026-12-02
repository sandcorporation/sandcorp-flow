import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'

/**
 * 짧은 설명을 가린 채 두는 ⓘ 단추(#543, #540·#545·#541 도 같은 단추를 쓴다).
 * title 속성은 키보드·터치·낭독기가 못 보므로 쓰지 않는다 — 단추는 초점을 받고(aria-describedby 로 설명이 읽힌다),
 * 눌러서(터치)·초점·마우스 올림으로 말풍선이 보인다. Esc 로 닫는다.
 */
export default function InfoTip({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  const id = useId()
  const [pinned, setPinned] = useState(false) // 눌러서 연 것
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const open = pinned || hover || focus

  // 바깥을 누르면 눌러서 연 말풍선을 닫는다(터치).
  useEffect(() => {
    if (!pinned) return
    const away = (e: Event) => { if (!rootRef.current?.contains(e.target as Node)) setPinned(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [pinned])

  return (
    <span ref={rootRef} className={`relative inline-flex align-middle ${className}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button type="button" aria-label={label} aria-describedby={id} aria-expanded={open}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setPinned((p) => !p)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setPinned(false); setHover(false) } }}>
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {/* 닫혀 있어도(hidden) 설명은 DOM 에 있어 aria-describedby 가 단추의 설명으로 읽는다. sr-only 가 아니라 hidden 인 것은 390폭 가로 넘침 검사가 1px 로 잘린 글을 넘침으로 읽지 않게 하려는 것(#467 과 같다) */}
      <span id={id} role="tooltip" data-open={open || undefined} hidden={!open}
        className="absolute left-0 top-full z-30 mt-1 w-max max-w-[min(18rem,calc(100vw-2rem))] border border-line-soft bg-raised p-2 text-xs font-normal text-ink shadow-md">
        {children}
      </span>
    </span>
  )
}
