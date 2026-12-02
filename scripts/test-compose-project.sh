#!/usr/bin/env bash
# compose 프로젝트 이름 계약 시험(#386) — 워크트리마다 다른 이름, COMPOSE_PROJECT_NAME 이 있으면 그것.
# 스크립트들은 가짜 docker(호출 때의 이름만 적는다)로, compose 의 우선순위·.env 없는 dev 는 실제 `docker compose config` 로 본다.
# 컨테이너를 띄우지 않는다.
set -uo pipefail
cd "$(dirname "$0")/.."
repo="$(pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-compose-name.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
unset COMPOSE_PROJECT_NAME E2E_BACKEND_IMAGE

FAILS=0
check() {  # 이름 기대 실제
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 — 기대 [$2] 실제 [$3]"; FAILS=$((FAILS+1)); fi
}
match() {  # 이름 정규식 실제
  if [[ "$3" =~ $2 ]]; then echo "ok   $1"; else echo "FAIL $1 — /$2/ 에 안 맞음: [$3]"; FAILS=$((FAILS+1)); fi
}

mkdir -p "$tmp/bin"
cat > "$tmp/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "${COMPOSE_PROJECT_NAME:-}|${E2E_BACKEND_IMAGE:-}|$*" >> "$DOCKER_LOG"
case "$*" in *export_openapi*) echo '{}' > backend/openapi.json ;; esac
# 공용 store 의 의존성 설치(#520): `-v <폴더>:/w` 에 node_modules 를 만든다 — 실제 npm ci 를 흉내
# 떠 있는 컨테이너의 마운트(#582): FAKE_DOCKER_MOUNTS 가 있으면 컨테이너 하나가 그 경로들을 마운트한 것처럼 답한다
case "$1" in ps) [ -n "${FAKE_DOCKER_MOUNTS:-}" ] && echo c1 ;; inspect) [ -n "${FAKE_DOCKER_MOUNTS:-}" ] && printf '%s\n' "$FAKE_DOCKER_MOUNTS" ;; esac
case "$*" in "run --rm -u "*) for a in "$@"; do case "$a" in *:/w) mkdir -p "${a%:/w}/node_modules/.vite"; touch "${a%:/w}/node_modules/.flow-ready" ;; esac; done ;; esac
EOF
chmod +x "$tmp/bin/docker"

# 같은 폴더 이름을 가진 체크아웃 두 곳 — basename 이 아니라 전체 경로로 갈려야 한다
for d in a b; do
  mkdir -p "$tmp/$d/flow/backend" "$tmp/$d/flow/admin" "$tmp/$d/flow/widget"
  cp -R scripts "$tmp/$d/flow/"
  for app in admin widget; do  # 같은 잠금 파일(공용 store 의 키)
    echo "{\"name\":\"$app\"}" > "$tmp/$d/flow/$app/package.json"; echo "{\"lock\":\"$app\"}" > "$tmp/$d/flow/$app/package-lock.json"
  done
done
export FLOW_DEP_STORE="$tmp/store"

