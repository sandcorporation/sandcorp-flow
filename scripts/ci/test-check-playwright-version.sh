#!/usr/bin/env bash
# check-playwright-version.sh 시험(#521·#561) — 브라우저를 lock 의 판으로 까는 Dockerfile 만 통과한다. 이 저장소 자체도 통과.
set -uo pipefail
cd "$(dirname "$0")/../.."
script=scripts/ci/check-playwright-version.sh
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-pw-version.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
FAILS=0
expect() {  # 이름 기대코드 명령...
  local name="$1" want="$2"; shift 2
  "$@" >"$tmp/out" 2>&1; local rc=$?
  if [ "$rc" = "$want" ]; then echo "ok   $name"; else echo "FAIL $name — 종료 $rc (기대 $want)"; sed 's/^/     /' "$tmp/out"; FAILS=$((FAILS+1)); fi
}
mk() { mkdir -p "$1"; printf '%b\n' "$2" > "$1/Dockerfile"; }  # 폴더 Dockerfile내용
ok='FROM node:24-bookworm-slim\nCOPY package*.json ./\nRUN npm ci && npx playwright install --with-deps --only-shell chromium'
expect '이 저장소는 통과' 0 bash "$script"
mk "$tmp/ok" "$ok";                                   expect 'npm ci 뒤 install 이면 통과' 0 bash "$script" "$tmp/ok"
mk "$tmp/img" 'FROM mcr.microsoft.com/playwright:v1.44.0-jammy\nRUN npm ci'; expect '공식 이미지(브라우저 셋·따로 정한 판)면 실패' 1 bash "$script" "$tmp/img"
mk "$tmp/pin" "${ok/npx playwright install/npx playwright@1.44.0 install}"; expect '판을 따로 적으면 실패' 1 bash "$script" "$tmp/pin"
mk "$tmp/order" 'FROM node:24-bookworm-slim\nRUN npx playwright install chromium\nRUN npm ci'; expect 'npm ci 앞의 install 이면 실패' 1 bash "$script" "$tmp/order"
mk "$tmp/noinst" 'FROM node:24-bookworm-slim\nRUN npm ci';  expect 'install 이 없으면 실패' 1 bash "$script" "$tmp/noinst"
mk "$tmp/cmt" "# FROM mcr.microsoft.com/playwright 는 쓰지 않는다\n$ok";  expect '주석은 보지 않는다' 0 bash "$script" "$tmp/cmt"
mkdir -p "$tmp/none"; expect '파일이 없으면 2' 2 bash "$script" "$tmp/none"
if [ "$FAILS" != 0 ]; then echo "$FAILS 개 실패"; exit 1; fi
echo "check-playwright-version 시험 통과"
