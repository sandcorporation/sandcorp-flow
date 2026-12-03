#!/usr/bin/env bash
# PR 검사 계획(#691): 바뀐 파일이 전부 「문서」면 docs_only=true 를 낸다.
#   bash scripts/ci/changed.sh <기준> <머리>      # git diff --name-only <기준> <머리>
#   git diff --name-only | bash scripts/ci/changed.sh -   # 파일 목록(줄마다 하나)을 표준입력으로
# 「문서」의 정의는 아래 is_doc 한 곳뿐이다. 시험·빌드·이미지가 읽는 것은 문서가 아니다:
#   - backend/ admin/ widget/ e2e/ fake_llm/ 아래는 md 도 문서가 아니다 — 각 Dockerfile 이 `COPY . .` 로 이미지에 굽는다.
#   - docs/design 의 html·css 는 문서로 치지 않는다(md 만). .github/ 와 scripts/ 의 스크립트도 아니다.
#   - 어느 시험도 md 를 읽지 않음을 확인했다(2026-12-04, grep). 그래도 시험이 읽는 md 가 생기면 여기서 빼야 한다.
set -euo pipefail

is_doc() {
  case "$1" in
    backend/*|admin/*|widget/*|e2e/*|fake_llm/*|.github/*) return 1 ;;
    docs/*.md|docs/*/*.md|docs/*/*/*.md) return 0 ;;
    .scratch/*.md|.scratch/*/*.md|.scratch/*/*/*.md) return 0 ;;
    scripts/*.md|scripts/*/*.md) return 0 ;;
    */*) return 1 ;;      # 그 밖의 하위 경로는 문서가 아니다
    *.md) return 0 ;;     # 저장소 루트의 *.md (README·CLAUDE·CONTEXT)
  esac
  return 1
}

if [ "${1:-}" = - ]; then
  files="$(cat)"
else
  files="$(git diff --name-only "$1" "$2")"
fi

n=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  n=$((n + 1))
  is_doc "$f" || { echo false; exit 0; }
done <<< "$files"
[ "$n" -gt 0 ] && echo true || echo false
