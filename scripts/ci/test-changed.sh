#!/usr/bin/env bash
# scripts/ci/changed.sh 사례 시험(#691)
cd "$(dirname "$0")/../.."
fail=0
check() { # 이름 기대 파일들…
  local name="$1" want="$2"; shift 2
  local got; got="$(printf '%s\n' "$@" | bash scripts/ci/changed.sh -)"
  [ "$got" = "$want" ] && echo "ok   $name" || { echo "FAIL $name: $got != $want"; fail=1; }
}
check '문서만'               true  README.md docs/deployment.md docs/adr/0001-x.md CONTEXT.md
check '문서+코드'            false docs/deployment.md backend/apps/x.py
check '이미지에 들어가는 md' false backend/README.md
check 'workflow'             false .github/workflows/pr-check.yml
check 'docs 의 html'         false docs/design/sandcorp-agents.html
check '.scratch 이슈'        true  .scratch/f/issue-1.md
check '잠금 파일'            false admin/package-lock.json
check '바뀐 것 없음'         false
exit $fail
