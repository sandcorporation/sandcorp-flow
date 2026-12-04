#!/usr/bin/env bash
# scripts/ci/verdict.sh 사례 시험(#694)
cd "$(dirname "$0")/../.."
fail=0
t() { # 이름 기대종료 인자…
  local name="$1" want="$2"; shift 2
  bash scripts/ci/verdict.sh "$@" >/dev/null 2>&1; local got=$?
  [ "$got" = "$want" ] && echo "ok   $name" || { echo "FAIL $name: $got != $want"; fail=1; }
}
t '전부 성공'               0 a=success:run b=success:run
t '계획대로 건너뜀'         0 a=success:run b=skipped:skip
t '실패'                    1 a=success:run b=failure:run
t '취소는 통과가 아님'      1 a=success:run b=cancelled:run
t '돌아야 하는데 건너뜀'    1 a=success:run b=skipped:run
t '건너뛰어야 하는데 성공'  1 a=success:run b=success:skip
t '빈 입력'                 1
exit $fail
