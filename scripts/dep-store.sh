# shellcheck shell=bash
# 기계 공용 의존성 store(#520). scripts/compose-project.sh 가 source 한다.
#
# 이 저장소의 잠금 파일은 npm 의 package-lock.json 이라(운영 Dockerfile 도 npm ci) pnpm 으로 바꾸지 않고 같은 원칙을 npm 에 맞춘다.
#  - node_modules 는 「package.json + package-lock.json + node 이미지」의 해시가 같으면 같은 트리다. 그 트리를 사용자 홈 아래 한 곳에
#    해시 이름으로 한 번만 만들고, 모든 워크트리·스택이 복사 없이 마운트한다(admin·widget 서비스의 /app/node_modules).
#  - 처음 보는 잠금 파일만 설치한다. 그때도 npm 의 content-addressable 캐시(_cacache)를 기계 하나로 같이 써서 바뀐 패키지만 받는다.
#  - 스택별 이름 있는 볼륨이 없으니 `down -v` 로 남는 것이 없다. 디스크는 store 밖으로 새지 않는다.
#
#   위치: ${FLOW_DEP_STORE:-$HOME/.cache/sandcorp-dep-store}/flow/<app>-<해시>/node_modules, 캐시는 …/npm-cache
#   bash scripts/dep-store.sh status|prune   # 목록 / 어느 워크트리도·떠 있는 컨테이너도 안 쓰고 최근(FLOW_DEP_PRUNE_DAYS, 기본 3일) 안 쓴 트리 지우기
FLOW_DEP_NODE_IMAGE="node:20-alpine"

flow_dep_root() { printf '%s' "${FLOW_DEP_STORE:-${HOME:?HOME 이 없다}/.cache/sandcorp-dep-store}"; }

# docker 에 넘길 경로 — git-bash(윈도)는 C:/… 꼴이어야 한다
flow_dep_hostpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# flow_dep_key <앱 폴더> — 잠금 파일 해시(앞 16자). node 이미지 이름도 섞어 이미지를 바꾸면 새 트리가 된다.
flow_dep_key() {
  local dir="$1"
  {
    printf '%s\n' "$FLOW_DEP_NODE_IMAGE"
    cat "$dir/package.json" "$dir/package-lock.json"
  } | { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi; } | cut -c1-16
}

# flow_dep_ensure <admin|widget> [체크아웃 최상위] — 트리가 없으면 만들고 node_modules 경로를 FLOW_DEP_NM 에 둔다
flow_dep_ensure() {
  local app="$1" top="${2:-$FLOW_ROOT}" root key dest tmp cache
  root="$(flow_dep_root)"; key="$(flow_dep_key "$top/$app")"
  dest="$root/flow/$app-$key"; cache="$root/npm-cache"
  mkdir -p "$root/flow" "$cache"
  if [ ! -e "$dest/node_modules/.flow-ready" ]; then
    tmp="$(mktemp -d "$root/flow/.tmp-$app-$key.XXXXXX")"; chmod 755 "$tmp"
    cp "$top/$app/package.json" "$top/$app/package-lock.json" "$tmp/"
    echo "의존성 설치: $app ($key) — 이 잠금 파일로는 처음이다" >&2
    if ! MSYS_NO_PATHCONV=1 docker run --rm -u "${UID:-$(id -u)}:${GID:-$(id -g)}" \
        -e HOME=/tmp -e npm_config_cache=/npm-cache \
        -v "$(flow_dep_hostpath "$tmp"):/w" -v "$(flow_dep_hostpath "$cache"):/npm-cache" -w /w "$FLOW_DEP_NODE_IMAGE" \
        sh -euc 'npm ci --prefer-offline --no-audit --no-fund --loglevel=error && mkdir -p node_modules/.vite && touch node_modules/.flow-ready' >&2 \
      || [ ! -e "$tmp/node_modules/.flow-ready" ]; then
      rm -rf "$tmp"; echo "의존성 설치 실패: $app" >&2; return 1
    fi
    # 동시에 같은 트리를 만든 쪽이 먼저 끝났으면 그것을 쓴다(mv 가 폴더 안으로 들어가는 것을 막는다)
    if [ -e "$dest/node_modules/.flow-ready" ]; then rm -rf "$tmp"; else rm -rf "$dest"; mv "$tmp" "$dest"; fi
  fi
  touch "$dest/node_modules/.flow-ready" 2>/dev/null || true  # 쓸 때마다 갱신 — prune 의 「최근 N일 안에 씀」이 만든 날이 아니라 마지막으로 쓴 날을 본다
  FLOW_DEP_NM="$(flow_dep_hostpath "$dest/node_modules")"
}

