#!/usr/bin/env bash
# scripts/ci/pr-images.sh 사례 시험(B8) — docker 는 가짜(PATH 앞에 둔다): 받기 성공·실패·올리기 기록만 한다. 망·레지스트리 없음.
cd "$(dirname "$0")/../.."
fail=0
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/docker" <<'DK'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$1" in
  pull) case "$3" in *"ci-${FAKE_MISS:-none}:"*) exit 1 ;; esac ;;
  push) [ "${FAKE_PUSH_FAIL:-}" = 1 ] && exit 1 ;;
esac
exit 0
DK
chmod +x "$tmp/docker"
run() { env FLOW_CHECK_IMG=flow-check GITHUB_REPOSITORY=Org/Repo PR_IMAGES_STATE_DIR="$tmp/state" FAKE_LOG="$tmp/log" PATH="$tmp:$PATH" "$@"; }
ok() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: [$2] != [$3]"; fail=1; }; }

ref="$(run bash scripts/ci/pr-images.sh ref e2e)"
case "$ref" in ghcr.io/org/repo/ci-e2e:????????????????????) echo "ok   주소는 소문자 저장소 + 20자 해시" ;; *) echo "FAIL 주소 [$ref]"; fail=1 ;; esac
ok '같은 입력은 같은 주소' "$ref" "$(run bash scripts/ci/pr-images.sh ref e2e)"
[ "$(run bash scripts/ci/pr-images.sh ref e2e)" != "$(run bash scripts/ci/pr-images.sh ref fake-llm)" ] && echo "ok   이름마다 다른 주소" || { echo "FAIL 이름이 같은 주소"; fail=1; }
[ "$(run bash scripts/ci/pr-images.sh ref test)" != "$(run bash scripts/ci/pr-images.sh ref api-e2e)" ] && echo "ok   같은 문맥(backend)이라도 이름이 다르면 다른 주소" || { echo "FAIL backend 두 이미지가 같은 주소"; fail=1; }

: > "$tmp/log"
out="$(run bash scripts/ci/pr-images.sh pull test e2e 2>/dev/null)"
ok '전부 받으면 missing 비움' "$out" "$(printf 'missing=\nmissing_all=')"
grep -q "^tag .*ci-e2e:.* flow-check-e2e:ci$" "$tmp/log" && echo "ok   받은 이미지를 검사용 이름으로 태그" || { echo "FAIL 태그"; cat "$tmp/log"; fail=1; }

out="$(run FAKE_MISS=e2e bash scripts/ci/pr-images.sh pull test e2e api-e2e 2>/dev/null)"
ok '못 받은 것만 missing' "$out" "$(printf 'missing=e2e\nmissing_all=e2e')"
out="$(run FAKE_MISS=api-e2e bash scripts/ci/pr-images.sh pull api-e2e 2>/dev/null)"
ok 'api-e2e 이름 규칙' "$out" "$(printf 'missing=api-e2e\nmissing_all=api-e2e')"
out="$(run FAKE_MISS=e2e-db bash scripts/ci/pr-images.sh pull e2e e2e-db 2>/dev/null)"
ok 'e2e-db 는 bake 대상이 아니라 올리기 목록에만' "$out" "$(printf 'missing=\nmissing_all=e2e-db')"
[ "$(run bash scripts/ci/pr-images.sh ref e2e-db)" != "$(run bash scripts/ci/pr-images.sh ref api-e2e)" ] && echo "ok   e2e-db 주소는 따로" || { echo "FAIL e2e-db 주소"; fail=1; }

: > "$tmp/log"
run bash scripts/ci/pr-images.sh push e2e 2>/dev/null
[ ! -s "$tmp/log" ] && echo "ok   PR_IMAGES_PUSH 없으면 올리지 않는다(포크)" || { echo "FAIL 포크에서 올림"; fail=1; }
run PR_IMAGES_PUSH=1 bash scripts/ci/pr-images.sh push e2e 2>/dev/null
grep -q "^push -q ghcr.io/org/repo/ci-e2e:" "$tmp/log" && echo "ok   올리기" || { echo "FAIL push"; fail=1; }
ok '올리기 상태 0' "$(cat "$tmp/state/push-done")" 0
run PR_IMAGES_PUSH=1 FAKE_PUSH_FAIL=1 bash scripts/ci/pr-images.sh push e2e 2>/dev/null; rc=$?
ok '올리기 실패는 검사를 깨지 않는다(종료 0, 상태 1)' "$rc/$(cat "$tmp/state/push-done")" "0/1"
rm -f "$tmp/state/push-done"
run PR_IMAGES_PUSH=1 PR_IMAGES_WAIT=1 bash scripts/ci/pr-images.sh wait >/dev/null 2>&1; ok '안 끝나도 한도 뒤 넘어간다' $? 0
exit $fail
