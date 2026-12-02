# shellcheck shell=bash
# 체크아웃(워크트리)마다 다른 compose 프로젝트 이름(#386). source 해서 쓴다.
#   flow_compose_env <test|dev>  → COMPOSE_PROJECT_NAME(= sandcorp-flow-<kind>-<저장소 최상위 경로의 cksum>)을 export. dev 는 UID·GID 도 export(#451).
# 셸이나 .env 에 COMPOSE_PROJECT_NAME 이 있으면 그것을 쓴다. test 는 e2e backend 이미지 이름도 프로젝트를 따른다(E2E_BACKEND_IMAGE 로 덮음).
# compose 파일의 name: 은 이 스크립트를 거치지 않은 `docker compose` 의 기본값으로 남는다.
FLOW_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# 기계 공용 의존성 store(#520) — dev 의 admin·widget node_modules 를 워크트리마다 새로 받지 않고 한 트리를 마운트한다
. "$(dirname "${BASH_SOURCE[0]}")/dep-store.sh"

# flow_compose_files <test|dev> → FLOW_COMPOSE_FILES. dev 는 docker-compose.yml 위에 겹친다(include 가 아니라 -f 두 개 — compose v2.33 도 받는다).
flow_compose_files() {
  case "$1" in
    dev) FLOW_COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.dev.yml) ;;
    *) FLOW_COMPOSE_FILES=(-f "docker-compose.$1.yml") ;;
  esac
}

flow_compose_env() {
  # dev 의 admin·widget 컨테이너가 호스트 사용자로 돈다(#451) — 맥 bash 는 UID 를 내보내지 않고 GID 는 없다.
  # 이미 값이 있으면(셸 설정·CI) 그대로 둔다.
  if [ "$1" = dev ]; then
    [ -n "${UID:-}" ] || UID="$(id -u)"   # bash·zsh 에서 UID 는 읽기 전용이라 값이 있으면 건드리지 않고 export 만
    [ -n "${GID:-}" ] || GID="$(id -g)"
    export UID GID
  fi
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

# dev 의 admin·widget 을 띄우기 전 호출(#451·#520) — 공용 store 에 node_modules 트리를 준비하고(잠금 파일이 처음이면 설치,
# 아니면 건너뜀) 마운트 소유를 호스트 사용자로 맞춘다. 호스트의 node_modules 자리(마운트 지점)는 사용자가 먼저 만들어 둔다(없으면 docker 가 root 소유로 만든다).
# 호출하는 쪽이 flow_compose_env dev 를 먼저 불렀고 저장소 최상위에 있어야 한다.
flow_dev_prepare() {
  mkdir -p admin/node_modules widget/node_modules
  flow_dep_prepare || return 1
  flow_compose_files dev
  MSYS_NO_PATHCONV=1 docker compose "${FLOW_COMPOSE_FILES[@]}" run --rm --no-deps node-init >/dev/null
}
