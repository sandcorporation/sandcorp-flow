#!/usr/bin/env bash
# 내용 해시 태그 이미지(B8): 같은 입력(빌드 문맥 트리 + compose 파일)이면 다시 굽지 않고 ghcr 에서 받는다.
#
#   pr-images.sh ref  <이름>            ghcr 주소(해시 태그)를 낸다
#   pr-images.sh pull <이름>...          받을 수 있는 것은 받아 검사용 이름(compose 가 쓰는 이름)으로 태그한다.
#                                        못 받은 이름은 `missing=<이름...>` 로 낸다(GITHUB_OUTPUT 에도 쓴다) — 그것만 bake 가 굽는다.
#   pr-images.sh push <이름>...          검사용 이름의 이미지를 해시 태그로 올린다(PR_IMAGES_PUSH=1 일 때만). 배경으로 부른다.
#   pr-images.sh wait                    위 push 가 끝나길 기다린다(PR_IMAGES_WAIT 초, 기본 90). 올리기 실패는 검사를 깨지 않는다.
#
# 해시 = 그 이미지의 빌드 문맥 디렉터리의 git 트리 id + docker-compose.test.yml·docker-compose.ci.yml 의 blob id(이름·구조가 바뀌면 달라진다).
# 이름 → (빌드 문맥, 검사용 이름)은 docker-compose.test.yml 의 build.context 와 같다.
# 인증은 GITHUB_TOKEN 의 packages 권한뿐이다 — 새 secret·PAT 없음. 받기·올리기 실패는 모두 「없음」으로 보고 bake 로 돌아간다.
set -uo pipefail
cd "$(dirname "$0")/../.."

repo="$(printf '%s' "${GITHUB_REPOSITORY:-sandcorporation/sandcorp-flow}" | tr '[:upper:]' '[:lower:]')"
registry="${PR_IMAGES_REGISTRY:-ghcr.io}"
state_dir="${PR_IMAGES_STATE_DIR:-${RUNNER_TEMP:-/tmp}/pr-images}"

context_of() {
  case "$1" in
    test|api-e2e) echo backend ;;
    fake-llm) echo fake_llm ;;
    admin-e2e) echo admin ;;
    widget-e2e) echo widget ;;
    e2e) echo e2e ;;
    e2e-db) echo backend ;;  # 마이그레이션까지 적용해 구운 DB 이미지(A10) — 입력은 hash_of 가 따로 정한다
    *) return 1 ;;
  esac
}
local_of() {
  local img="${FLOW_CHECK_IMG:?FLOW_CHECK_IMG}"
  case "$1" in
    api-e2e) echo "${E2E_BACKEND_IMAGE:-$img-backend-e2e:ci}" ;;
    test|fake-llm|admin-e2e|widget-e2e|e2e|e2e-db) echo "$img-$1:ci" ;;
    *) return 1 ;;
  esac
}
sha() { sha256sum 2>/dev/null || shasum -a 256; }
tree_id() { git rev-parse "HEAD:$1" 2>/dev/null; }
# e2e-db 는 마이그레이션 파일·의존성 목록·db 서비스 정의가 같으면 같은 이미지다(앱 코드가 바뀌어도 그대로) — 기동 때 migrate 가 한 번 더 돌아 모자란 것은 채운다.
hash_of() {
  local ctx; ctx="$(context_of "$1")" || return 1
  if [ "$1" = e2e-db ]; then
    { echo "$1"; git ls-files -s -- 'backend/*migrations/*.py' 'backend/requirements*.txt' backend/Dockerfile docker-compose.test.yml docker-compose.ci.yml docker-compose.ci-e2e-db.yml; } | sha | cut -c1-20
    return
  fi
  { echo "$1"; tree_id "$ctx"; tree_id docker-compose.test.yml; tree_id docker-compose.ci.yml; } | sha | cut -c1-20
}
ref_of() { echo "$registry/$repo/ci-$1:$(hash_of "$1")"; }

emit() { echo "$1=$2"; [ -z "${GITHUB_OUTPUT:-}" ] || echo "$1=$2" >>"$GITHUB_OUTPUT"; }

cmd="${1:-}"; shift || true
case "$cmd" in
  ref) ref_of "$1" ;;
  pull)
    mkdir -p "$state_dir"; rm -f "$state_dir"/hit-*
    for name in "$@"; do
      (
        ref="$(ref_of "$name")" || exit 1
        if docker pull -q "$ref" >/dev/null 2>&1 && docker tag "$ref" "$(local_of "$name")"; then
          echo "hit  $name <- $ref" >&2; : >"$state_dir/hit-$name"
        else
          echo "miss $name ($ref)" >&2
        fi
      ) &
    done
    wait
    missing=""
    for name in "$@"; do [ -e "$state_dir/hit-$name" ] || missing="${missing:+$missing }$name"; done
    bake=""
    for name in $missing; do [ "$name" = e2e-db ] || bake="${bake:+$bake }$name"; done
    emit missing "$bake"          # bake 가 구울 것(이미지 이름 = bake 대상)
    emit missing_all "$missing"   # 올릴 것(e2e-db 포함)
    # docker/bake-action 의 targets 는 줄바꿈으로 나눈다(공백으로 이으면 이름 하나로 읽는다)
    if [ -n "${GITHUB_OUTPUT:-}" ]; then
      { echo "targets<<PR_IMAGES_EOF"; for name in $bake; do echo "$name"; done; echo "PR_IMAGES_EOF"; } >>"$GITHUB_OUTPUT"
    fi
    ;;
  push)
    [ "${PR_IMAGES_PUSH:-}" = 1 ] || { echo "올리기 끔(포크 PR 등)" >&2; exit 0; }
    mkdir -p "$state_dir"; rm -f "$state_dir/push-done"
    status=0
    for name in "$@"; do
      ref="$(ref_of "$name")" || { status=1; continue; }
      if docker tag "$(local_of "$name")" "$ref" && docker push -q "$ref" >/dev/null 2>&1; then echo "올림 $name -> $ref" >&2
      else echo "올리기 실패 $name -> $ref (검사에는 영향 없음)" >&2; status=1; fi
    done
    echo "$status" >"$state_dir/push-done"
    ;;
  wait)
    [ "${PR_IMAGES_PUSH:-}" = 1 ] || exit 0
    limit="${PR_IMAGES_WAIT:-90}"; waited=0
    until [ -e "$state_dir/push-done" ] || [ "$waited" -ge "$limit" ]; do
      sleep 1; waited=$((waited + 1)) # wait-ok: 배경 올리기가 끝나는 사건이 파일뿐이다 — 상한 있는 폴링
    done
    [ -e "$state_dir/push-done" ] && echo "올리기 끝(상태 $(cat "$state_dir/push-done"), ${waited}초 기다림)" || echo "올리기가 ${limit}초 안에 안 끝남 — 건너뜀" >&2
    ;;
  *) echo "usage: pr-images.sh ref|pull|push|wait [이름...]" >&2; exit 2 ;;
esac