run_in() {  # <체크아웃> <명령...> → 가짜 docker 가 본 "이름|e2e이미지" 목록(중복 제거)
  local d="$1"; shift
  : > "$tmp/log"
  (cd "$tmp/$d/flow" && PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" "$@" >/dev/null 2>&1)
  cut -d'|' -f1,2 "$tmp/log" | sort -u
}

a="$(run_in a bash scripts/test.sh tests/test_x.py)"
b="$(run_in b bash scripts/test.sh tests/test_x.py)"
match 'test.sh: test 이름에 경로 해시' '^sandcorp-flow-test-[0-9]+\|' "$a"
check 'test.sh: 같은 체크아웃은 같은 이름' "$a" "$(run_in a bash scripts/test.sh)"
check 'test.sh: 다른 체크아웃은 다른 이름' different "$([ "$a" != "$b" ] && echo different || echo same)"
check 'e2e backend 이미지도 프로젝트마다' "${a%%|*}-backend-e2e:local" "${a#*|}"
check 'dc.sh test: test.sh 와 같은 프로젝트' "$a" "$(run_in a bash scripts/dc.sh test run --rm e2e)"
check 'dc.sh: 넘긴 인자 그대로' 'compose -f docker-compose.test.yml run --rm e2e' "$(cut -d'|' -f3 "$tmp/log")"

given="$(COMPOSE_PROJECT_NAME=mine run_in a bash scripts/test.sh)"
check 'COMPOSE_PROJECT_NAME 을 주면 그것' 'mine|mine-backend-e2e:local' "$given"
check 'E2E_BACKEND_IMAGE 를 주면 그것' 'mine|keep:1' "$(COMPOSE_PROJECT_NAME=mine E2E_BACKEND_IMAGE=keep:1 run_in a bash scripts/dc.sh test build)"

# dev 의 admin·widget 이 호스트 사용자로 돈다(#451) — dev 컨테이너를 띄우는 명령 앞에 node-init 이 한 번, 그 밖의 명령 앞에는 없다
run_in a bash scripts/dc.sh dev run --rm --no-deps admin sh -c true >/dev/null
check 'dc.sh dev run: 서비스보다 먼저 node-init' 'compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps node-init
compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps admin sh -c true' "$(cut -d'|' -f3 "$tmp/log" | grep '^compose')"
run_in a bash scripts/dc.sh dev config >/dev/null
check 'dc.sh dev config: node-init 없음' 'compose -f docker-compose.yml -f docker-compose.dev.yml config' "$(cut -d'|' -f3 "$tmp/log")"
check 'dc.sh dev: UID·GID 를 내보낸다' "$(id -u):$(id -g)" "$(cd "$tmp/a/flow" && bash -c '. scripts/compose-project.sh; flow_compose_env dev; echo "$UID:$GID"')"
check 'dev compose: admin·widget 이 호스트 사용자로 돈다' '2' "$(grep -c 'user: \"${UID:-1000}:${GID:-1000}\"' "$repo/docker-compose.dev.yml")"
check 'node-init 이 호스트 node_modules 자리를 사용자 소유로 만든다' 'yes' "$([ -d "$tmp/a/flow/admin/node_modules" ] && [ -d "$tmp/a/flow/widget/node_modules" ] && echo yes || echo no)"

# 공용 의존성 store(#520) — 같은 잠금 파일이면 체크아웃이 달라도 한 트리, 처음 한 번만 설치, 잠금 파일이 바뀌면 새 트리
installs() { grep -c '|run --rm -u' "$tmp/log" || true; }
nm_of() { (cd "$tmp/$1/flow" && bash -c '. scripts/compose-project.sh; flow_dev_prepare >/dev/null 2>&1; echo "$FLOW_ADMIN_NM"'); }
: > "$tmp/log"; (cd "$tmp/b/flow" && PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" bash scripts/dc.sh dev run --rm --no-deps admin true >/dev/null 2>&1)
check 'store: 같은 잠금 파일이 이미 있으면 설치하지 않는다(다른 체크아웃)' 0 "$(installs)"
na="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of a)"; nb="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of b)"
match 'store: node_modules 는 FLOW_DEP_STORE 아래 해시 폴더' "^$tmp/store/flow/admin-[0-9a-f]{16}/node_modules$" "$na"
check 'store: 두 체크아웃이 같은 트리를 마운트' "$na" "$nb"
echo '{"lock":"changed"}' > "$tmp/b/flow/admin/package-lock.json"
: > "$tmp/log"; nb2="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of b)"
check 'store: 잠금 파일이 바뀌면 새 트리를 한 번 설치' '1' "$(installs)"
check 'store: 바뀐 잠금 파일은 다른 트리' different "$([ "$nb2" != "$na" ] && echo different || echo same)"
(cd "$tmp/a/flow" && git init -q . && git add -A >/dev/null 2>&1 && git -c user.email=t@t -c user.name=t commit -qm x >/dev/null 2>&1)
prune_a() { (cd "$tmp/a/flow" && PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" bash scripts/dep-store.sh prune 2>&1); }
trees() { ls "$tmp/store/flow" | grep '^admin-' | wc -l | tr -d ' '; }
# 날짜 보호(기본 3일)가 있으면 방금 만든 안 쓰는 트리는 남는다
check 'store prune: 안 쓰이는 트리라도 최근에 만들었으면(기본 3일) 남는다' 2 "$( prune_a >/dev/null; trees)"
FLOW_DEP_PRUNE_DAYS=0 prune_a >/dev/null
check 'store prune: 쓰이는 트리(a)는 남고 안 쓰이는 트리(b 의 옛 잠금)는 없다(날짜 0)' "$(basename "$(dirname "$na")")" "$(ls "$tmp/store/flow" | grep '^admin-' | head -n1)"
# 떠 있는 스택이 마운트한 트리는 날짜와 상관없이 남는다 — 잠금 파일이 바뀐 브랜치로 옮겼거나 다른 클론이 쓰는 트리
echo '{"lock":"mounted"}' > "$tmp/b/flow/admin/package-lock.json"
nb3="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of b)"
out="$(FLOW_DEP_PRUNE_DAYS=0 FAKE_DOCKER_MOUNTS="$nb3" prune_a)"
check 'store prune: 떠 있는 컨테이너가 마운트 중인 트리는 남긴다' 2 "$(trees)"
match 'store prune: 마운트 중이라 남겼다고 알린다' '남김\(마운트 중\): admin-' "$out"
FLOW_DEP_PRUNE_DAYS=0 prune_a >/dev/null
check 'store prune: 마운트가 사라지면 그 트리도 지운다' 1 "$(trees)"

# 마지막으로 쓴 날로 센다 — 열흘 전에 만든 트리도 어제 썼으면 남고, 열흘 동안 안 쓴 트리는 지운다
ago10="$(date -d '10 days ago' +%Y%m%d%H%M 2>/dev/null || date -v-10d +%Y%m%d%H%M)"
backdate() { touch -t "$ago10" "$1/node_modules/.flow-ready" "$1/node_modules" "$1"; }
echo '{"lock":"stale"}' > "$tmp/b/flow/admin/package-lock.json"
ns="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of b)"; backdate "$(dirname "$ns")"
prune_a >/dev/null
check 'store prune: 열흘 동안 안 쓴 트리는 기본(3일)에서도 지운다' 1 "$(trees)"
ns="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of b)"; backdate "$(dirname "$ns")"
ns="$(PATH="$tmp/bin:$PATH" DOCKER_LOG="$tmp/log" nm_of b)"  # 열흘 전에 만든 트리를 오늘 쓴다
prune_a >/dev/null
check 'store prune: 오래전에 만들었어도 방금 쓴 트리는 남긴다' 2 "$(trees)"

gen="$(run_in a bash scripts/gen-admin-api.sh | cut -d'|' -f1 | tr '\n' ' ')"
match 'gen-admin-api.sh: 두 단계가 이 체크아웃의 test·dev 프로젝트' "^sandcorp-flow-dev-[0-9]+ ${a%%|*} $" "$gen"
check 'gen-admin-api.sh: 준 이름은 두 단계 모두 그대로' 'mine' "$(COMPOSE_PROJECT_NAME=mine run_in a bash scripts/gen-admin-api.sh | cut -d'|' -f1 | sort -u)"

echo 'COMPOSE_PROJECT_NAME=from-dotenv' > "$tmp/b/flow/.env"
check '.env 의 COMPOSE_PROJECT_NAME 은 덮지 않는다' '|' "$(run_in b bash scripts/dc.sh test ps)"
rm "$tmp/b/flow/.env"

# 실제 compose: 환경변수 이름이 파일의 name: 을 이긴다, .env 없는 새 체크아웃에서도 dev 설정이 읽힌다
cp "$repo"/docker-compose.yml "$repo"/docker-compose.dev.yml "$repo"/docker-compose.test.yml "$tmp/a/flow/"
for kind in test dev; do
  out="$(cd "$tmp/a/flow" && . scripts/compose-project.sh && flow_compose_files "$kind" && COMPOSE_PROJECT_NAME="name-$kind" docker compose "${FLOW_COMPOSE_FILES[@]}" config 2>&1)"
  check ".env 없이 $kind compose 설정을 읽고 이름이 덮인다" "name: name-$kind" "$(printf '%s\n' "$out" | head -n 1)"
done

if [ "$FAILS" != 0 ]; then echo "$FAILS 개 실패"; exit 1; fi
echo "compose 프로젝트 이름 시험 통과"
