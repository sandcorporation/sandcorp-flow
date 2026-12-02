import { useEffect, useState } from 'react'
import { getTrial, type TrialState } from '../api'
import { Card, CardContent } from '@/components/ui/card'
import { PRICING_ROWS, REMAINING_FREE_LABEL, TEST_CHAT_DEDUCT_TIP } from '../lib/pricing'
import InfoTip from './InfoTip'

const STATE_TEXT: Record<TrialState, (r: number, l: number) => string> = {
  trial: (r, l) => `플랫폼 체험 중 — ${REMAINING_FREE_LABEL} ${r}/${l}번`,
  exhausted: () => '체험 한도를 다 썼습니다 — AI 모델 키를 넣으면 다시 답합니다',
  unavailable: () => '플랫폼 체험이 준비되지 않았습니다 — AI 모델 키를 넣으면 바로 씁니다',
  byok: () => '내 AI 모델 키로 쓰는 중 — 대화 수 한도 없음',
  platform_default: () => '개발 환경 기본 제공자로 쓰는 중',
}

// 요금(#41·#551): 결제는 다음 판(ADR-0026). 지금 정책을 라벨·값으로 보이고 이 조직의 상태를 붙인다.
export default function PricingSection() {
  const [status, setStatus] = useState('')
  const [counted, setCounted] = useState(false) // 무료 몫을 세는 중인 조직에만 차감 툴팁

  useEffect(() => {
    getTrial()
      .then((t) => { setStatus(STATE_TEXT[t.state]?.(t.remaining, t.limit) ?? ''); setCounted(t.state === 'trial') })
      .catch(() => setStatus(''))
  }, [])

  return (
    <div className="space-y-4 break-keep" data-testid="pricing-section">
      <Card>
        <CardContent className="p-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            {PRICING_ROWS.map((row) => (
              <div key={row.label} className="contents">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="font-medium">{row.value}{row.tip && <>{' '}<InfoTip label={`${row.label} 차감 안내`}>{row.tip}</InfoTip></>}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      {status && (
        <p className="text-sm text-muted-foreground">
          <span data-testid="pricing-trial-status">이 조직: {status}</span>
          {counted && <>{' '}<InfoTip label="남은 무료 대화 차감 안내">{TEST_CHAT_DEDUCT_TIP}</InfoTip></>}
        </p>
      )}
    </div>
  )
}
