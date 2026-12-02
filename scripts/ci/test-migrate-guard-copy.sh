#!/usr/bin/env bash
# migrate-guard 사본의 해시 확인 시험(#455) — 사본을 손으로 바꾸면 실패하고, 동기화 스크립트로 받으면 통과한다. 원본에 접근하지 않는다.
set -uo pipefail
INTERNAL="jenkins"-"shared"  # 공개 저장소에 두지 않는 이름 — 이 파일도 통째로 담지 않는다(#514)
cd "$(dirname "$0")/../.."
sync=scripts/ci/sync-migrate-guard.sh
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-migrate-guard-copy.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

FAILS=0
check() {  # 이름 기대 실제
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 — 기대 [$2] 실제 [$3]"; FAILS=$((FAILS+1)); fi
}
rc() { "$@" >"$tmp/out" 2>&1; echo $?; }
fresh() { rm -rf "$tmp/c"; mkdir "$tmp/c"; cp scripts/ci/migrate-guard.py scripts/ci/migrate-guard.sh "$tmp/c/"; }

# 1) 이 저장소의 사본은 머리말의 해시와 같다
check '저장소의 사본은 해시가 맞는다' 0 "$(rc bash $sync --check)"

# 2) 머리말: 원본 커밋과 본문 해시, 원본 저장소 이름·경로는 없다
for f in migrate-guard.py migrate-guard.sh; do
  check "$f 머리말에 원본 커밋" 1 "$(sed -n '2p' scripts/ci/$f | grep -cE '^# 사본\(.*\): 원본 커밋 [0-9a-f]{7,40}')"
  check "$f 머리말에 본문 sha256" 1 "$(sed -n '3p' scripts/ci/$f | grep -cE '^# 사본-본문 sha256: [0-9a-f]{64}$')"
  check "$f 머리말에 원본 저장소 이름·경로가 없다" 0 "$(sed -n '1,3p' scripts/ci/$f | grep -ciE 'jenkins|github\.com|resources/')"
  check "$f 본문 어디에도 내부 CI 저장소 이름이 없다(#514)" 0 "$(grep -ci "$INTERNAL" scripts/ci/$f)"
done

# 3) 본문을 손으로 고치면 실패한다
fresh; echo '# 손으로 고침' >> "$tmp/c/migrate-guard.py"
check '사본 .py 를 고치면 실패' 1 "$(rc bash $sync --check "$tmp/c")"
check '실패 메시지가 원본을 먼저 고치라고 한다' 1 "$(grep -c '원본을 먼저 고치고' "$tmp/out")"
fresh; sed -i.bak 's/set -euo pipefail/set -eu/' "$tmp/c/migrate-guard.sh"; rm -f "$tmp/c/migrate-guard.sh.bak"
check '사본 .sh 를 고치면 실패' 1 "$(rc bash $sync --check "$tmp/c")"

# 3b) 내부 CI 저장소 이름이 남은 사본은 해시가 맞아도 실패한다(#514) — 치환으로 해시를 다시 맞추면 통과한다
fresh; cp $sync "$tmp/c/"
printf '# 자세히: %s README\n' "$INTERNAL" >> "$tmp/c/migrate-guard.sh"
h="$(bash -c 'cd "$1"; sha() { shasum -a 256 2>/dev/null || sha256sum; }; grep -v "^# 사본" migrate-guard.sh | sha | cut -d" " -f1' _ "$tmp/c")"
sed -i.bak "s/^# 사본-본문 sha256: .*/# 사본-본문 sha256: $h/" "$tmp/c/migrate-guard.sh"; rm -f "$tmp/c/migrate-guard.sh.bak"
check '해시가 맞아도 내부 이름이 있으면 실패' 1 "$(rc bash $sync --check "$tmp/c")"
check '실패 메시지가 치환을 안내한다' 1 "$(grep -c -- '--rescrub' "$tmp/out")"
check '--rescrub 로 내부 이름을 치환하면 통과' 0 "$(rc bash "$tmp/c/sync-migrate-guard.sh" --rescrub)"
check '치환 뒤 사본에 내부 이름이 없다' 0 "$(grep -ci "$INTERNAL" "$tmp/c/migrate-guard.sh")"
check '치환 뒤 사본에 일반 낱말' 1 "$(grep -c '^# 자세히: 공용 CI 저장소 README$' "$tmp/c/migrate-guard.sh")"

