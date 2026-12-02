#!/usr/bin/env bash
# migrate-guard.py·.sh 사본을 원본과 맞춘다(#455). 사본의 머리말(`# 사본` 으로 시작하는 두 줄)에 원본 커밋과 본문 해시가 적혀 있고,
# 해시는 머리말을 뺀 파일 본문의 sha256 이다 — 사본을 손으로 고치면 해시가 어긋나 시험이 실패한다(원본을 먼저 고친다는 신호).
# CI 는 원본에 접근하지 않는다. 원본을 받아 오는 일은 원본에 접근할 수 있는 사람이 이 스크립트로 한다.
#
#   bash scripts/ci/sync-migrate-guard.sh <원본 폴더> <원본 커밋>   원본 폴더의 migrate-guard.py·.sh 를 받아 머리말을 붙여 쓴다
#   bash scripts/ci/sync-migrate-guard.sh --check [사본 폴더]       사본의 해시가 머리말과 같은지 본다(기본: 이 스크립트 옆). 같으면 0, 아니면 1
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
NAMES=(migrate-guard.py migrate-guard.sh)
HEADER_RE='^# 사본'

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
    if [ "$got" != "$want" ]; then
      echo "FAIL $f — 본문이 머리말의 해시와 다르다(머리말 ${want:0:12}… 실제 ${got:0:12}…). 사본은 손으로 고치지 않는다 — 원본을 먼저 고치고 sync-migrate-guard.sh <원본 폴더> <원본 커밋> 으로 받는다" >&2
      fails=$((fails+1))
    else
      echo "ok   $f ${want:0:12}…"
    fi
  done
  [ "$fails" = 0 ]
}

if [ "${1:-}" = "--check" ]; then check "${2:-}"; exit $?; fi

src="${1:?사용법: sync-migrate-guard.sh <원본 폴더> <원본 커밋>  |  --check [사본 폴더]}"
commit="${2:?원본 커밋이 필요하다}"
case "$commit" in *[!0-9a-f]* | "") echo "원본 커밋은 16진 해시여야 한다: $commit" >&2; exit 2 ;; esac
[ "${#commit}" -ge 7 ] && [ "${#commit}" -le 40 ] || { echo "원본 커밋은 7~40자여야 한다: $commit" >&2; exit 2; }
for f in "${NAMES[@]}"; do [ -f "$src/$f" ] || { echo "원본 폴더에 $f 가 없다: $src" >&2; exit 2; }; done

for f in "${NAMES[@]}"; do
  first="$(head -n 1 "$src/$f")"
  case "$first" in '#!'*) ;; *) echo "$f: 첫 줄이 셔뱅이 아니다" >&2; exit 2 ;; esac
  tmp="$(mktemp "$here/.sync.XXXXXX")"
  {
    printf '%s\n' "$first"
    printf '# 사본(#320, #455): 원본 커밋 %s. 원본을 먼저 고치고 scripts/ci/sync-migrate-guard.sh 로 받는다 — 여기서 손으로 고치면 시험이 실패한다.\n' "$commit"
    printf '# 사본-본문 sha256: %064d\n' 0
    tail -n +2 "$src/$f" | { grep -v "$HEADER_RE" || true; }
  } > "$tmp"
  h="$(body_hash "$tmp")"
  sed "s/^# 사본-본문 sha256: .*/# 사본-본문 sha256: $h/" "$tmp" > "$tmp.2"
  mv "$tmp.2" "$here/$f"; rm -f "$tmp"
  chmod --reference="$src/$f" "$here/$f" 2>/dev/null || true
  echo "받음 $f (원본 커밋 $commit, 본문 ${h:0:12}…)"
done
check
