#!/usr/bin/env bash
# scripts/ci/plan.sh 사례 시험(#694)
cd "$(dirname "$0")/../.."
fail=0
check() { # 이름 이벤트 초안 기대(docs_only,vitest,backend,full) 파일들…
  local name="$1" ev="$2" draft="$3" want="$4"; shift 4
  local got; got="$(printf '%s\n' "$@" | EVENT="$ev" DRAFT="$draft" bash scripts/ci/plan.sh - | head -4 | cut -d= -f2 | paste -sd, -)"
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

# 백엔드 시험 고르기(#712, backend_select.py): 한 앱 → 일부, core 등 → 전체
tests_of() { printf '%s\n' "$@" | EVENT=pull_request DRAFT=false bash scripts/ci/plan.sh - | sed -n 's/^backend_tests=//p'; }
partial() { # 이름 "있어야 할 앱들" "없어야 할 앱들" 파일들…
  local name="$1" has="$2" hasnot="$3"; shift 3
  local got=" $(tests_of "$@") " ok=1 a
  case "$got" in " tests/shared "*) ;; *) ok=0 ;; esac
  for a in $has; do case "$got" in *" tests/by_app/$a "*) ;; *) ok=0 ;; esac; done
  for a in $hasnot; do case "$got" in *" tests/by_app/$a "*) ok=0 ;; esac; done
  [ "$ok" = 1 ] && echo "ok   $name" || { echo "FAIL $name:$got"; fail=1; }
}
full() { local name="$1"; shift; local got; got="$(tests_of "$@")"
  [ "$got" = tests/ ] && echo "ok   $name" || { echo "FAIL $name: $got"; fail=1; }; }
partial 'usage 앱만'          'usage agent flows' 'chat events memory' backend/apps/usage/pricing.py
partial 'mcp 앱만'            'mcp' 'chat flows tenants'            backend/apps/mcp/views.py admin/src/a.ts docs/a.md
partial '두 앱은 합'          'mcp usage' ''                         backend/apps/mcp/views.py backend/apps/usage/api.py
partial '앱 시험만'           'memory' 'chat usage'                  backend/tests/by_app/memory/test_memory.py
full 'core'                   backend/apps/core/retry.py
full 'core 가 섞이면'         backend/apps/mcp/views.py backend/apps/core/retry.py
full '설정'                   backend/config/settings/base.py
full 'conftest'               backend/tests/conftest.py
full '공용 도우미'            backend/tests/utils.py
full '공용 시험'              backend/tests/shared/test_safe_http.py
full '의존성'                 backend/requirements.txt
full '마이그레이션'           backend/apps/chat/migrations/0001_initial.py
full 'compose'                backend/apps/chat/api.py docker-compose.test.yml
full '화면만'                 admin/src/a.ts
got="$(echo backend/apps/mcp/views.py | EVENT=push bash scripts/ci/plan.sh - | sed -n 's/^backend_tests=//p')"
[ "$got" = tests/ ] && echo 'ok   release 는 늘 전체 시험' || { echo "FAIL release: $got"; fail=1; }
python3 scripts/ci/backend_select.py --check && echo 'ok   시험 배치' || { echo 'FAIL 시험 배치'; fail=1; }
exit $fail
