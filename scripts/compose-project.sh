# shellcheck shell=bash
# 체크아웃(워크트리)마다 다른 compose 프로젝트 이름(#386). source 해서 쓴다.
#   flow_compose_env <test|dev>  → COMPOSE_PROJECT_NAME(= sandcorp-flow-<kind>-<저장소 최상위 경로의 cksum>)을 export.
# 셸이나 .env 에 COMPOSE_PROJECT_NAME 이 있으면 그것을 쓴다. test 는 e2e backend 이미지 이름도 프로젝트를 따른다(E2E_BACKEND_IMAGE 로 덮음).
# compose 파일의 name: 은 이 스크립트를 거치지 않은 `docker compose` 의 기본값으로 남는다.
FLOW_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"

flow_compose_env() {
  if [ -z "${COMPOSE_PROJECT_NAME:-}" ]; then
    # .env 의 값은 compose 가 읽는다 — 셸 환경변수로 덮지 않는다
    if grep -qs '^COMPOSE_PROJECT_NAME=' "$FLOW_ROOT/.env"; then return 0; fi
    local hash
    hash="$(printf '%s' "$FLOW_ROOT" | cksum | cut -d' ' -f1)"
    export COMPOSE_PROJECT_NAME="sandcorp-flow-$1-$hash"
  fi
  if [ "$1" = test ]; then
    export E2E_BACKEND_IMAGE="${E2E_BACKEND_IMAGE:-$COMPOSE_PROJECT_NAME-backend-e2e:local}"
  fi
}
