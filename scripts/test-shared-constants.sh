#!/usr/bin/env bash
# admin 과 widget 은 따로 빌드돼 코드를 나눠 쓸 수 없다. 두 쪽이 같은 말을 해야 하는 상수의 줄이 같은지 본다(#470).
# docker 없이 1초 안에 끝난다. 상수 하나를 더하면 아래 CHECKS 에 「이름 admin파일 widget파일」을 더한다.
set -euo pipefail
cd "$(dirname "$0")/.."
CHECKS=(
  "PRICING_NOTICE admin/src/lib/pricing.ts widget/src/landing/pricing.ts"
)
rc=0
for c in "${CHECKS[@]}"; do
  read -r name a b <<<"$c"
  la="$(grep -E "^export const $name = " "$a" || true)"
  lb="$(grep -E "^export const $name = " "$b" || true)"
  if [ -z "$la" ] || [ "$la" != "$lb" ]; then
    echo "✗ $name 이 두 파일에서 다르거나 없다:" >&2
    echo "  $a: $la" >&2
    echo "  $b: $lb" >&2
    rc=1
  fi
done
[ "$rc" = 0 ] && echo "✓ 공유 상수 일치(${#CHECKS[@]}건)"
exit "$rc"
