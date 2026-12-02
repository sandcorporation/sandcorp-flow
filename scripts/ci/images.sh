#!/usr/bin/env bash
# PR 검사 이미지를 한 job 이 구워 나머지가 나눠 쓴다(#521).
#   FLOW_CHECK_IMG=flow-check bash scripts/ci/images.sh names <backend|e2e>   # 그 묶음의 이미지 이름들
#   FLOW_CHECK_IMG=flow-check bash scripts/ci/images.sh save <backend|e2e> <파일.tar>
#   bash scripts/ci/images.sh load <파일.tar>
# 묶음: backend = 백엔드 pytest·OpenAPI job 이 쓰는 test·fake-llm / e2e = e2e job 이 쓰는 fake-llm·backend-e2e·admin-e2e·widget-e2e·e2e.
# 같은 계층(파이썬·node 바탕)은 한 tar 안에서 한 번만 담긴다.
set -euo pipefail
names() {
  : "${FLOW_CHECK_IMG:?FLOW_CHECK_IMG 필요}"
  case "$1" in
    backend) echo "$FLOW_CHECK_IMG-test:ci $FLOW_CHECK_IMG-fake-llm:ci" ;;
    e2e) echo "$FLOW_CHECK_IMG-fake-llm:ci $FLOW_CHECK_IMG-backend-e2e:ci $FLOW_CHECK_IMG-admin-e2e:ci $FLOW_CHECK_IMG-widget-e2e:ci $FLOW_CHECK_IMG-e2e:ci" ;;
    *) echo "묶음은 backend|e2e" >&2; exit 2 ;;
  esac
}
case "${1:-}" in
  names) names "${2:-}" ;;
  save) # shellcheck disable=SC2046
        docker save -o "${3:?파일}" $(names "${2:-}") ;;
  load) docker load -i "${2:?파일}" ;;
  *) echo "사용법: images.sh names|save|load …" >&2; exit 2 ;;
esac
