#!/usr/bin/env bash
# release 의 검사 생략 판정(#694): 병합 커밋과 같은 트리를 PR 검사가 이미 통과했으면 skip=true, 아니면(또는 불확실하면) skip=false 를 낸다.
#   GH_TOKEN=… GITHUB_REPOSITORY=<소유자/이름> bash scripts/ci/release-skip.sh <병합 커밋 sha>
# 판정: pr-check 잡이 전체(full)로 통과하면 그 PR 머지 결과의 트리를 `tested-tree-<트리 sha>` 아티팩트로 남긴다(pr-check.yml).
# 병합 커밋(스쿼시라 sha 는 PR 것과 다르다)의 트리가 그 이름과 같고 아티팩트가 안 만료됐으면 같은 트리를 검사한 것이다.
# 기준 브랜치가 검사 뒤에 움직였으면 트리가 달라 생략하지 않는다. API 가 하나라도 실패하면 돌린다 쪽이다(skip=false).
set -uo pipefail
sha="${1:?병합 커밋 sha}"
repo="${GITHUB_REPOSITORY:?}"

emit() { echo "skip=$1"; echo "$2" >&2; [ -z "${GITHUB_OUTPUT:-}" ] || echo "skip=$1" >> "$GITHUB_OUTPUT"; exit 0; }

tree="$(gh api "repos/$repo/git/commits/$sha" --jq .tree.sha 2>/dev/null)" || emit false "트리를 못 읽었다 — 검사를 돌린다"
[ -n "$tree" ] || emit false "트리가 비었다 — 검사를 돌린다"
heads="$(gh api "repos/$repo/commits/$sha/pulls" --jq '.[].head.sha' 2>/dev/null)" || emit false "연결된 PR 을 못 읽었다 — 검사를 돌린다"
[ -n "$heads" ] || emit false "연결된 PR 이 없다(직접 push) — 검사를 돌린다"

for head in $heads; do
  runs="$(gh api "repos/$repo/actions/workflows/pr-check.yml/runs?event=pull_request&status=success&head_sha=$head&per_page=20" --jq '.workflow_runs[].id' 2>/dev/null)" || continue
  for run in $runs; do
    found="$(gh api "repos/$repo/actions/runs/$run/artifacts?name=tested-tree-$tree" --jq '[.artifacts[]|select(.expired|not)]|length' 2>/dev/null)" || continue
    if [ "${found:-0}" -gt 0 ]; then emit true "PR 검사 run $run 가 같은 트리($tree)를 통과했다 — release 검사를 건너뛴다"; fi
  done
done
emit false "같은 트리를 통과한 PR 검사를 못 찾았다 — 검사를 돌린다"
