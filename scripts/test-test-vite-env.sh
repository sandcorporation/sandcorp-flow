#!/usr/bin/env bash
# test-vite-env.sh 자체 시험(#512) — 읽는 이름이 서비스 환경에 없으면 실패하고, 있으면(맵·목록 꼴 모두) 통과한다. docker 없이 돈다.
set -uo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-vite-env.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
FAILS=0
expect() {  # 이름 기대코드 compose 서비스:디렉터리...
  local name="$1" want="$2"; shift 2
  bash scripts/test-vite-env.sh "$@" >"$tmp/out" 2>&1; local rc=$?
  if [ "$rc" = "$want" ]; then echo "ok   $name"; else echo "FAIL $name — 종료 $rc (기대 $want)"; sed 's/^/     /' "$tmp/out"; FAILS=$((FAILS+1)); fi
}
mkdir -p "$tmp/a" "$tmp/b"
echo "export const U = import.meta.env.VITE_ACCOUNT_URL || undefined" > "$tmp/a/api.ts"
echo "const B = import.meta.env.VITE_API_BASE || ''" > "$tmp/b/t.ts"
echo "const X = import.meta.env.VITE_ONLY_IN_TEST" > "$tmp/b/t.test.ts"

cat > "$tmp/map.yml" <<'EOT'
services:
  widget:
    environment:
      VITE_ACCOUNT_URL: https://x.test  # 위젯에만 넣은 꼴
  admin:
    environment:
      VITE_PROXY_TARGET: http://api:8000
EOT
expect '읽는 서비스(admin)에 없으면 실패' 1 "$tmp/map.yml" "admin:$tmp/a"

cat > "$tmp/ok-map.yml" <<'EOT'
services:
  widget:
    environment:
      VITE_PROXY_TARGET: http://api:8000
  admin:
    command: x
    environment:
      VITE_ACCOUNT_URL: https://x.test
EOT
expect '맵 꼴 환경에 있으면 통과' 0 "$tmp/ok-map.yml" "admin:$tmp/a"

cat > "$tmp/ok-list.yml" <<'EOT'
services:
  admin:
    environment:
      - VITE_ACCOUNT_URL=https://x.test
EOT
expect '목록 꼴 환경에 있으면 통과' 0 "$tmp/ok-list.yml" "admin:$tmp/a"

expect '빈 값 대비가 있는 VITE_API_BASE·시험 파일의 이름은 면제' 0 "$tmp/map.yml" "widget:$tmp/b"
expect '실제 dev compose 와 앱 소스는 통과' 0

[ "$FAILS" = 0 ] && echo "✓ test-vite-env 시험 통과"
exit "$FAILS"
