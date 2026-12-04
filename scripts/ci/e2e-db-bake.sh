#!/usr/bin/env bash
# 마이그레이션까지 적용한 e2e DB 이미지를 로컬에 굽는다(A10): `$FLOW_CHECK_IMG-e2e-db:ci`.
# 내용 해시 이미지(scripts/ci/pr-images.sh)에서 못 받았을 때만 부른다. api-e2e 이미지가 이미 있어야 한다(bake 뒤).
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${FLOW_CHECK_IMG:?FLOW_CHECK_IMG}"
export E2E_BACKEND_IMAGE="${E2E_BACKEND_IMAGE:-$FLOW_CHECK_IMG-backend-e2e:ci}"
P="flow-e2e-db-bake-$(date +%s)-$$"
T=(docker compose -p "$P" -f docker-compose.test.yml -f docker-compose.ci.yml -f docker-compose.ci-e2e-db-bake.yml)
trap '"${T[@]}" down -v >/dev/null 2>&1 || true' EXIT
"${T[@]}" up -d --wait db-test
"${T[@]}" run --rm --no-deps api-e2e python manage.py migrate -v0
cid="$("${T[@]}" ps -q db-test)"
docker stop "$cid" >/dev/null   # 깨끗하게 내려 체크포인트가 끝난 자료를 담는다
docker commit "$cid" "$FLOW_CHECK_IMG-e2e-db:ci" >/dev/null
echo "구움: $FLOW_CHECK_IMG-e2e-db:ci"
