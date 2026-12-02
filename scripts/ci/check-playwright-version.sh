#!/usr/bin/env bash
# e2e/Dockerfile 기본 이미지의 Playwright 판 == e2e/package-lock.json 의 @playwright/test 판(#521).
# 어긋나면 브라우저를 다시 받는 층이 생겨 e2e 이미지 받기가 수백 MB 늘어난다. 인자: [e2e 폴더](시험용, 기본 e2e)
set -uo pipefail
cd "$(dirname "$0")/../.."
dir="${1:-e2e}"
img="$(sed -n 's#^FROM mcr\.microsoft\.com/playwright:v\([0-9][0-9.]*\)-.*#\1#p' "$dir/Dockerfile" | head -n 1)"
lock="$(sed -n '/"node_modules\/@playwright\/test": {/,/}/s/^ *"version": "\([0-9.]*\)".*/\1/p' "$dir/package-lock.json" | head -n 1)"
if [ -z "$img" ] || [ -z "$lock" ]; then echo "✗ Playwright 판을 못 읽었다(이미지 [$img] lock [$lock])" >&2; exit 2; fi
if [ "$img" != "$lock" ]; then
  echo "✗ e2e/Dockerfile 기본 이미지 판($img) ≠ package-lock.json 의 @playwright/test 판($lock) — 이미지 태그를 lock 에 맞춘다" >&2; exit 1
fi
if grep -v '^#' "$dir/Dockerfile" | grep -q 'playwright install'; then
  echo "✗ e2e/Dockerfile 에 playwright install 이 있다 — 판이 같으면 필요 없다(브라우저 층이 캐시에 쌓인다)" >&2; exit 1
fi
echo "✓ Playwright $img (이미지 = lock)"
