#!/usr/bin/env bash
# 느린 실행기에서 갓 뜬 색인 작업자(worker-e2e)의 첫 색인을 흉내 낸다(#453) — chunk-inspector 시험이 이 첫 색인에 걸려 3초 한도에서 떨어졌다.
# 작업자를 CPU <개수>개(기본 1)로 묶고 작업자가 준비된 직후 그 spec 을 돈다. 시험마다 스택을 새로 띄운다(down -v).
#   bash scripts/repro-cold-worker.sh [CPU개수] [spec]
# 고치기 전(작업자가 langchain_openai 를 자식마다 처음 불러 오는 때) 이 시험은 "Expected: ready / Received: processing" 으로 떨어졌고,
# 고친 뒤(docker-compose.test.yml 의 worker-e2e -I)에는 통과한다. 첫 색인 시간은 끝에 찍힌다(고치기 전 6.7~7.5초, 뒤 0.8~1.0초).
set -uo pipefail
cd "$(dirname "$0")/.."
cpus="${1:-1}"; spec="${2:-chunk-inspector.spec.js}"
D=(bash scripts/dc.sh test)
trap '"${D[@]}" down -v >/dev/null 2>&1' EXIT  # 실패·Ctrl-C 에도 스택을 남기지 않는다(#521)
trap 'exit 130' INT TERM
"${D[@]}" down -v >/dev/null 2>&1
"${D[@]}" up -d --wait worker-e2e chat-worker-e2e events-e2e nginx-e2e admin-e2e widget-e2e >/dev/null || exit 1  # worker-e2e 는 healthy(준비됨)까지
docker update --cpus "$cpus" "$("${D[@]}" ps -q worker-e2e)" >/dev/null
"${D[@]}" run --rm e2e npx playwright test "$spec" --reporter=list; rc=$?
echo "== 작업자 색인 작업 시간(초) — 첫 색인은 자식마다 한 번 더 걸린다"
"${D[@]}" logs --no-color worker-e2e 2>&1 | sed -nE 's/.*succeeded in ([0-9.]+)s.*/\1/p' | tr '\n' ' '; echo
exit "$rc"
