#!/usr/bin/env bash
# 이 체크아웃의 compose 프로젝트로 docker compose 를 부른다(#386).
#   bash scripts/dc.sh test run --rm e2e
#   bash scripts/dc.sh test down -v
#   bash scripts/dc.sh dev run --rm --no-deps admin sh -c "npm install && npm run test:run"
set -euo pipefail
case "${1:-}" in
  test|dev) kind="$1"; shift ;;
  *) echo "사용법: bash scripts/dc.sh <test|dev> <docker compose 인자...>" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
. scripts/compose-project.sh
flow_compose_env "$kind"
MSYS_NO_PATHCONV=1 exec docker compose -f "docker-compose.$kind.yml" "$@"
