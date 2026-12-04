#!/usr/bin/env bash
# PR 검사: GitHub Actions(.github/workflows/pr-check.yml)가 PR 머지 결과로 단계마다(CHECK_ONLY) 부른다. 로컬에서도 그대로 돈다.
#
#   bash scripts/ci/check.sh            # 전부
#   CHECK_ONLY="backend vitest" bash scripts/ci/check.sh   # 일부만(lint backend vitest openapi nginx e2e)
#
# 단계(⑤는 ②~④와 나란히): ① 고정 대기 lint·deploy.sh 시험(가짜 docker) ② 백엔드 pytest(db·redis·fake-llm) ③ admin·widget vitest + typecheck
#       ④ OpenAPI·orval 생성물 드리프트 ⑤ nginx 계약 시험 ⑥ e2e(Playwright)
# - compose 프로젝트 이름을 이 실행만의 것(flow-check-…)으로 덮어 dev·로컬 시험 스택, 다른 검사와 겹치지 않는다.
#   끝나면(성공·실패·Ctrl-C 모두, trap EXIT) 그 프로젝트의 컨테이너·볼륨을 `down -v` 로 지운다(빌드 캐시는 남아 다음 실행이 빠르다).
# - 구운 이미지는 실행마다 바뀌는 프로젝트 이름이 아니라 고정 이름(docker-compose.ci.yml, FLOW_CHECK_IMG)이다(#521) — 다음 실행이 덮어쓰니
#   같은 이름 이미지가 쌓이지 않는다. 단계마다 필요한 이미지만 굽는다(백엔드: test·fake-llm / OpenAPI: test / e2e: fake-llm·api-e2e·admin-e2e·widget-e2e·e2e).
# - 소스는 bind mount 하지 않고 이미지에 굽거나(tar로) 컨테이너에 넣는다.
# - sandcorp-authkit 은 공개 sandcorp-auth 에서 git+https 로 받는다(ssh 전달 불필요, #320).
set -euo pipefail
cd "$(dirname "$0")/../.."

run_id="flow-check-$(date +%s)-$$"
only=" ${CHECK_ONLY:-lint backend vitest openapi nginx e2e} "
want() { case "$only" in *" $1 "*) return 0 ;; esac; return 1; }
# 이미지 이름: 체크아웃마다 하나(워크트리끼리 같은 태그를 덮지 않게) — Actions 는 FLOW_CHECK_IMG 를 직접 준다
export FLOW_CHECK_IMG="${FLOW_CHECK_IMG:-flow-check-$(pwd -P | cksum | cut -d' ' -f1)}"
# e2e backend 이미지(api-e2e 가 굽고 worker·events 가 같이 쓴다, #332)
export E2E_BACKEND_IMAGE="$FLOW_CHECK_IMG-backend-e2e:ci"
T=(docker compose -p "$run_id" -f docker-compose.test.yml -f docker-compose.ci.yml)
started="$(date +%s)"
lap() { echo "== $1 끝: $(( $(date +%s) - t0 ))초"; }
# FLOW_IMAGES_PREBUILT=1(Actions: 앞 단계의 bake 가 같은 compose 파일·같은 고정 이름으로 이미 구웠다)이면 다시 빌드하지 않는다
build() { [ -n "${FLOW_IMAGES_PREBUILT:-}" ] || "${T[@]}" build "$@"; }