# flow_dep_prepare — admin·widget 트리를 준비하고 compose 가 읽는 FLOW_ADMIN_NM·FLOW_WIDGET_NM 을 내보낸다
flow_dep_prepare() {
  flow_dep_ensure admin && FLOW_ADMIN_NM="$FLOW_DEP_NM" || return 1
  flow_dep_ensure widget && FLOW_WIDGET_NM="$FLOW_DEP_NM" || return 1
  export FLOW_ADMIN_NM FLOW_WIDGET_NM
}

# flow_dep_mounted — 떠 있는 컨테이너가 마운트한 호스트 경로를 한 줄씩 찍는다(docker 가 없거나 데몬이 꺼져 있으면 빈 출력)
flow_dep_mounted() {
  local ids
  ids="$(docker ps -q 2>/dev/null)" || return 0
  [ -n "$ids" ] || return 0
  # shellcheck disable=SC2086
  docker inspect -f '{{range .Mounts}}{{println .Source}}{{end}}' $ids 2>/dev/null || true
}

# flow_dep_prune — 이 저장소의 어느 워크트리 잠금 파일에도 안 맞는 트리를 지운다. 다른 프로젝트 것은 건드리지 않는다.
# 맞는 워크트리가 없어도 (1) 떠 있는 컨테이너가 마운트 중인 트리, (2) 최근 FLOW_DEP_PRUNE_DAYS(기본 3)일 안에 접근·변경된 트리는 남긴다
# — 다른 클론이 쓰는 트리나, 잠금 파일이 바뀐 브랜치로 옮긴 뒤에도 옛 트리를 물고 있는 스택의 node_modules 를 지우지 않는다. 0 이면 날짜는 보지 않는다.
flow_dep_prune() {
  local root keep wt app d name mounts days ready dpath
  root="$(flow_dep_root)"; keep=" "; days="${FLOW_DEP_PRUNE_DAYS:-3}"
  mounts="$(flow_dep_mounted)"
  while read -r wt; do
    for app in admin widget; do
      [ -f "$wt/$app/package-lock.json" ] && keep="$keep$app-$(flow_dep_key "$wt/$app") "
    done
  done < <(git -C "$FLOW_ROOT" worktree list --porcelain | sed -n 's/^worktree //p')
  for d in "$root"/flow/*/; do
    [ -d "$d" ] || continue
    name="$(basename "$d")"
    case "$keep" in *" $name "*) continue ;; esac
    dpath="$(flow_dep_hostpath "${d%/}")"
    if [ -n "$mounts" ] && printf '%s\n' "$mounts" | grep -qF -- "$dpath/"; then echo "남김(마운트 중): $name"; continue; fi
    if [ -n "$mounts" ] && printf '%s\n' "$mounts" | grep -qxF -- "$dpath"; then echo "남김(마운트 중): $name"; continue; fi
    ready="$d/node_modules/.flow-ready"; [ -e "$ready" ] || ready="${d%/}"
    if [ "$days" -gt 0 ] 2>/dev/null && [ -n "$(find "$ready" -maxdepth 0 \( -atime "-$days" -o -mtime "-$days" \) 2>/dev/null)" ]; then
      echo "남김(최근 ${days}일 안에 씀): $name"; continue
    fi
    rm -rf "$d"; echo "지움: $name"
  done
}

if [ "${BASH_SOURCE[0]}" = "$0" ] && [ -z "${FLOW_DEP_STORE_CLI:-}" ]; then
  export FLOW_DEP_STORE_CLI=1  # compose-project.sh 가 이 파일을 다시 source 해도 되돌아 실행하지 않게
  set -euo pipefail
  # shellcheck source=compose-project.sh
  . "$(dirname "$0")/compose-project.sh"
  case "${1:-status}" in
    status) du -sh "$(flow_dep_root)"/flow/*/ "$(flow_dep_root)/npm-cache" 2>/dev/null || echo "(비어 있음) $(flow_dep_root)" ;;
    prune) flow_dep_prune ;;
    *) echo "사용법: bash scripts/dep-store.sh [status|prune]" >&2; exit 2 ;;
  esac
fi
