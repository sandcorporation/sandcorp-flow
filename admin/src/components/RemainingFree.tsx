import { useEffect, useState } from 'react'
import type { TrialState } from '../api'
import { appsTenantsApiGetTrial } from '../generated/endpoints/tenant/tenant'
import { REMAINING_FREE_LABEL, TEST_CHAT_DEDUCT_TIP } from '../lib/pricing'
import InfoTip from './InfoTip'
import { TRIAL_CHANGED } from './TrialBanner'

/** 「남은 무료 대화 N번」 값(#551) — 플랫폼 무료 몫을 쓰는 조직(체험 중·다 씀)에만. 시험 대화가 끝나면 다시 읽는다. */
export default function RemainingFree({ className = '' }: { className?: string }) {
  const [remaining, setRemaining] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    const load = () => {
      appsTenantsApiGetTrial()
        .then((r) => {
          const t = r.data as { state?: TrialState; remaining?: number }
          if (alive) setRemaining((t.state === 'trial' || t.state === 'exhausted') && typeof t.remaining === 'number' ? t.remaining : null)
        })
        .catch(() => { if (alive) setRemaining(null) }) // failure-ok: 값을 못 읽으면 칸을 두지 않는다
    }
    load()
    window.addEventListener(TRIAL_CHANGED, load)
    return () => { alive = false; window.removeEventListener(TRIAL_CHANGED, load) }
  }, [])

  if (remaining === null) return null
  return (
    <p data-testid="remaining-free" className={`relative text-sm text-muted-foreground ${className}`}>
      {REMAINING_FREE_LABEL} <strong className="text-ink">{remaining}번</strong>{' '}
      <InfoTip label="시험 대화 차감 안내" className="!static">{/* 말풍선은 줄 왼쪽에서 편다 — 좁은 패널 오른쪽에서 잘리지 않게 */}
        {TEST_CHAT_DEDUCT_TIP}
      </InfoTip>
    </p>
  )
}
