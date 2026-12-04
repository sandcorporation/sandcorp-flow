#!/usr/bin/env bash
# PR 검사 판정(#694): 잡마다 `이름=결과:기대`(기대 run|skip)를 받아 하나라도 어긋나면 실패한다.
#   bash scripts/ci/verdict.sh lint=success:run vitest=skipped:skip …
# 기대가 run 이면 success 만 통과, skip 이면 skipped 만 통과. 취소·실패·건너뜀(돌아야 하는데)은 통과가 아니다 — 거짓 초록 금지.
set -u
bad=0
for a in "$@"; do
  name="${a%%=*}"; rest="${a#*=}"; result="${rest%%:*}"; want="${rest##*:}"
  case "$want:$result" in
    run:success|skip:skipped) echo "ok   $name: $result" ;;
    *) echo "::error::$name: 결과 $result (기대: $want)"; bad=1 ;;
  esac
done
[ "$#" -gt 0 ] || { echo "::error::판정할 잡이 없다"; exit 1; }
exit $bad