# 4) 머리말의 해시를 바꾸거나 지워도 실패한다
fresh; sed -i.bak 's/^# 사본-본문 sha256: [0-9a-f]\{4\}/# 사본-본문 sha256: 0000/' "$tmp/c/migrate-guard.py"; rm -f "$tmp/c/migrate-guard.py.bak"
check '머리말 해시를 바꾸면 실패' 1 "$(rc bash $sync --check "$tmp/c")"
fresh; sed -i.bak '/^# 사본-본문 sha256/d' "$tmp/c/migrate-guard.py"; rm -f "$tmp/c/migrate-guard.py.bak"
check '머리말 해시를 지우면 실패' 1 "$(rc bash $sync --check "$tmp/c")"
fresh; rm "$tmp/c/migrate-guard.sh"
check '사본 파일이 없으면 실패' 1 "$(rc bash $sync --check "$tmp/c")"

# 5) 원본 폴더에서 받으면(머리말은 새로 붙는다) 통과하고, 같은 원본으로 다시 받아도 같다
mkdir "$tmp/orig"
for f in migrate-guard.py migrate-guard.sh; do { head -n 1 scripts/ci/$f; echo '# 원본 자기 주석'; tail -n +4 scripts/ci/$f; echo '# 원본에서 바뀐 줄'; echo "# 자세히: $INTERNAL README"; } > "$tmp/orig/$f"; done
fresh
# 받는 스크립트는 자기 옆 폴더에 쓰므로 복사본 스크립트로 부른다
cp $sync "$tmp/c/"
check '원본 폴더에서 받기' 0 "$(rc bash "$tmp/c/sync-migrate-guard.sh" "$tmp/orig" abcdef1234567)"
check '받은 사본은 해시가 맞는다' 0 "$(rc bash $sync --check "$tmp/c")"
check '받은 사본의 머리말에 새 원본 커밋' 1 "$(sed -n 2p "$tmp/c/migrate-guard.py" | grep -c '원본 커밋 abcdef1234567')"
check '받은 사본에 원본의 새 줄' 1 "$(grep -c '^# 원본에서 바뀐 줄$' "$tmp/c/migrate-guard.py")"
check '원본에 있던 내부 이름은 받을 때 치환된다(#514)' 0 "$(grep -ci "$INTERNAL" "$tmp/c/migrate-guard.py" "$tmp/c/migrate-guard.sh" | grep -vc ':0$')"
check '첫 줄은 셔뱅 그대로' '#!/usr/bin/env python3' "$(head -n 1 "$tmp/c/migrate-guard.py")"
before="$(cat "$tmp/c/migrate-guard.py" "$tmp/c/migrate-guard.sh" | cksum)"
bash "$tmp/c/sync-migrate-guard.sh" "$tmp/orig" abcdef1234567 >/dev/null 2>&1
check '같은 원본으로 다시 받아도 같다' "$before" "$(cat "$tmp/c/migrate-guard.py" "$tmp/c/migrate-guard.sh" | cksum)"
check '원본 커밋이 16진이 아니면 거절' 2 "$(rc bash "$tmp/c/sync-migrate-guard.sh" "$tmp/orig" 'not-a-hash')"
check '원본 폴더에 파일이 없으면 거절' 2 "$(rc bash "$tmp/c/sync-migrate-guard.sh" "$tmp/c/none" abcdef1)"

# 6) 사본은 여전히 동작한다(문법·사용법)
check '사본 .py 문법' 0 "$(rc python3 -I -c "import ast,sys; ast.parse(open('scripts/ci/migrate-guard.py').read())")"
check '사본 .sh 문법' 0 "$(rc bash -n scripts/ci/migrate-guard.sh)"

if [ "$FAILS" != 0 ]; then echo "$FAILS 개 실패"; exit 1; fi
echo "migrate-guard 사본 시험 통과"
