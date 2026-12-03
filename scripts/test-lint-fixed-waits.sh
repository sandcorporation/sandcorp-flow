#!/usr/bin/env bash
# lint-fixed-waits.sh 의 새로고침 검사 시험(#454) — 위반 예는 실패하고, 기다린 예·현재 스펙은 통과한다. docker 없이 돈다.
set -uo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d "${TMPDIR:-/tmp}/flow-lint-waits.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

FAILS=0
expect_exit() {  # 이름 기대코드 파일
  bash scripts/lint-fixed-waits.sh "$3" >"$tmp/out" 2>&1
  local rc=$?
  if [ "$rc" = "$2" ]; then echo "ok   $1"; else echo "FAIL $1 — 종료 $rc (기대 $2)"; sed 's/^/     /' "$tmp/out"; FAILS=$((FAILS+1)); fi
}
spec() {  # 파일이름 <본문 줄들은 표준입력>
  { echo "test('x', async ({ page }) => {"; cat; echo "})"; } > "$tmp/$1"
}

spec direct.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  await page.reload()
EOT
expect_exit '동작 바로 다음 reload 는 실패' 1 "$tmp/direct.spec.js"

spec between.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  const t = Date.now()
  await page.reload()
EOT
expect_exit '사이에 기다리지 않는 줄이 있어도 reload 는 실패' 1 "$tmp/between.spec.js"

spec goto.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  await page.goto(page.url())
EOT
expect_exit 'goto(page.url()) 새로고침은 실패' 1 "$tmp/goto.spec.js"

spec goto-between.spec.js <<'EOT'
  await page.getByLabel('이름').press('Enter')
  const url = page.url()
  await page.evaluate(() => 1)
  await page.goto(page.url())
EOT
expect_exit '사이 줄 둘 + goto(page.url()) 도 실패' 1 "$tmp/goto-between.spec.js"

spec waited.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  const t = Date.now()
  await expect(page.getByRole('status')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '저장' }).click()
  await page.goto(page.url())
EOT
# 마지막 둘(기다림 없이 한 번 더 클릭 뒤 goto)은 위반이라 따로 본다
head -n 5 "$tmp/waited.spec.js" > "$tmp/waited-ok.spec.js"; echo "})" >> "$tmp/waited-ok.spec.js"
expect_exit '기다린 뒤의 reload 는 통과' 0 "$tmp/waited-ok.spec.js"
expect_exit '기다린 뒤 다시 동작하고 goto(page.url()) 하면 실패' 1 "$tmp/waited.spec.js"

spec response.spec.js <<'EOT'
  const saved = page.waitForResponse((r) => r.url().includes('/save'))
  await page.getByRole('button', { name: '저장' }).click()
  await saved
  await page.reload()
EOT
expect_exit 'waitForResponse 를 await 한 뒤 reload 는 통과' 0 "$tmp/response.spec.js"

spec debug.e2e.spec.js <<'EOT'
  console.log('[metrics]', 1)
EOT
expect_exit 'e2e 시험의 console.log 는 실패(#514)' 1 "$tmp/debug.e2e.spec.js"

spec never-awaited.spec.js <<'EOT'
  const done = page.waitForResponse((r) => r.url().includes('/save'))
  await page.getByRole('button', { name: '저장' }).click()
  await page.reload()
EOT
expect_exit '약속을 만들기만 하고 await 하지 않은 채 reload 는 실패(#514)' 1 "$tmp/never-awaited.spec.js"

spec made-after.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  const done = page.waitForResponse((r) => r.url().includes('/save'))
  await page.reload()
EOT
expect_exit '클릭 뒤에 약속을 만들기만 하고 reload 는 실패(#514)' 1 "$tmp/made-after.spec.js"

spec late-listener.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  const done = page.waitForResponse((r) => r.url().includes('/save'))
  await done
  await page.reload()
EOT
expect_exit '클릭 뒤에 건 리스너를 await 해도 reload 는 실패(#514)' 1 "$tmp/late-listener.spec.js"

spec late-inline.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  await page.waitForResponse((r) => r.url().includes('/save'))
  await page.reload()
EOT
expect_exit '클릭 뒤에 곧바로 거는 waitForResponse 도 reload 는 실패(#514)' 1 "$tmp/late-inline.spec.js"

spec all-inline.spec.js <<'EOT'
  await Promise.all([page.waitForResponse((r) => r.url().includes('/save')), page.getByRole('button', { name: '저장' }).click()])
  await page.reload()
EOT
expect_exit '한 줄 Promise.all 로 같이 건 약속은 통과(#514)' 0 "$tmp/all-inline.spec.js"

spec all-multi.spec.js <<'EOT'
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/save')),
    page.getByRole('button', { name: '저장' }).click(),
  ])
  await page.reload()
EOT
expect_exit '여러 줄 Promise.all 로 같이 건 약속은 통과(#514)' 0 "$tmp/all-multi.spec.js"

spec other-var.spec.js <<'EOT'
  const done = page.waitForResponse((r) => r.url().includes('/save'))
  const other = fetchThing()
  await page.getByRole('button', { name: '저장' }).click()
  await other
  await page.reload()
EOT
expect_exit '다른 변수를 await 해도 걸어 둔 약속을 기다린 게 아니면 reload 는 실패(#514)' 1 "$tmp/other-var.spec.js"

spec settled.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  await settled(page)
  await page.reload()
EOT
expect_exit 'settled 뒤 reload 는 통과' 0 "$tmp/settled.spec.js"

spec waitok.spec.js <<'EOT'
  await page.getByRole('button', { name: '저장' }).click()
  const t = 1
  await page.reload() // wait-ok: 이유
EOT
expect_exit 'wait-ok 로 푼 줄은 통과' 0 "$tmp/waitok.spec.js"

{ echo "test('a', async ({ page }) => {"; echo "  await page.getByRole('button').click()"; echo "})"; echo "test('b', async ({ page }) => {"; echo "  await page.reload()"; echo "})"; } > "$tmp/boundary.spec.js"
expect_exit '다른 시험의 동작은 넘어가지 않는다' 0 "$tmp/boundary.spec.js"

bash scripts/lint-fixed-waits.sh >"$tmp/out" 2>&1
if [ "$?" = 0 ]; then echo "ok   현재 스펙은 통과"; else echo "FAIL 현재 스펙이 걸린다"; cat "$tmp/out"; FAILS=$((FAILS+1)); fi

if [ "$FAILS" != 0 ]; then echo "$FAILS 개 실패"; exit 1; fi
echo "lint-fixed-waits 시험 통과"
