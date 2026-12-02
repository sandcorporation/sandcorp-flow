#!/usr/bin/env bash
# 이 체크아웃의 compose 프로젝트로 docker compose 를 부른다(#386).
#   bash scripts/dc.sh test run --rm e2e
#   bash scripts/dc.sh test down -v
#   bash scripts/dc.sh dev run --rm --no-deps admin sh -c "npm run test:run"
set -euo pipefail
case "${1:-}" in
  test|dev) kind="$1"; shift ;;
  *) echo "사용법: bash scripts/dc.sh <test|dev> <docker compose 인자...>" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
. scripts/compose-project.sh
flow_compose_env "$kind"
# dev 에서 컨테이너를 띄우는 명령 앞에는 공용 store 의 node_modules 트리(#520)·마운트 소유(#451)를 맞춘다. 다른 서비스만 부를 때도 한 번 도는 일회용이다.
if [ "$kind" = dev ]; then
  case "${1:-}" in run|up|start|create|exec|restart) flow_dev_prepare ;; esac
fi
flow_compose_files "$kind"
MSYS_NO_PATHCONV=1 exec docker compose "${FLOW_COMPOSE_FILES[@]}" "$@"
