#!/usr/bin/env bash
# 앱 소스가 읽는 `import.meta.env.VITE_*` 이름이 그 서비스의 dev compose 환경에 들어 있는지 본다(#512).
# #465 가 계정 화면 주소를 widget 서비스에만 넣어 admin(읽는 쪽)의 「내 계정」 링크가 사라졌던 꼴을 막는다.
# docker 없이 돈다.
#
#   bash scripts/test-vite-env.sh                      # docker-compose.dev.yml · admin · widget
#   bash scripts/test-vite-env.sh <compose.yml> <서비스>:<소스 디렉터리>...   # 시험용
#
# 소스가 읽어도 환경에 없어도 되는 이름은 아래 OPTIONAL 에 이유와 함께 둔다.
set -euo pipefail
cd "$(dirname "$0")/.."

# 코드에 빈 값 대비(`|| ''`)가 있고 dev 는 프록시(VITE_PROXY_TARGET)로 같은 출처를 쓰므로 환경 값이 필요 없다.
OPTIONAL=" VITE_API_BASE "

compose="${1:-docker-compose.dev.yml}"
[ "$#" -gt 0 ] && shift
if [ "$#" -gt 0 ]; then pairs=("$@"); else pairs=("admin:admin/src" "widget:widget/src"); fi

# 서비스의 environment 키 이름들(맵 `KEY: v` · 목록 `- KEY=v` 둘 다)
env_keys() {  # 서비스
  awk -v svc="$1" '
    /^services:/ { in_services = 1; next }
    in_services && /^[^ #]/ { in_services = 0 }
    !in_services { next }
    match($0, /^  [A-Za-z0-9_.-]+:/) {
      name = substr($0, 3, RLENGTH - 3); in_svc = (name == svc); in_env = 0; next
    }
    !in_svc { next }
    /^    [A-Za-z_]+:/ { in_env = ($0 ~ /^    environment:/); next }
    in_env && match($0, /^      (- )?[A-Za-z_][A-Za-z0-9_]*/) {
      k = substr($0, 7, RLENGTH - 6); sub(/^- /, "", k); print k
    }
  ' "$compose"
}

# 소스(시험 파일 제외)가 읽는 VITE_* 이름들
read_names() {  # 디렉터리
  grep -rhoE --exclude='*.test.*' --exclude-dir=generated 'import\.meta\.env\.VITE_[A-Z0-9_]+' "$1" 2>/dev/null \
    | sed 's/^import\.meta\.env\.//' | sort -u || true
}

rc=0; n=0
for p in "${pairs[@]}"; do
  svc="${p%%:*}"; dir="${p#*:}"
  keys="$(env_keys "$svc")"
  for name in $(read_names "$dir"); do
    n=$((n+1))
    case "$OPTIONAL" in *" $name "*) continue ;; esac
    if ! printf '%s\n' "$keys" | grep -qx "$name"; then
      echo "✗ $dir 가 읽는 $name 이 $compose 의 $svc 서비스 environment 에 없다" >&2
      rc=1
    fi
  done
done
[ "$rc" = 0 ] && echo "✓ VITE 환경 값 일치(읽는 이름 ${n}건)"
exit "$rc"
