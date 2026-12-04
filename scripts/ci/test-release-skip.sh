#!/usr/bin/env bash
# scripts/ci/release-skip.sh 사례 시험(#694) — gh 는 가짜(PATH 앞에 둔다): API 경로별 고정 응답
cd "$(dirname "$0")/../.."
fail=0
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/gh" <<'GH'
#!/usr/bin/env bash
url="$2"
case "$url" in
  */git/commits/*) [ "${FAKE_TREE_FAIL:-}" = 1 ] && exit 1; echo TREE1 ;;
  */commits/*/pulls) echo "${FAKE_HEADS-HEAD1}" ;;
  */workflows/pr-check.yml/runs*) echo 101 ;;
  */runs/101/artifacts*) case "$url" in *"name=tested-tree-${FAKE_ART:-TREE1}") echo "${FAKE_COUNT:-1}" ;; *) echo 0 ;; esac ;;
esac
GH
chmod +x "$tmp/gh"
t() { # 이름 기대 [환경 …]
  local name="$1" want="$2"; shift 2
  local got; got="$(env "$@" PATH="$tmp:$PATH" GITHUB_REPOSITORY=o/r bash scripts/ci/release-skip.sh abc 2>/dev/null)"
  [ "$got" = "skip=$want" ] && echo "ok   $name" || { echo "FAIL $name: $got != skip=$want"; fail=1; }
}
t '같은 트리 통과'        true  FAKE_ART=TREE1
t '트리가 다름(기준 이동)' false FAKE_ART=OTHER
t '아티팩트 만료'         false FAKE_COUNT=0
t 'PR 없음(직접 push)'    false FAKE_HEADS=
t 'API 실패는 돌린다'      false FAKE_TREE_FAIL=1
exit $fail
