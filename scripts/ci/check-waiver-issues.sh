#!/usr/bin/env bash
# 미뤄 둔 면제가 기대는 이슈가 아직 열려 있는지 본다(#515, #479 (d)). 닫힌 번호가 하나라도 있으면 실패한다 —
# 이슈가 닫혔는데 면제가 남으면(`#409(hold)` 꼴) 조용히 묵는다. PR 검사 ① 단계(check.sh lint)가 부른다.
#
# 번호는 두 곳에서 모은다: admin/src 의 `// failure-ok: … #번호`·`/* failure-ok: … #번호 */` 주석(시험 파일 제외 — 예시 문자열이 든다), admin/src/failureSource.test.ts 의 DEFERRED_WAIVERS 목록.
# 번호가 없으면 gh 를 부르지 않고 통과한다. 번호가 있는데 gh 가 없으면 WAIVER_ISSUES=require(Actions)에서는 실패, 로컬에서는 건너뛴다.
# 시험(scripts/ci/test-check-waiver-issues.sh)은 GH 환경변수로 가짜 gh 를 넘기고 ROOT 로 소스 위치를 바꾼다.
set -uo pipefail
cd "$(dirname "$0")/../.."
root="${ROOT:-.}"
gh_bin="${GH:-gh}"

nums="$( {
  grep -rhE '(//|/\*)[[:space:]]*failure-ok:' "$root/admin/src" --include='*.ts' --include='*.tsx' --exclude='*.test.*' 2>/dev/null | sed -E 's#^.*failure-ok:##' | grep -oE '#[0-9]+' | tr -d '#'
  grep -E 'DEFERRED_WAIVERS[^=]*=' "$root/admin/src/failureSource.test.ts" 2>/dev/null | grep -oE '[0-9]{2,}'
} | sort -un )"

if [ -z "$nums" ]; then echo "✓ 미뤄 둔 면제 없음 — 확인할 이슈 없음"; exit 0; fi

if ! command -v "$gh_bin" >/dev/null 2>&1; then
  if [ "${WAIVER_ISSUES:-}" = require ]; then echo "✗ 면제 이슈($(echo $nums | tr '\n' ' '))를 볼 gh 가 없다" >&2; exit 1; fi
  echo "- gh 가 없어 면제 이슈 확인을 건너뜀: $(echo $nums | tr '\n' ' ')"; exit 0
fi

rc=0
for n in $nums; do
  state="$("$gh_bin" issue view "$n" --json state --jq .state 2>/dev/null || true)"
  case "$state" in
    OPEN) echo "ok   #$n 열려 있음" ;;
    CLOSED) echo "✗ #$n 는 닫혔는데 면제가 남아 있다 — failure-ok 주석(과 DEFERRED_WAIVERS)을 고치고 면제를 거둔다" >&2; rc=1 ;;
    *) echo "✗ #$n 의 상태를 못 읽었다(없는 번호이거나 gh 인증 실패)" >&2; rc=1 ;;
  esac
done
exit "$rc"
