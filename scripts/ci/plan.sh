#!/usr/bin/env bash
# PR 검사 계획(#694): 어느 잡을 돌릴지 key=value 줄로 낸다. 정의는 이 파일과 changed.sh 두 곳뿐.
#   EVENT=<이벤트> DRAFT=<true|false> bash scripts/ci/plan.sh <기준> <머리>
#   ... | EVENT=pull_request DRAFT=true bash scripts/ci/plan.sh -     # 파일 목록(줄마다 하나)을 표준입력으로
# 출력: docs_only · vitest · backend · full (잡 수준 if 가 읽는다) · backend_tests(pytest 대상, backend_select.py #712)
#   - PR 이 아니면(push main·workflow_dispatch·workflow_call) 전부 true — release 는 늘 전체.
#   - 문서만 바뀐 PR 이면(changed.sh) 전부 false.
#   - 초안(draft) PR 은 가벼운 칸만: lint·split-lint(늘)·바뀐 앱의 시험(vitest=admin·widget, backend=backend·fake_llm).
#     nginx·migrate·openapi·e2e·vite build 는 ready_for_review 에서 돈다(full=false).
#   - 그 밖의 경로(루트·scripts·.github·nginx·compose 등)는 어느 앱이 읽는지 몰라 두 앱 시험을 다 돌린다.
set -euo pipefail

if [ "${1:-}" = - ]; then
  files="$(cat)"
else
  files="$(git diff --name-only "$1" "$2")"
fi

# PR 이 아니면(release) 시험은 늘 전체, PR 은 바뀐 앱만 고른다.
tests=tests/
if [ "${EVENT:-}" = pull_request ]; then tests="$(printf '%s\n' "$files" | python3 "$(dirname "$0")/backend_select.py")"; fi

emit() { echo "docs_only=$1"; echo "vitest=$2"; echo "backend=$3"; echo "full=$4"; echo "backend_tests=$tests"; }

if [ "${EVENT:-}" != pull_request ]; then emit false true true true; exit 0; fi
if [ "$(printf '%s\n' "$files" | bash "$(dirname "$0")/changed.sh" -)" = true ]; then emit true false false false; exit 0; fi
if [ "${DRAFT:-}" != true ]; then emit false true true true; exit 0; fi

vitest=false; backend=false
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in
    backend/*|fake_llm/*) backend=true ;;
    admin/*|widget/*) vitest=true ;;
    e2e/*) ;;  # 화면 시험 파일은 e2e 잡(ready 에서)만 읽는다
    *) vitest=true; backend=true ;;
  esac
done <<< "$files"
emit false "$vitest" "$backend" false
