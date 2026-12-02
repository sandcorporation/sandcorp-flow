#!/usr/bin/env bash
# 시험의 고정 시간 대기를 막는다(#259). docker 없이 1초 안에 끝난다(pre-commit 훅이 부른다).
#
# 막는 것: waitForTimeout, networkidle, setTimeout/setInterval, sleep(, 그리고 시험 한도를 올리는 test.setTimeout/test.slow/configure({ timeout })(#257, 3초 한도)
# 같이 막는 것: 클릭·입력 뒤 아무것도 기다리지 않고 하는 reload·`goto(page.url())`(#417, #454) — 사이에 기다리지 않는 줄(`const t = …`)이 껴도 막는다
# 대상: e2e/tests, admin/src·widget/src 의 *.test.* / *.spec.*
# 사건(응답·요소·화면 안정)을 기다린다 — e2e/tests/settle.js 의 settled·trackRequests, web-first 단언, waitForResponse,
# vitest 는 findBy*/waitFor, 시간 로직은 vi.useFakeTimers.
# 파일을 인자로 주면 그 파일만 검사한다(scripts/test-lint-fixed-waits.sh 가 위반 예로 시험한다).
# 정말 사건이 없어 시간으로 기다려야 하는 줄만, 같은 줄 끝에 `// wait-ok: <이유>` 를 적어 푼다.
# (eslint/oxlint 는 e2e·admin·widget 어디에도 없어 새 도구 대신 grep 으로 막는다. BSD/GNU grep 둘 다에서 돈다.)
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"

if [ "$#" -gt 0 ]; then files="$*"; else files=$(find e2e/tests admin/src widget/src \( -name node_modules -prune \) -o -type f \( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.test.js' -o -name '*.spec.ts' -o -name '*.spec.tsx' -o -name '*.spec.js' -o -path 'e2e/tests/*.js' \) -print 2>/dev/null); fi
[ -n "$files" ] || exit 0
# shellcheck disable=SC2086
hits=$(grep -nE 'waitForTimeout|networkidle|setTimeout\(|setInterval\(|test\.slow\(|configure\(\{ *timeout|(^|[^A-Za-z_.])sleep\(' $files /dev/null | grep -vE 'wait-ok:' || true)
if [ -n "$hits" ]; then
  echo "✗ 시험에 고정 시간 대기가 있습니다(#259). 사건을 기다리세요 — 스크립트 머리의 설명 참고:"
  echo "$hits"
  exit 1
fi
# 동작 뒤의 새로고침(#417, #454): 동작이 보낸 요청이 서버에 닿기 전에 새로고침이 끊는다. 동작과 새로고침 사이에 그 결과를 기다리는 줄
# (expect·waitFor*·settled·idle·poll·toPass, 또는 `await 변수;` 로 약속을 기다리는 줄)이 있어야 한다. 기다리지 않는 줄(`const t = …`)이
# 끼어도 동작 뒤라는 사실은 그대로다. `page.goto(page.url())` 도 같은 새로고침이다. 시험 하나(test(·닫는 `})`)가 끝나면 상태를 버린다.
# shellcheck disable=SC2086
cut=$(awk '
  FNR == 1 { pending = "" }
  /^[[:space:]]*(\/\/.*)?$/ { next }
  /^[[:space:]]*(test|it)(\.[A-Za-z]+)?\(/ || /^[[:space:]]?[[:space:]]?\}\)/ { pending = "" }
  /\.reload\(/ || /\.goto\([[:space:]]*page\.url\(\)/ { if (pending != "" && !/wait-ok:/) print FILENAME ":" FNR ":" $0 " (동작: " pending ")"; pending = ""; next }
  /expect\(|waitFor|settled\(|\.idle\(|toPass|\.poll\(|^[[:space:]]*await [A-Za-z_][A-Za-z0-9_]*;?[[:space:]]*(\/\/.*)?$/ { pending = ""; next }
  /\.(click|dblclick|press|tap|check|uncheck|setChecked|selectOption|setInputFiles|dragTo)\(/ { pending = FNR }
' $files)
if [ -n "$cut" ]; then
  echo "✗ 동작 뒤에 아무것도 기다리지 않고 새로고침합니다(#417·#454). 동작 전에 건 waitForResponse 나 바뀐 화면을 기다린 뒤 새로고침하세요:"
  echo "$cut"
  exit 1
fi
echo "✓ 고정 시간 대기 없음 · 동작 뒤 기다림 없는 새로고침 없음"
