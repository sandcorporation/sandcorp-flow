#!/usr/bin/env bash
# Guard Flow against reintroducing Jenkins CI, PR, or image-build paths.
set -euo pipefail
cd "$(dirname "$0")/../.."

grep -Fq "deployFrom: 'production'" Jenkinsfile
grep -Fq "imageWaitHint:" Jenkinsfile
! grep -Eq 'dockerfile:|context:|cache:|sourceUrl:|builder:|buildSsh:|check:' Jenkinsfile
! grep -Eq 'BUILD_ON|BUILDER|MAC_WAIT_SECONDS|dockerfile:|context:|cache:|sourceUrl:|builder:|buildSsh:|check:' Jenkinsfile
test ! -e Jenkinsfile.pr
test ! -e docs/ops/jenkins-sandcorp-flow-pr.config.xml
grep -Fq '<name>*/production</name>' docs/ops/jenkins-sandcorp-flow.config.xml
grep -Fq 'runs-on: ubuntu-24.04-arm' .github/workflows/image.yml
! grep -Eq 'runs-on:.*(self-hosted|macos)' .github/workflows/*.yml
! grep -Eq 'SANDCORP_BUILT_ON=home|on_home|건너뜀\(home' scripts/ci/check.sh

# 재사용 워크플로(pr-check.yml)의 잡 권한은 부른 쪽(release.yml check 잡)보다 넓을 수 없다 — 넓으면 main push 에서
# 워크플로가 시작부터 실패한다(#522). pr-check 가 요구하는 모든 권한 ⊆ release check 잡 권한.
# 권한 블록의 `키: read|write` 줄을 모은다. 인자: 파일 [잡이름 — 없으면 파일 전체].
workflow_permissions() {
  awk -v job="${2:-}" '
    job != "" && /^  [A-Za-z0-9_-]+:/ { injob = ($0 ~ "^  " job ":"); inperm = 0; next }
    job != "" && !injob { next }
    /^[[:space:]]*permissions:[[:space:]]*(#.*)?$/ { match($0, /^[[:space:]]*/); base = RLENGTH; inperm = 1; next }
    inperm {
      if ($0 ~ /^[[:space:]]*(#.*)?$/) next
      match($0, /^[[:space:]]*/)
      if (RLENGTH <= base) { inperm = 0; next }
      if (match($0, /[A-Za-z-]+:[[:space:]]*(read|write|none)/)) {
        line = substr($0, RSTART, RLENGTH); gsub(/[[:space:]]/, "", line); print line
      }
    }
  ' "$1"
}
# 요구 목록(stdin 줄 `키:수준`)이 허용 목록(둘째 인자, 줄 문자열)에 모두 들어 있는지. write 는 read 를 포함한다.
permissions_subset() {
  local granted="$1" need key level
  while IFS= read -r need; do
    [ -n "$need" ] || continue
    key="${need%%:*}"; level="${need##*:}"
    [ "$level" = none ] && continue
    printf '%s\n' "$granted" | grep -Fxq "$key:$level" && continue
    [ "$level" = read ] && printf '%s\n' "$granted" | grep -Fxq "$key:write" && continue
    echo "release.yml check 잡에 없는 권한: $need" >&2
    return 1
  done
}
needed="$(workflow_permissions .github/workflows/pr-check.yml | sort -u)"
test -n "$needed"  # 파서가 아무것도 못 읽으면 검사가 빈 껍데기가 된다
printf '%s\n' "$needed" | grep -Fxq 'issues:read'
permissions_subset "$(workflow_permissions .github/workflows/release.yml check)" <<<"$needed"
permissions_subset "$(workflow_permissions .github/workflows/release.yml image)" <<<"$(workflow_permissions .github/workflows/image.yml | sort -u)"
# 시험: 필요한 권한이 빠진 release 사본은 실패해야 한다(RED)
bad="$(workflow_permissions .github/workflows/release.yml check | grep -Fvx 'issues:read' || true)"
! permissions_subset "$bad" <<<"$needed" 2>/dev/null

echo 'Actions-only CI/image build and deploy-only Jenkins contract OK'
