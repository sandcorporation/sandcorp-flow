#!/usr/bin/env bash
# migrate-guard.py·.sh 사본을 원본과 맞춘다(#455). 사본의 머리말(`# 사본` 으로 시작하는 두 줄)에 원본 커밋과 본문 해시가 적혀 있고,
# 해시는 머리말을 뺀 파일 본문의 sha256 이다 — 사본을 손으로 고치면 해시가 어긋나 시험이 실패한다(원본을 먼저 고친다는 신호).
# CI 는 원본에 접근하지 않는다. 원본을 받아 오는 일은 원본에 접근할 수 있는 사람이 이 스크립트로 한다.
#
# 사본 전용 치환(#514): 이 저장소는 공개라 내부 CI 저장소 이름을 둘 수 없다. 원본 본문에 그 이름이 있어도 받을 때 scrub() 가 일반 낱말
# (「공용 CI 저장소」)로 바꾼 뒤 해시를 낸다 — 그래서 머리말의 해시는 「치환 뒤 본문」의 것이다. 원본 문구는 이 저장소에서 고칠 수 없어 이 길을 택했다.
# --check 는 내부 이름이 사본에 남아 있어도 실패한다.
#
#   bash scripts/ci/sync-migrate-guard.sh <원본 폴더> <원본 커밋>   원본 폴더의 migrate-guard.py·.sh 를 받아 치환하고 머리말을 붙여 쓴다
#   bash scripts/ci/sync-migrate-guard.sh --rescrub                 지금 사본에 치환을 다시 적용하고 해시를 맞춘다(원본 커밋은 그대로, 원본 없이)
#   bash scripts/ci/sync-migrate-guard.sh --check [사본 폴더]       사본의 해시가 머리말과 같은지 본다(기본: 이 스크립트 옆). 같으면 0, 아니면 1
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
NAMES=(migrate-guard.py migrate-guard.sh)
HEADER_RE='^# 사본'
# 공개 저장소에 두지 않는 내부 CI 저장소 이름 — 이 파일도 그 이름을 통째로 담지 않게 조각내어 쓴다.
NAME_A='jenkins'; NAME_B='shared'
FORBIDDEN="$NAME_A-$NAME_B"

# 사본 전용 치환: 내부 CI 저장소 이름 → 일반 낱말. 구체적인 문구부터, 마지막은 남은 이름 전부.
scrub() {
  sed -e "s|자세히: https://github\.com/[A-Za-z0-9_-]*/$FORBIDDEN#파괴적-migrate-검사|자세히: 공용 CI 저장소 README 「파괴적 migrate 검사」|" \
      -e "s|$FORBIDDEN README|공용 CI 저장소 README|g" \
      -e "s|$FORBIDDEN|공용 CI 저장소|g"
}

sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -d' ' -f1; }
body_hash() { { grep -v "$HEADER_RE" "$1" || true; } | sha; }  # 머리말 줄을 뺀 본문

check() {
  local dir="${1:-$here}" fails=0 f want got
  for f in "${NAMES[@]}"; do
    if [ ! -f "$dir/$f" ]; then echo "FAIL $f — 파일이 없다" >&2; fails=$((fails+1)); continue; fi
    want="$(sed -n 's/^# 사본-본문 sha256: \([0-9a-f]\{64\}\)$/\1/p' "$dir/$f" | head -n 1)"
    if [ -z "$want" ]; then echo "FAIL $f — 머리말의 본문 sha256 이 없다" >&2; fails=$((fails+1)); continue; fi
    if ! grep -qE '^# 사본\(.*\): 원본 커밋 [0-9a-f]{7,40}' "$dir/$f"; then echo "FAIL $f — 머리말의 원본 커밋이 없다" >&2; fails=$((fails+1)); continue; fi
    got="$(body_hash "$dir/$f")"
    if grep -q "$FORBIDDEN" "$dir/$f"; then
      echo "FAIL $f — 공개 저장소에 둘 수 없는 내부 이름($FORBIDDEN)이 남아 있다. sync-migrate-guard.sh --rescrub 로 치환한다" >&2
      fails=$((fails+1)); continue
    fi
    if [ "$got" != "$want" ]; then
      echo "FAIL $f — 본문이 머리말의 해시와 다르다(머리말 ${want:0:12}… 실제 ${got:0:12}…). 사본은 손으로 고치지 않는다 — 원본을 먼저 고치고 sync-migrate-guard.sh <원본 폴더> <원본 커밋> 으로 받는다" >&2
      fails=$((fails+1))
    else
      echo "ok   $f ${want:0:12}…"
    fi
  done
  [ "$fails" = 0 ]
}

