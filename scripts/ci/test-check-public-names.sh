#!/usr/bin/env bash
# check-public-names.sh 시험(#524) — 깨끗한 저장소는 통과하고, 낱말 하나만 들어가도(어느 파일·대소문자든) 실패한다. 이 저장소 자체도 통과해야 한다.
set -uo pipefail
cd "$(dirname "$0")/../.."
script=scripts/ci/check-public-names.sh
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-public-names.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
FAILS=0
expect() {  # 이름 기대코드 명령...
  local name="$1" want="$2"; shift 2
  "$@" >"$tmp/out" 2>&1; local rc=$?
  if [ "$rc" = "$want" ]; then echo "ok   $name"; else echo "FAIL $name — 종료 $rc (기대 $want)"; sed 's/^/     /' "$tmp/out"; FAILS=$((FAILS+1)); fi
}

expect '이 저장소는 통과' 0 bash "$script"
n="$(bash "$script" --words | grep -c .)"
if [ "$n" -ge 8 ]; then echo "ok   낱말 목록이 비지 않았다($n)"; else echo "FAIL 낱말 목록이 비었다($n)"; FAILS=$((FAILS+1)); fi

repo="$tmp/repo"
git init -q "$repo"
printf '일반 낱말만 있는 문서\n' > "$repo/doc.md"
git -C "$repo" add doc.md
expect '깨끗한 저장소는 통과' 0 env ROOT="$repo" bash "$script"

i=0
while IFS= read -r w; do
  i=$((i+1))
  printf '앞 문장 %s 뒤 문장\n' "$w" > "$repo/bad.txt"; git -C "$repo" add bad.txt
  expect "낱말 $i 하나로 실패" 1 env ROOT="$repo" bash "$script"
  grep -q 'bad.txt:1' "$tmp/out" && ok=1 || ok=0
  if [ "$ok" = 1 ]; then echo "ok   낱말 $i — 파일:줄을 알린다"; else echo "FAIL 낱말 $i — 파일:줄이 없다"; FAILS=$((FAILS+1)); fi
  grep -qF -- "$w" "$tmp/out" && { echo "FAIL 낱말 $i — 낱말을 로그에 다시 찍었다"; FAILS=$((FAILS+1)); }
done < <(bash "$script" --words)

up="$(bash "$script" --words | head -n 1 | tr '[:lower:]' '[:upper:]')"
printf '%s\n' "$up" > "$repo/bad.txt"; git -C "$repo" add bad.txt
expect '대문자도 잡는다' 1 env ROOT="$repo" bash "$script"
git -C "$repo" rm -q -f bad.txt
expect '지우면 다시 통과' 0 env ROOT="$repo" bash "$script"

if [ "$FAILS" != 0 ]; then echo "$FAILS 개 실패"; exit 1; fi
echo "check-public-names 시험 통과"
