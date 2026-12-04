#!/usr/bin/env bash
# e2e 러너의 브라우저 판 == e2e/package-lock.json 의 @playwright/test 판(#521·#561).
# 판을 따로 적지 않고 `npm ci`(lock) 뒤의 `npx playwright install` 이 정하게 한다 — 어긋날 길이 없다.
# 공식 Playwright 이미지는 쓰지 않는다: 태그 판을 손으로 맞춰야 하고, 브라우저 셋(880MB)이 들어 PR 검사 e2e 의 이미지 받기가 느리다.
# 인자: [e2e 폴더](시험용, 기본 e2e)
set -uo pipefail
cd "$(dirname "$0")/../.."
dir="${1:-e2e}"
[ -r "$dir/Dockerfile" ] || { echo "✗ $dir/Dockerfile 을 못 읽었다" >&2; exit 2; }
body="$(grep -v '^[[:space:]]*#' "$dir/Dockerfile")"
fail() { echo "✗ $dir/Dockerfile: $1" >&2; exit 1; }
grep -q 'mcr\.microsoft\.com/playwright' <<<"$body" && fail "공식 Playwright 이미지를 쓴다 — node slim 위에 lock 의 판으로 chromium 만 깐다"
grep -qE 'playwright@|install (-g|--global) .*playwright' <<<"$body" && fail "Playwright 판을 따로 적었다 — lock 이 정한다"
flat="$(tr '\n' ' ' <<<"$body")"
case "$flat" in
  *"npm ci"*"npx playwright install"*) ;;
  *) fail "\`npm ci\` 뒤의 \`npx playwright install\` 이 없다" ;;
esac
echo "✓ Playwright 브라우저 판 = lock 판"
exit 1