cleanup() {
  if [ -n "${nginx_pid:-}" ]; then kill "$nginx_pid" >/dev/null 2>&1 || true; fi
  rm -f "${nginx_log:-}"
  # -t 1: 버리는 시험 스택이라 SIGTERM 을 안 받는 컨테이너를 10초씩 기다리지 않는다(#561 — CI 에서 정리에 20초 넘게 들었다)
  "${T[@]}" down -v --remove-orphans -t 1 >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# node 컨테이너에서 admin·widget 시험. 소스는 tar 로 넣는다(node_modules 제외).
# admin 시험은 /e2e/narrow-routes.json(e2e 라우트 목록)을 읽는다. $1 = admin|widget, $2 = 그 안에서 돌릴 명령, $3 = 이미지(기본 node:20-alpine)
# FLOW_NPM_CACHE 가 있으면(CI: setup-node 가 잠금 파일 해시 키로 저장·복원하는 ~/.npm) 그 npm 캐시를 컨테이너에 마운트해 두 번째 실행부터 내려받지 않는다(#520).
node_run() {
  local cache=(); [ -n "${FLOW_NPM_CACHE:-}" ] && cache=(-v "$FLOW_NPM_CACHE:/root/.npm")
  # macos(bsdtar)는 확장 속성을 ._<파일> 로 끼워 넣어 vitest 가 그것까지 시험 파일로 읽는다 — COPYFILE_DISABLE·._* 제외.
  # admin 시험 하나(낱말 검사, #515)가 위젯·랜딩 소스(../widget/src)도 읽는다 — admin 실행에는 그것도(정적 html 4개 포함) 넣는다.
  extra=(); [ "$1" = admin ] && extra=(widget/src widget/index.html widget/landing.html widget/privacy.html widget/terms.html)
  COPYFILE_DISABLE=1 tar -cf - --exclude=node_modules --exclude=dist --exclude='._*' "$1" e2e/tests/narrow-routes.json ${extra[@]+"${extra[@]}"} \
    | docker run -i --rm ${cache[@]+"${cache[@]}"} "${3:-node:20-alpine}" sh -euc "mkdir -p /src /e2e && cd /src && tar -xf - \
        && cp e2e/tests/narrow-routes.json /e2e/ && cd $1 && npm ci --prefer-offline --no-audit --no-fund --loglevel=error && $2"
}

if want lint; then
  t0="$(date +%s)"; echo "== ① 고정 대기 lint · 배포 스크립트 시험"
  bash scripts/lint-fixed-waits.sh
  bash scripts/test-lint-fixed-waits.sh
  bash scripts/test-shared-constants.sh
  bash scripts/test-vite-env.sh
  bash scripts/test-test-vite-env.sh
  if [ -e backend/tests/mcp_golden/.record ]; then  # 골든 다시 기록 표식 — 켜져 있으면 골든 단언이 쓰기만 하고 통과한다
    echo "backend/tests/mcp_golden/.record 가 있다 — 지우고 다시 돌린다" >&2; exit 1
  fi
  bash scripts/test-deploy.sh
  bash scripts/test-runtime-config.sh
  bash scripts/test-compose-project.sh
  bash scripts/ci/promote_test.sh
  bash scripts/ci/test-migrate-guard-copy.sh
  bash scripts/ci/test-check-waiver-issues.sh
  bash scripts/ci/check-waiver-issues.sh  # 미뤄 둔 면제가 기대는 이슈가 닫혔으면 실패(#515) — Actions 에서는 WAIVER_ISSUES=require
  bash scripts/ci/test-actions-only-pipeline.sh
  bash scripts/ci/test-changed.sh
  bash scripts/ci/test-plan.sh
  bash scripts/ci/test-verdict.sh
  bash scripts/ci/test-release-skip.sh
  bash scripts/ci/test-pr-images.sh
  python3 scripts/ci/test_fail_fast.py
  python3 scripts/ci/test_ci_tools.py
  bash scripts/ci/test-check-public-names.sh
  bash scripts/ci/check-public-names.sh  # 내부 이름·운영 사정이 공개 저장소에 다시 들어오면 실패(#524)
  bash scripts/ci/test-check-playwright-version.sh
  bash scripts/ci/check-playwright-version.sh  # e2e 브라우저 판 = lock 판, 공식 이미지(880MB) 안 씀(#521·#561)
  lap ①
fi

# ⑤ nginx 계약 시험은 컨테이너 기동·응답을 기다리는 시간이 대부분이라(CPU 를 거의 안 쓴다) ②~④와 나란히 돌리고 ⑥ 전에 거둔다.
nginx_pid=""
nginx_log="$(mktemp "${TMPDIR:-/tmp}/flow-nginx.XXXXXX")"
if want nginx; then
  echo "== ⑤ nginx 계약 시험 — 배경에서 시작(로그는 ⑥ 전에)"
  (
    t0="$(date +%s)"
    bash scripts/test-nginx-seo.sh && bash scripts/test-nginx-metrics.sh && bash scripts/test-nginx-embed-policy.sh
    rc=$?
    echo "== ⑤ 끝: $(( $(date +%s) - t0 ))초 (종료 $rc)"
    exit "$rc"
  ) > "$nginx_log" 2>&1 &
  nginx_pid=$!
fi

if want backend || want openapi; then
  t0="$(date +%s)"; echo "== 시험 이미지(backend Dockerfile.test·fake-llm)"
  if want backend; then build test fake-llm; else build test; fi
  lap 이미지
fi

if want backend; then
  t0="$(date +%s)"; echo "== ② 백엔드 pytest"
  mkdir -p backend/.junit  # 시험별 시간(junit)을 호스트에 남긴다(docker-compose.ci.yml 의 마운트)
  # --random-order(E2): 모듈 순서와 모듈 안 순서를 섞는다 — 시험끼리 상태를 안 밟는지 본다. 시드는 로그 머리(`Using --random-order-seed=…`)에 찍히고,
  # 실패하면 같은 시드로 다시 돌린다(`--random-order-seed=<값>`). FLOW_TEST_DEADLINE: 잡이 시작할 때 정한 시험 마감(E1, 아래 conftest).
  # FLOW_BACKEND_TESTS: PR 검사 계획(scripts/ci/plan.sh)이 고른 pytest 대상. 비면 전체(#712).
  read -ra targets <<< "${FLOW_BACKEND_TESTS:-tests/}"
  echo "대상: ${targets[*]}"
  "${T[@]}" run --rm -e TEST_CPU_LIMIT -e FLOW_TEST_DEADLINE test python -m pytest -p no:cacheprovider "${targets[@]}" -q --tb=short --durations=15 --durations-min=0.3 \
    --random-order --junitxml=/app/.junit/backend.xml
  lap ②
fi

if want vitest; then
  t0="$(date +%s)"; echo "== ③ admin typecheck · vitest"
  # vitest 는 glibc 이미지에서 돈다(#649) — musl(alpine) 은 jsdom 처럼 할당이 많은 시험이 눈에 띄게 느리다(admin 일꾼 1: 183초 → 120초).
  # typecheck 는 시험이 아니라 일꾼 1 인 vitest 옆의 남는 CPU 에서 겹쳐 돌린다. 출력은 끝에 모아 찍는다.
  vt_image=node:20-bookworm-slim
  # 중괄호로 묶는다 — 안 묶으면 `&` 가 node_run 의 앞 `&&` 사슬(tar 풀기·npm ci)까지 배경으로 보낸다. 시험·typecheck 어느 쪽이 실패해도 실패다.
  vt_cmd='{ npm run typecheck >/tmp/tsc.log 2>&1 & tsc=$!; rc=0; npm run test:run -- --reporter=dot || rc=$?; wait $tsc || rc=$?; cat /tmp/tsc.log; exit $rc; }'
  node_run admin "$vt_cmd" "$vt_image"
  echo "== ③ widget vitest · typecheck"
  node_run widget "$vt_cmd" "$vt_image"
  lap ③
fi

if want openapi; then
  t0="$(date +%s)"; echo "== ④ OpenAPI·orval 생성물 드리프트(bash scripts/gen-admin-api.sh 로 고친다)"
  spec="$(mktemp "${TMPDIR:-/tmp}/flow-openapi.XXXXXX")"
  "${T[@]}" run --rm --no-deps test sh -c 'python manage.py export_openapi --output /tmp/openapi.json >/dev/null && cat /tmp/openapi.json' > "$spec"
  if ! cmp -s "$spec" admin/openapi.json; then
    rm -f "$spec"
    echo "admin/openapi.json 이 백엔드와 다르다 — bash scripts/gen-admin-api.sh 로 다시 만들어 함께 커밋한다" >&2
    exit 1
  fi
  rm -f "$spec"
  node_run admin 'cp -R src/generated /tmp/generated.orig && npx orval --config ./orval.config.ts >/dev/null \
    && if ! diff -r /tmp/generated.orig src/generated >/dev/null; then diff -r /tmp/generated.orig src/generated | head -n 40; \
       echo "admin/src/generated 가 openapi.json 과 다르다 — bash scripts/gen-admin-api.sh" >&2; exit 1; fi'
  lap ④
fi

if [ -n "$nginx_pid" ]; then
  echo "== ⑤ nginx 계약 시험 거두기"
  nginx_rc=0
  wait "$nginx_pid" || nginx_rc=$?
  nginx_pid=""
  cat "$nginx_log"
  if [ "$nginx_rc" != 0 ]; then echo "== ⑤ nginx 계약 시험 실패" >&2; exit 1; fi
fi

if want e2e; then
  t0="$(date +%s)"; echo "== ⑥ e2e 이미지"
  build fake-llm api-e2e admin-e2e widget-e2e e2e
  lap '⑥ 이미지'
  t0="$(date +%s)"; echo "== ⑥ e2e(Playwright)"
  # 마이그레이션까지 구운 DB 이미지(A10)가 로컬에 있으면 그것으로 띄운다 — 기동의 migrate 는 모자란 것만 채운다.
  if docker image inspect "$FLOW_CHECK_IMG-e2e-db:ci" >/dev/null 2>&1; then
    echo "e2e DB: 구운 이미지($FLOW_CHECK_IMG-e2e-db:ci) 사용"
    T+=(-f docker-compose.ci-e2e-db.yml)
  fi
  if ! "${T[@]}" run --rm e2e; then
    echo "== e2e 실패 — api-e2e·worker 로그 끝" >&2
    "${T[@]}" logs --tail 40 api-e2e chat-worker-e2e worker-e2e >&2 || true
    exit 1
  fi
  lap ⑥
fi
echo "== 검사 통과: $(( $(date +%s) - started ))초"
