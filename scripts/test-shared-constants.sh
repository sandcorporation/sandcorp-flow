#!/usr/bin/env bash
# admin 과 widget 은 따로 빌드돼 코드를 나눠 쓸 수 없다. 두 쪽이 같은 말을 해야 하는 상수의 줄이 같은지 본다(#470).
# docker 없이 1초 안에 끝난다. 상수 하나를 더하면 아래 CHECKS 에 「이름 admin파일 widget파일」을 더한다.
set -euo pipefail
cd "$(dirname "$0")/.."
CHECKS=(
  "SERVICE_FEE admin/src/lib/pricing.ts widget/src/landing/pricing.ts"
  "TEST_CHAT_DEDUCT_TIP admin/src/lib/pricing.ts widget/src/landing/pricing.ts"
  "PRICING_ROWS admin/src/lib/pricing.ts widget/src/landing/pricing.ts"
  "TRY_TURNS admin/src/lib/pricing.ts widget/src/landing/pricing.ts"
  "TRIAL_TURNS admin/src/lib/pricing.ts widget/src/landing/pricing.ts"
)
# 화면 상수 = 서버 설정 기본값(#510): 「상수이름 서버설정이름」. 서버가 `NAME = int(os.environ.get("NAME", "숫자"))` 꼴이다.
BACKEND=(
  "TRY_TURNS TRY_SESSION_TURNS"
  "TRIAL_TURNS TRIAL_TURNS"
)
# 사슬 경계 때문에 export 로 빼지 않고 세 파일에 따로 둔 같은 말(#526): 「파일:상수이름」 셋이 같은 문자열이어야 한다.
# 사람 넘김 안내 — 위젯(손님 화면)·상담 콘솔(손님에게 가는 안내)·시험 대화가 같은 말을 한다.
SAME_TEXT=(
  "widget/src/components/ChatWidget.tsx:WAITING_NOTICE admin/src/components/HitlTab.tsx:VISITOR_HANDOFF_NOTICE"
  "admin/src/components/HitlTab.tsx:VISITOR_HANDOFF_NOTICE admin/src/components/TestPanel.tsx:HANDOFF_VISITOR_NOTICE"
)
text_of() {  # 파일:상수이름 → 그 상수의 작은따옴표 문자열(없으면 빈 줄)
  sed -nE "s/^(export )?const ${2} = '(.*)'[[:space:]]*(\/\/.*)?$/\2/p" "$1" | head -n 1
}
rc=0
for c in "${SAME_TEXT[@]}"; do
  read -r x y <<<"$c"
  tx="$(text_of "${x%%:*}" "${x##*:}")"; ty="$(text_of "${y%%:*}" "${y##*:}")"
  if [ -z "$tx" ] || [ "$tx" != "$ty" ]; then
    echo "✗ 같은 말이어야 하는 문자열이 다르거나 없다:" >&2
    echo "  $x: $tx" >&2
    echo "  $y: $ty" >&2
    rc=1
  fi
done
for c in "${CHECKS[@]}"; do
  read -r name a b <<<"$c"
  la="$(grep -E "^export const $name(: [^=]+)? = " "$a" || true)"
  lb="$(grep -E "^export const $name(: [^=]+)? = " "$b" || true)"
  if [ -z "$la" ] || [ "$la" != "$lb" ]; then
    echo "✗ $name 이 두 파일에서 다르거나 없다:" >&2
    echo "  $a: $la" >&2
    echo "  $b: $lb" >&2
    rc=1
  fi
done
for c in "${BACKEND[@]}"; do
  read -r name setting <<<"$c"
  front="$(grep -E "^export const $name(: [^=]+)? = " widget/src/landing/pricing.ts | sed -E 's/.*= *([0-9]+).*/\1/' || true)"
  back="$(grep -E "^$setting = int\(os\.environ\.get\(\"$setting\", \"[0-9]+\"\)\)" backend/config/settings/base.py | sed -E 's/.*, *"([0-9]+)".*/\1/' || true)"
  if [ -z "$front" ] || [ "$front" != "$back" ]; then
    echo "✗ $name($front) 이 서버 설정 $setting 기본값($back)과 다르거나 없다" >&2
    rc=1
  fi
done
[ "$rc" = 0 ] && echo "✓ 공유 상수 일치(${#CHECKS[@]}건·같은 말 ${#SAME_TEXT[@]}쌍·서버 설정 ${#BACKEND[@]}건)"
exit "$rc"