# write_copy <이름> <셔뱅 줄> <원본 커밋> — 표준입력의 본문(셔뱅 다음 줄부터)을 치환하고 머리말을 붙여 사본으로 쓴다
write_copy() {
  local f="$1" first="$2" commit="$3" tmp h
  tmp="$(mktemp "$here/.sync.XXXXXX")"
  {
    printf '%s\n' "$first"
    printf '# 사본(#320, #455): 원본 커밋 %s. 원본을 먼저 고치고 scripts/ci/sync-migrate-guard.sh 로 받는다 — 여기서 손으로 고치면 시험이 실패한다(내부 이름은 받을 때 일반 낱말로 치환한다).\n' "$commit"
    printf '# 사본-본문 sha256: %064d\n' 0
    { grep -v "$HEADER_RE" || true; } | scrub
  } > "$tmp"
  h="$(body_hash "$tmp")"
  sed "s/^# 사본-본문 sha256: .*/# 사본-본문 sha256: $h/" "$tmp" > "$tmp.2"
  mv "$tmp.2" "$here/$f"; rm -f "$tmp"
  echo "받음 $f (원본 커밋 $commit, 본문 ${h:0:12}…)"
}

if [ "${1:-}" = "--check" ]; then check "${2:-}"; exit $?; fi

if [ "${1:-}" = "--rescrub" ]; then
  for f in "${NAMES[@]}"; do
    commit="$(sed -n 's/^# 사본(.*): 원본 커밋 \([0-9a-f]\{7,40\}\)\..*$/\1/p' "$here/$f" | head -n 1)"
    [ -n "$commit" ] || { echo "$f: 머리말에서 원본 커밋을 못 읽는다" >&2; exit 2; }
    first="$(head -n 1 "$here/$f")"
    # 모드는 GNU(`stat -c %a`)를 먼저, 안 되면 BSD(`stat -f %Lp`). 순서가 거꾸로면 GNU 에서 `-f` 가 파일시스템 정보를 찍고 실패해 값이 섞인다(#523).
    mode="$(stat -c %a "$here/$f" 2>/dev/null || true)"
    case "$mode" in ''|*[!0-7]*) mode="$(stat -f %Lp "$here/$f" 2>/dev/null || true)" ;; esac
    case "$mode" in ''|*[!0-7]*) mode="" ;; esac
    tail -n +2 "$here/$f" | write_copy "$f" "$first" "$commit"
    [ -z "$mode" ] || chmod "$mode" "$here/$f"
  done
  check; exit $?
fi

src="${1:?사용법: sync-migrate-guard.sh <원본 폴더> <원본 커밋>  |  --check [사본 폴더]  |  --rescrub}"
commit="${2:?원본 커밋이 필요하다}"
case "$commit" in *[!0-9a-f]* | "") echo "원본 커밋은 16진 해시여야 한다: $commit" >&2; exit 2 ;; esac
[ "${#commit}" -ge 7 ] && [ "${#commit}" -le 40 ] || { echo "원본 커밋은 7~40자여야 한다: $commit" >&2; exit 2; }
for f in "${NAMES[@]}"; do [ -f "$src/$f" ] || { echo "원본 폴더에 $f 가 없다: $src" >&2; exit 2; }; done

for f in "${NAMES[@]}"; do
  first="$(head -n 1 "$src/$f")"
  case "$first" in '#!'*) ;; *) echo "$f: 첫 줄이 셔뱅이 아니다" >&2; exit 2 ;; esac
  tail -n +2 "$src/$f" | write_copy "$f" "$first" "$commit"
  chmod --reference="$src/$f" "$here/$f" 2>/dev/null || true
done
check
