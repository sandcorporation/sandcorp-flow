#!/usr/bin/env bash
# scripts/ci/plan.sh 사례 시험(#694)
cd "$(dirname "$0")/../.."
fail=0
check() { # 이름 이벤트 초안 기대(docs_only,vitest,backend,full) 파일들…
  local name="$1" ev="$2" draft="$3" want="$4"; shift 4
  local got; got="$(printf '%s\n' "$@" | EVENT="$ev" DRAFT="$draft" bash scripts/ci/plan.sh - | cut -d= -f2 | paste -sd, -)"
  [ "$got" = "$want" ] && echo "ok   $name" || { echo "FAIL $name: $got != $want"; fail=1; }
}
check 'ready 전체'            pull_request false false,true,true,true  backend/a.py admin/b.ts
check '초안 백엔드만'         pull_request true  false,false,true,false backend/a.py
check '초안 admin 만'         pull_request true  false,true,false,false admin/src/a.ts
check '초안 widget+backend'   pull_request true  false,true,true,false  widget/a.ts fake_llm/x.py
check '초안 e2e 만'           pull_request true  false,false,false,false e2e/tests/a.spec.js
check '초안 workflow 는 둘 다' pull_request true false,true,true,false .github/workflows/pr-check.yml
check '초안 compose 는 둘 다' pull_request true  false,true,true,false docker-compose.test.yml
check '초안 문서만'           pull_request true  true,false,false,false docs/deployment.md
check 'ready 문서만'          pull_request false true,false,false,false README.md
check 'release 는 전체'       push         false false,true,true,true  README.md
check 'workflow_call 초안값 무시' workflow_call true false,true,true,true backend/a.py
exit $fail
