#!/usr/bin/env bash
# check-playwright-version.sh 시험(#521) — 판이 같고 install 이 없으면 통과, 판이 어긋나거나 install 이 있으면 실패. 이 저장소 자체도 통과.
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
mk() {  # 폴더 이미지판 lock판 [Dockerfile 에 더할 줄]
  mkdir -p "$1"
  printf 'FROM mcr.microsoft.com/playwright:v%s-jammy\nWORKDIR /app\n%s\n' "$2" "${4:-}" > "$1/Dockerfile"
  printf '{\n  "packages": {\n    "node_modules/@playwright/test": {\n      "version": "%s",\n      "resolved": "x"\n    },\n    "node_modules/playwright": {\n      "version": "9.9.9"\n    }\n  }\n}\n' "$3" > "$1/package-lock.json"
}
expect '이 저장소는 통과' 0 bash "$script"
mk "$tmp/ok" 1.61.0 1.61.0;                       expect '판이 같으면 통과' 0 bash "$script" "$tmp/ok"
mk "$tmp/old" 1.44.0 1.61.0;                      expect '이미지가 옛 판이면 실패' 1 bash "$script" "$tmp/old"
mk "$tmp/inst" 1.61.0 1.61.0 'RUN npx playwright install --with-deps chromium'; expect 'install 이 있으면 실패' 1 bash "$script" "$tmp/inst"
mk "$tmp/cmt" 1.61.0 1.61.0 '# playwright install 은 필요 없다';                  expect '주석의 install 은 괜찮다' 0 bash "$script" "$tmp/cmt"
mkdir -p "$tmp/none"; expect '파일이 없으면 2' 2 bash "$script" "$tmp/none"
if [ "$FAILS" != 0 ]; then echo "$FAILS 개 실패"; exit 1; fi
echo "check-playwright-version 시험 통과"
