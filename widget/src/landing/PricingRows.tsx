import { PRICING_ROWS } from './pricing'

// 요금 라벨·값(#551). 차감 안내는 ⓘ — details 라 키보드·터치·낭독기가 모두 연다(title 속성은 터치가 못 본다).
export default function PricingRows() {
  return (
    <dl className="pricing-rows">
      {PRICING_ROWS.map(row => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>
            {row.value}
            {row.tip && (
              <details className="tip">
                <summary aria-label={`${row.label} 차감 안내`}>ⓘ</summary>
                <span>{row.tip}</span>
              </details>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}
