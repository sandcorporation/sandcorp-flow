#!/usr/bin/env bash
# check-waiver-issues.sh 시험(#515) — 닫힌 이슈 번호가 든 면제는 실패하고, 열린 번호·번호 없음은 통과한다. 네트워크 없이 가짜 gh 로 돈다.
set -uo pipefail
cd "$(dirname "$0")/../.."
unset WAIVER_ISSUES  # Actions 의 lint 잡은 WAIVER_ISSUES=require 를 준다 — 시험이 기대하는 「로컬」 동작이 흔들리지 않게(#521)
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-waiver-issues.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
FAILS=0
expect() {  # 이름 기대코드 (환경은 호출 앞에 둔다)
  local name="$1" want="$2"; shift 2
  "$@" >"$tmp/out" 2>&1; local rc=$?
  if [ "$rc" = "$want" ]; then echo "ok   $name"; else echo "FAIL $name — 종료 $rc (기대 $want)"; sed 's/^/     /' "$tmp/out"; FAILS=$((FAILS+1)); fi
}
# 가짜 gh: `gh issue view N --json state --jq .state` — 100 은 열림, 200 은 닫힘, 그 밖은 실패
cat > "$tmp/gh" <<'EOT'
#!/usr/bin/env bash
case "$3" in 100) echo OPEN ;; 200) echo CLOSED ;; *) exit 1 ;; esac
EOT
chmod +x "$tmp/gh"
mk() {  # 이름 failure-ok 줄 DEFERRED 목록
  rm -rf "$tmp/$1"; mkdir -p "$tmp/$1/admin/src"
  printf '%s\n' "$2" > "$tmp/$1/admin/src/A.tsx"
  printf 'export const DEFERRED_WAIVERS: ReadonlySet<number> = new Set<number>([%s])\n' "$3" > "$tmp/$1/admin/src/failureSource.test.ts"
}
run() { ROOT="$tmp/$1" GH="$tmp/gh" bash scripts/ci/check-waiver-issues.sh; }

mk none 'load().catch(() => {}) // failure-ok: 표시만 빠진다' ''
expect '번호가 없으면 통과' 0 run none
mk open 'load().catch(() => {}) // failure-ok: 잠깐 둔다 (#100)' '100'
expect '열린 이슈 번호는 통과' 0 run open
mk closed 'load().catch(() => {}) // failure-ok: 잠깐 둔다 (#200)' ''
expect '주석의 닫힌 이슈 번호는 실패' 1 run closed
mk closed-list 'load()' '100, 200'
expect 'DEFERRED_WAIVERS 의 닫힌 이슈 번호는 실패' 1 run closed-list
mk block-closed 'load().catch(() => {}) /* failure-ok: 잠깐 둔다 (#200) */' ''
expect '블록 주석 면제의 닫힌 이슈 번호는 실패' 1 run block-closed
mk block-open 'load().catch(() => {}) /* failure-ok: 잠깐 둔다 (#100) */' '100'
expect '블록 주석 면제의 열린 이슈 번호는 통과' 0 run block-open
mk unknown 'load().catch(() => {}) // failure-ok: 잠깐 둔다 (#999)' ''
expect '상태를 못 읽는 번호는 실패' 1 run unknown
expect 'gh 가 없고 require 면 실패' 1 env WAIVER_ISSUES=require ROOT="$tmp/open" GH="$tmp/nogh" bash scripts/ci/check-waiver-issues.sh
expect 'gh 가 없고 로컬이면 건너뜀' 0 env ROOT="$tmp/open" GH="$tmp/nogh" bash scripts/ci/check-waiver-issues.sh
expect '이 저장소의 지금 면제는 통과(번호 없음)' 0 bash scripts/ci/check-waiver-issues.sh

[ "$FAILS" = 0 ] && echo "✓ check-waiver-issues 시험 통과"
exit "$FAILS"
