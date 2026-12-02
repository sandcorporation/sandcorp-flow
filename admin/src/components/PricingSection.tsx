import { Card, CardContent } from '@/components/ui/card'
import { PRICING_ROWS } from '../lib/pricing'
import InfoTip from './InfoTip'

// 요금(#41·#551): 결제는 다음 판(ADR-0026). 지금 정책을 라벨·값으로 보인다. 이 조직의 남은 무료 대화는 머리 띠가 이미 보이므로 여기서 되풀이하지 않는다(#578).
export default function PricingSection() {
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
    </div>
  )
}
