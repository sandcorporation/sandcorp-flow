# 배포 (운영 서버(A1) 무중단 롤링) — flow.sandcorp.co.kr

실서버 **운영 서버**(Ampere A1, arm64, GPU 없음)에 무중단으로 배포하는 런북. main 병합을 GitHub Actions `release.yml`이 검사하고 **이미지를 굽고(arm64 실행기)
`production` 브랜치로 승격**하면, 배포 잡([Jenkinsfile](../Jenkinsfile))가 production push를 받아 **운영 서버에서 pull·교체만**
한다(#340, [ADR-0037](./adr/0037-actions-image-build-production-promote.md)). 파이프라인은 공용 Jenkins 라이브러리 `deploy-lib`(다른 사내 저장소, 비공개)의 `deployFromBranch`이고 이 저장소
Jenkinsfile은 값만 넘긴다. PR은 GitHub Actions([.github/workflows/pr-check.yml](../.github/workflows/pr-check.yml))가 검사한다(아래 「PR 검사」). 설계 근거는 [ADR-0015](./adr/0015-zero-downtime-rolling-deploy.md)(무중단 롤링)와
[ADR-0037](./adr/0037-actions-image-build-production-promote.md)(Actions 이미지 빌드·production 승격, #340)이다. [ADR-0036](./adr/0036-image-build-on-jenkins.md)은 Jenkins 이미지 빌드의 이전 설계 기록이다.

## 전체 흐름

운영 = **`production` 브랜치 머리**(#340, ADR-0037). main은 검사·이미지가 통과한 커밋만 production으로 앞으로(fast-forward) 옮기고,
Jenkins는 production만 배포한다.

```
PR → Actions PR 검사(pr-check.yml) 전 잡 초록 → main 병합
   │
   ▼  GitHub Actions release.yml (on push main)
[check]    pr-check.yml을 workflow_call로 — PR과 같은 잡 전부(migrate 검사만 PR 전용)
[image]    check와 병렬(#347, check 산출물에 기대지 않는다). image.yml — ubuntu-24.04-arm 네이티브, 이미지마다 matrix 잡 하나:
           ghcr.io/sandcorporation/sandcorp-flow-{api,admin,widget}:<sha>, 캐시 :buildcache(레지스트리)
[promote]  needs check·image. scripts/ci/promote.sh ff <sha> — production fast-forward만(강제 없음).
           production이 이미 더 새 판이면(늦게 끝난 옛 실행) 건너뜀
   │
   ▼  production push 웹훅 → 배포 잡 (Jenkinsfile → 라이브러리 deployFromBranch deployFrom: 'production')
[이미지 확인]  굽지도 검사하지도 않는다. 세 이미지 <sha>가 GHCR에 보이는지 짧게 확인(waitForGhcrImage)
[배포 on 운영 서버]  같은 잡 워크스페이스에서 scripts/deploy.sh(SANDCORP_IMAGE_SHA=<sha>)
                  실패하면 직전 성공 sha로 같은 스크립트를 SANDCORP_ROLLBACK=1(migrate 건너뜀)로 한 번 더 — 자동 롤백
   │
   ▼  pull → migrate → 정적 init swap → docker rollout(api·worker·worker-chat)
[NPM] 공개 443/TLS → <A1 호스트>:${NGINX_PORT} → 우리 nginx → api / SPA
```

- **CI·검사·이미지 빌드는 GitHub Actions 전용**이다. Jenkins는 `production`에서 승격된 Actions 이미지 태그를 GHCR에서 확인하고 운영 서버에서 배포만 한다. Jenkins의 `BUILD_ON=jenkins` 선택은 실패 처리하며, Actions가 막히면 release 실행을 재시도한다.
- release 권한: 워크플로 기본 없음, check `contents: read`, image `packages: write`(이 잡만, GITHUB_TOKEN), promote `contents: write`(이 잡만).
  `GITHUB_TOKEN`의 production push는 다른 워크플로를 깨우지 않고, 저장소 웹훅(Jenkins)만 깨운다. secrets는 쓰지 않는다.
- main의 PR 검사 캐시(gha)는 release의 check(workflow_call, `github.event_name`은 부른 쪽의 `push`)가 저장한다 — PR은 복원만 한다.
- 이미지 태그 = **git SHA**(불변 핀). `:latest`는 더 올리지 않는다 — 운영 compose는 `IMAGE_TAG`로 셋을 고정하니,
  운영 서버에서 compose를 손으로 부를 때도 `IMAGE_TAG=<sha>`를 준다(안 주면 옛 `:latest`를 받는다).
- 자동 롤백: 배포 스크립트가 실패하면(롤링·스모크) 직전 성공 빌드의 sha 이미지로 되돌린다. migrate는 되돌리지 않는다 —
  파괴적 migrate(열·표 지우기·바꾸기, null 불가 새 열에 `db_default` 없음)는 PR 검사가 막는다(원본 README).
- **작업 규칙**: PR은 `gh pr checks <PR> --watch`로 Actions 전 잡이 초록일 때만 병합한다. 병합 뒤 release가 검사·굽기·승격을 마치고(10분 남짓)
  Jenkins가 배포하므로 `wait-deploy.py --job <배포 잡> --pr <PR> --start-timeout 30`으로 기다린다(Jenkins는 병합 시각 뒤 첫 빌드 = production push 빌드,
  GitHub 길은 병합 커밋의 `deploy` 상태 — production 머리가 병합 sha와 같으니 둘 다 맞는다. 기본 10분이면 승격 전에 NO_BUILD로 끝날 수 있다).
  release가 깨졌으면 배포는 일어나지 않는다 — `gh run list --workflow release.yml -L 3`으로 본다.

### PR 검사

문서만 바뀐 PR은 무거운 잡을 건너뛴다(#691). 맨 앞 `plan` 잡이 `scripts/ci/changed.sh`(「문서」 정의는 거기 한 곳)로 PR의 바뀐 파일을 보고 전부 문서면 `docs_only=true`를 낸다. 시험·nginx·migrate·backend·openapi·e2e 잡은 `needs: plan` + 잡 수준 `if`로 건너뛰고(건너뛴 잡은 필수 검사에서 성공이다), 행렬 잡 `vite build`는 이름이 안 펼쳐지면 필수 검사가 안 뜨므로 잡은 돌고 단계만 건너뛴다. lint·쪼개기 금지 검사는 늘 돈다. workflow 전체에 `paths-ignore`를 걸지 않는다. push(main)·workflow_dispatch·workflow_call(release)은 늘 전체다. 문서는 저장소 루트·`docs/`·`scripts/`·`.scratch/`의 `*.md`뿐이다 — `backend/ admin/ widget/ e2e/` 아래 md는 Dockerfile `COPY . .`로 이미지에 들어가고, `docs/design`의 html·css도 문서가 아니다. 시험이 md를 읽게 되면 `changed.sh`에서 뺀다(`scripts/ci/test-changed.sh`가 사례를 지킨다).

**백엔드 시험 고르기(#712)** — 백엔드 시험은 `backend/tests/by_app/<앱>/`(한 앱만 보는 것)과 `backend/tests/shared/`(여러 앱·배포·설정·kit 계약)에 있다. PR에서 앱 코드·앱 시험만 바뀌면 `shared` + 바뀐 앱 + 그 앱을 직접 import 하는 앱의 시험만 돈다. `core`·마이그레이션·설정·conftest·공용 도우미·공용 시험·의존성·그 밖의 파일이 바뀌면 전체이고, 여러 앱이면 합이다. 화면(`admin/`·`widget/`·`e2e/`)과 문서는 고르기에 영향이 없다(그것만 바뀌면 전체). push(main)·release는 늘 전체다. 규칙과 의존 표(실행 때 코드의 `apps.<앱>` 참조에서 뽑는다)는 `scripts/ci/backend_select.py` 한 곳, `plan.sh`가 `backend_tests`로 넘긴다. 사례와 시험 배치 검사(앱 자리 시험은 그 앱이 참조하는 앱만 본다)는 `scripts/ci/test-plan.sh`.

**PR 검사 속도 개선(#694)** — 다른 저장소에서 효과를 잰 것을 옮겼다.
- **초안 PR은 가벼운 칸만**: `pull_request.types`에 `ready_for_review`가 있고, `plan` 잡이 `scripts/ci/plan.sh`(정의는 거기 한 곳, `test-plan.sh`가 사례를 지킨다)로 어느 잡을 돌릴지 `docs_only`·`vitest`·`backend`·`full` 출력으로 낸다. 초안이면 lint·쪼개기 금지 검사(늘)와 바뀐 앱의 시험(admin·widget → ③ vitest, backend·fake_llm → ② pytest, 그 밖의 경로는 둘 다)만 돌고 nginx·migrate·openapi·e2e·vite build 는 건너뛴다. 「Ready for review」를 누르면 전체가 돈다. 문서만 바뀐 PR은 초안이든 아니든 위 #691 대로다.
- **결과 잡 `pr-check`**: 마지막 판정 잡 하나. 돌아야 할 잡은 `success`, 계획이 건너뛰게 한 잡만 `skipped`여야 통과한다(`scripts/ci/verdict.sh`, `test-verdict.sh`) — 실패·취소·「돌아야 하는데 건너뜀」은 통과가 아니다. 취소된 실행에서도 돈다. 지금 브랜치 보호(ruleset)의 필수 검사는 잡 이름을 하나씩 건 채라 그대로 두고, `pr-check`를 필수 검사로 바꾸는 것은 ruleset 을 고치는 후속이다.
- **한 잡이 실패하면 나머지 취소**: 시험 잡마다 뒤따르는 작은 취소 잡(`cancel-<잡>`, `needs: <잡>`·`if: always() && failure`, 그 잡에만 `actions: write`, 단계 하나 `gh run cancel`)이 실행 전체를 취소한다. 잡 안 단계로 두면 실패한 잡 자신이 cancelled 로 닫혀 `--log-failed`·「처음 실패」가 그 잡을 못 찾는다(확인 run 47248047894). 성공한 실행에서는 취소 잡이 모두 skipped 이고, release.yml 이 부른 실행(push)에서는 돌지 않는다(스스로 취소하면 승격이 거짓 실패). 취소 잡은 `pr-check` 판정 대상(needs)이 아니다. 예전 「빨리 멈춤」 감시 잡은 run 내내 실행기 하나를 쥐고 판정에도 안 끼어 지웠다. 취소된 실행에서도 `pr-check`(`if: always()`, `actions: read`)가 돌아 취소를 실패로 읽고 처음 실패한 잡을 요약 첫 줄·주석으로 낸다(`scripts/ci/fail_fast.py summary`, 시험 `test_fail_fast.py`). 포크 PR은 토큰이 읽기 전용이라 취소가 403 이고(`continue-on-error`) 그때는 끝까지 돈다. 맞바꿈: 실패가 둘인 PR은 하나만 먼저 보인다.
- **release 재시험 제거**: `pr-check`가 전체(full)로 통과하면 PR 머지 결과의 트리를 `tested-tree-<트리 sha>` 아티팩트(7일)로 남긴다. release 의 `plan` 잡(`scripts/ci/release-skip.sh`, `test-release-skip.sh`)이 병합 커밋의 트리와 PR 머리의 통과한 실행·아티팩트를 맞춰 보고, 같으면 `check`를 건너뛴다(스쿼시라 sha 는 달라서 트리로 본다). 기준 브랜치가 검사 뒤에 움직였거나 API 가 하나라도 실패하면 검사를 돌린다. 이미지·승격은 그대로이고 `promote`는 `check`가 건너뛰어진 것을 `plan`이 skip 으로 판정했을 때만 통과로 읽는다. 빌드 캐시 저장은 `build-cache.yml`로 떼어 release 가 따로 부른다 — check 를 건너뛰어도 캐시는 저장된다(손으로도 돌릴 수 있다).
- **시험 DB**: `db-test`는 이미 tmpfs 데이터 디렉터리 + `fsync`·`synchronous_commit`·`full_page_writes` 끔이었고(#521) `jit=off`를 더했다. MySQL 은 이 저장소에 없다.

GitHub Actions 워크플로 [.github/workflows/pr-check.yml](../.github/workflows/pr-check.yml)(#317·#320)이 `staging` 대상이 아닌 PR의 열기·push마다(`pull_request.branches-ignore: [staging]`, #367 — staging→main PR은 전체 검사를 돈다. staging 대상 PR에는 [public-names.yml](../.github/workflows/public-names.yml)이 공개 이름 검사만 돌린다, #621. 시험 쪼개기 금지 검사기는 `scripts/ci/split-lint.py`에 고정판을 둔다. 그리고 main push에는 release.yml이 workflow_call로 불러)
GitHub 호스팅 실행기에서 PR 머지 결과로 잡을 나란히 돌린다: ① lint·deploy.sh·runtime-config·promote.sh(`CHECK_ONLY=lint`) · ② backend pytest(`backend`) ·
③ admin·widget vitest·typecheck(`vitest`) · ④ OpenAPI·orval 드리프트(`openapi`) · ⑤ nginx 계약 시험(`nginx`) · ⑥ e2e(`e2e`) ·
파괴적 migrate 검사([scripts/ci/migrate-guard.sh](../scripts/ci/migrate-guard.sh)·`.py` — 원본의 사본) · admin·widget `vite build`.
각 잡은 `scripts/ci/check.sh`를 `CHECK_ONLY`로 부르고, compose 프로젝트를 실행마다 따로(`flow-check-…`) 띄우고 끝나면 지운다.
① 잡의 첫 단계는 PR 출발 갈래가 `exp/`로 시작하면 실패시킨다(실험 갈래는 병합하지 않는다 — 운영에 들이기로 정해졌으면 평소 갈래에서 PR을 다시 낸다, #364). main push(release의 workflow_call)에서는 건너뛴다.
backend·openapi·e2e 잡은 이미지 레이어를 buildx 빌드 캐시 `type=gha`(이미지별 scope `flow-*`, `mode=max`)로 받는다 — 실행기 docker에 containerd 이미지 저장소를 켜고(기본 docker 드라이버가 gha 캐시를 쓰게), `docker/bake-action`이 `docker-compose.test.yml`을 읽어 데몬의 빌드 캐시를 데우면 `check.sh`의 `compose build`가 같은 데몬에서 맞힌다. e2e의 backend 서비스 넷(api·worker·chat-worker·events)은 api-e2e가 구운 이미지 하나(`E2E_BACKEND_IMAGE`, `check.sh`가 실행마다 이름을 주고 끝에 지운다)를 함께 쓴다(#332). 시험 잡은 캐시를 복원만 하고, 저장은 따로 둔 「빌드 캐시 저장」 잡이 PR이 아닌 실행(release의 workflow_call = main push, 손으로 돌린 실행)에서만 한다(#686 — 식은 캐시를 올리는 시간이 ⑥ 한도를 넘겼다. 이 잡은 `continue-on-error`라 검사·승격을 막지 않는다). PR은 main 캐시를 복원한다. 첫 저장(main run 42560000966) 뒤 저장소 캐시 합계는 약 2.0GB다(한도 10GB). bake 의 이미지 내보내기와 캐시 저장은 zstd level 1 로 압축한다(#686 — gzip 은 e2e 이미지 하나를 내보내는 데 20초대가 들었다). `gh cache list`·`gh api repos/{owner}/{repo}/actions/cache/usage`로 본다.
⑥ e2e 잡은 하나다(#561) — 스택 하나에서 Playwright 워커 1 로 전체를 돈다. 한 잡 안 병렬 일꾼(Playwright `workers`, admin·widget vitest `maxWorkers`)도 시험 쪼개기라 1 로 고정한다(#625). 러너 이미지는 node slim 에 headless chromium 하나이고(`e2e/Dockerfile`), 받아 쓰는 인프라 이미지(pgvector·redis·nginx)는 bake 와 나란히 미리 받는다. 리포터는 `list`라 잡 로그에 시험마다 걸린 시간이 찍힌다(2초 넘는 시험 찾기). 영상 녹화는 기본으로 끈다(`E2E_VIDEO`로 켠다 — `retain-on-failure`도 모든 시험을 녹화·인코딩한 뒤 버려 CPU를 먹었고 CI는 결과물을 올리지 않는다), `e2e/global-setup.js`가 판 첫머리에 admin `/try` 편집기·widget·api를 한 번 데워 새 스택 첫 시험의 첫 화면 로드를 시험 시간 밖으로 뺀다(#343). `api-e2e` 는 한 Django 프로세스에서 migrate·시드·시드 대역을 돌리고 그 프로세스가 uvicorn 을 띄운다(`e2e/boot/boot.py`, #648·#686) — `manage.py` 를 따로 띄우면 건마다 Django 를 다시 부른다. 워커 둘은 api 가 시작하면 함께 뜬다.
시험 시간을 위해 시험 환경만 다르게 둔 것(#686): e2e 브라우저는 Google Fonts 두 호스트를 이름 풀이에서 끊어 대체 글꼴로 그린다(`e2e/no-external-fonts.js` — 글꼴 치수에 결과가 달린 `try-phone.spec.js`만 풀고 받는다). 시험 DB 는 비밀번호 확인을 끄고(`trust`), e2e 의 admin `vite preview` 는 압축하지 않는다(`E2E_UNCOMPRESSED_PREVIEW`). backend 이미지(운영·시험)의 의존성 설치는 고정판 uv 로 한다(설치되는 패키지는 pip 와 같다). admin vitest 는 `threads` 풀과 의존성 사전 번들(`deps.optimizer.web`)을 쓰고, DOM 이 필요 없는 `.test.ts` 는 `node` 환경이다.
파괴적 migrate 검사는 원본의 **사본**이다(#455). 두 파일 머리말(`# 사본` 두 줄)에 원본 커밋과 머리말을 뺀 본문의 sha256 이 적혀 있고, ① 잡의 `scripts/ci/test-migrate-guard-copy.sh` 가 본문 해시가 머리말과 같은지 본다 — 사본을 손으로 고치면 실패한다(원본을 먼저 고친다). CI 는 원본에 접근하지 않는다. 원본이 바뀌면 원본에 접근할 수 있는 사람이 `bash scripts/ci/sync-migrate-guard.sh <원본 폴더> <원본 커밋>` 으로 받아 머리말을 새로 쓴다(`--check` 는 해시만 본다).
트리거는 `pull_request`·`workflow_call`(release)뿐(`pull_request_target` 금지), 권한 `contents: read`, secrets 없음, 액션은 커밋 SHA 고정이다.
`sandcorp-authkit`은 공개 sandcorp-auth에서 git+https로 받으므로 자격이 필요 없다. 병합 조건은 **전 잡 초록**(`gh pr checks <PR> --watch`).
로컬에서 `bash scripts/ci/check.sh`, 일부만 `CHECK_ONLY="backend vitest" bash scripts/ci/check.sh`.

#### job 시간 4분

flow 는 job 하나가 4분 안이다(대표 2026-12-04, 규모가 커서 3분에서 올렸다). `timeout-minutes`가 지키고 plan(2분)·pr-check 판정(3분)만 짧다. matrix·샤드·xdist 로 쪼개 맞추지 않는다 — 한도에 닿으면 timeout 을 올리지 말고 시험·기동·이미지 자체를 줄인다(`vite build`의 matrix 는 서로 다른 앱 둘이라 해당 없다). 예외는 ⑥ e2e 하나다.

| 예외 job | 한도 | 실행(2026-12-04) | 이슈 |
| --- | --- | --- | --- |
| ⑥ e2e(`e2e`) | 5분 | 잡 전체 230·207·192초(#710 실측, 시험 315건, 일꾼 1; 시험 본문 161~179초) | #561 · 후속 #648 |

e2e 는 5분이다(대표 2026-12-04: 기법을 다 넣고도 4분을 넘으면 5분). CI 기법 47개를 대조해 쓰지 않던 것을 한 PR 에 넣었고(#708: 느린 두 시험을 화면 대신 API 로 준비, admin 서빙을 vite preview 에서 nginx 로, 이미지 다이제스트 고정, `--assert=plain`, actionlint·잡 한도 검사·느린 시험 요약), #710 이 내용 해시 이미지(B8)·구운 DB(A10)·@nightly 폭 행렬(D5)을 더한 뒤 실측(같은 트리 PR 실행 셋, 첫 실행은 이미지 굽기 포함)은 230·207·192초로 첫 실행이 225초를 넘어 5분을 유지한다. 다른 잡은 모두 240초 안이다(최댓값 ③ vitest 192초, ② 백엔드 177초). trace 는 기본으로 끈다 — 켜면 시험 315건을 모두 기록해 시험 단계가 186·209초(끄면 137·152·188초)라 `E2E_TRACE=retain-on-failure` 로만 켠다. (이전 예외였던 ② backend·③ vitest 는 4분이 기준이 되어 예외가 아니다 — 후속 #563·#649.)
같은 sha 도 실행기에 따라 1.3배 남짓 흔들린다 — 한도 가까이 붙은 job 은 느린 실행기까지 본다.
`staging` 대상 PR 은 전체 검사를 돌지 않아, 그 사이 늘어난 시험 시간은 staging→main PR 에서 처음 재진다(#686).

#### CI 기법 67개 상태(#710)

정본 `ci-techniques.md`의 67개를 모두 「씀」 또는 「해당 없음(까닭)」으로 적는다. 까닭은 (a) 이 저장소에 그 대상이 없다, (b) 켜고 끈 실측이 느려진다고 나왔다, (c) 대표 결정 — 셋뿐이다. ★은 #710 이 바꾼 줄이다.

| ID | 상태 | 근거 |
| --- | --- | --- |
| A1 | 씀 | `docker-compose.test.yml:45` fsync·synchronous_commit·full_page_writes 끔, 자료는 tmpfs |
| A2 | 씀 | `docker-compose.test.yml:50` pg_isready, `:55` start_interval 500ms |
| A3 | 해당 없음(a) | 백엔드 pytest 는 한 프로세스(`scripts/ci/check.sh:111`, xdist 없음)라 시험 DB 를 한 번만 만든다(`backend/tests/conftest.py:94` `django_db_setup`). 템플릿 복제는 병렬 일꾼이 각자 DB 를 만들 때만 이득이다 |
| A4 | 해당 없음(a) | 비밀번호를 저장하지 않는다 — 로그인은 sandcorp-auth(`backend/apps/tenants/models.py:46`) |
| A5 | 해당 없음(a) | A4 와 같다 |
| A6 ★ | 씀 | `backend/tests/conftest.py:73` 세션 시작에 URLconf 를 미리 읽는다 |
| A7 | 씀 | `backend/tests/conftest.py:22` fast_flush |
| A8 | 씀 | `backend/tests/conftest.py:522` TEST_CPU_LIMIT(기본 1.0초) |
| A9 | 씀 | `backend/tests/conftest.py:57` `_preload_heavy_modules` |
| A10 ★ | 씀 | `scripts/ci/e2e-db-bake.sh`, `docker-compose.ci-e2e-db.yml` — 마이그레이션까지 구운 DB 이미지(내용 해시 ghcr). 로컬 켜고 끈 `up --wait api-e2e` 5.3초 대 6.3초 |
| A11 | 씀 | `backend/pytest.ini:10` `-m "not real_embedding"` |
| A12 ★ | 씀 | `backend/tests/conftest.py:83`·`backend/tests/network_guard.py` — 시험 안 바깥 이름 풀이 차단(`test_network_guard.py` 22건) |
| B1 | 씀 | 캐시 저장은 `.github/workflows/build-cache.yml:50`(main push)만, PR 은 `cache-from` 복원만 |
| B2 | 해당 없음(a) | corepack 을 쓰지 않는다(npm) |
| B3 | 씀 | admin·widget e2e 이미지는 소스 디렉터리 git 트리 id 를 키로(`scripts/ci/pr-images.sh:48`) + 레이어 캐시 |
| B4 | 해당 없음(a) | mypy 없음, uv 는 이미지 빌드 안에서만 돈다(`backend/Dockerfile.test`) |
| B5 | 씀 | `scripts/ci/check.sh:81` 브라우저 판 = lock 판 |
| B6 | 씀 | `.github/workflows/pr-check.yml:30` `FLOW_CHECK_IMG` 고정 이름, artifact 로 넘기지 않는다 |
| B7 | 씀 | `pr-check.yml:181` containerd 저장소, `:208` zstd, bake gha 캐시 |
| B8 ★ | 씀 | `scripts/ci/pr-images.sh`(받기→없는 것만 bake→배경 올리기→기다리기), `pr-check.yml:198·257·323`. 자격은 `GITHUB_TOKEN` 의 `packages: write` 뿐(잡 권한 3곳 + `release.yml` check) |
| B9 ★ | 씀 | backend 잡이 `db-test redis-test` 를 배경으로 미리 받는다(`pr-check.yml` backend 잡) |
| B10 ★ | 씀 | `backend/Dockerfile`·`backend/Dockerfile.test`·`admin/Dockerfile`·`widget/Dockerfile`·`docker-compose.test.yml`·`docker-compose.yml` 기본 이미지 `@sha256` 고정 |
| B11 | 씀 | `.github/workflows/image.yml:34` arm64 네이티브 + `:76` 레지스트리 buildcache |
| B12 | 해당 없음(a) | 실행기에서 uv sync·도구 설치를 하지 않는다 |
| B13 | 씀 | `backend/requirements.txt:40` 공개 저장소를 git+https 로 받는다(키 없음) |
| C1 | 씀 | `scripts/ci/check.sh:55` lint-fixed-waits |
| C2 | 씀 | compose healthcheck + `up --wait`(고정 sleep 없음) |
| C3 | 씀 | lint·vitest·nginx·backend·openapi·e2e 가 잡으로 나란히 돈다 |
| C4 ★ | 씀 | `scripts/ci/check_test_clock.py` + `test_clock_baseline.json`(늘어나지 않는 기준선), `pr-check.yml:107` |
| C5 | 씀 | e2e 스택(db·redis·fake-llm·api·admin·widget)이 depends_on·healthcheck 로 한꺼번에 뜬다 |
| D1 | 씀 | `e2e/playwright.config.js:10` 3초, `:11` retries 0, `:18` workers 1 |
| D2 | 해당 없음(b) | trace retain-on-failure 를 켜면 시험 단계가 +50초(주석 `e2e/playwright.config.js:27`). 실패를 볼 때만 `E2E_TRACE` |
| D3 | 씀 | admin·widget 은 빌드본 서빙(`e2e/Dockerfile`·`admin/Dockerfile`) |
| D4 | 씀 | `fake_llm` 결정적 가짜(`docker-compose.test.yml`) |
| D5 ★ | 씀 | PR 은 `--grep-invert @nightly`(`docker-compose.ci.yml`), 390폭 변형 3건에 `@nightly`, 밤 잡 `.github/workflows/e2e-nightly.yml` |
| D6 | 씀 | `e2e/playwright.config.js:22` `NO_EXTERNAL_FONTS_ARG` |
| D7 | 씀 | `e2e/Dockerfile:10` `--only-shell chromium` |
| D8 | 씀 | `pr-check.yml:357` slowest 요약, `:360` 실패 때만 artifact |
| D9 | 해당 없음(b) | 공식 Playwright 이미지는 압축 929MB, 지금 러너 이미지는 330MB(2.8배 바이트) — 바이트 실측이고 초 실측은 아니다. #561 은 대표 결정이 아니라 설계 판단이었다 |
| D10 | 해당 없음(a) | e2e 가 조각이 아니라 한 잡이다 |
| D11 | 해당 없음(c) | 대표 결정 |
| E1 ★ | 씀 | `backend/pytest.ini:13` 시험당 10초, `conftest.py:577` `FLOW_TEST_DEADLINE`(잡 시작 +215초 마감) |
| E2 ★ | 씀 | `scripts/ci/check.sh:112` `--random-order`, `pytest.ini:10` `--assert=plain`. 순서 의존이던 `test_observability` 는 고쳤다 |
| E3 | 씀 | `pr-check.yml:225` 느린 시험 요약 |
| E4 | 씀 | `pr-check.yml:105` `check_timeouts.py` |
| E5 | 씀 | 잡 4분, 예외는 e2e 하나(위 표) — 실측 230·207·192초, 대표 결정(기법을 다 넣고도 225초를 넘으면 5분)으로 e2e 5분 |
| F1 | 씀 | `pr-check.yml:38` plan 잡(`scripts/ci/plan.sh`) |
| F2 | 씀 | `pr-check.yml:61` 초안은 가벼운 칸만 |
| F3 | 씀 | `pr-check.yml:507` `pr-check` 결과 잡(`verdict.sh`) |
| F4 | 씀 | `pr-check.yml:395~` `cancel-<잡>` |
| F5 ★ | 씀 | `pr-check.yml:45` plan, 취소 잡 `ubuntu-slim`. 판정 잡은 python 이 필요해 일반 러너 |
| F6 | 씀 | `pr-check.yml:102` split-lint |
| F7 | 씀 | `pr-check.yml:160` migrate-guard, 사본 해시 확인 `scripts/ci/test-migrate-guard-copy.sh` |
| F8 | 해당 없음(c) | 대표 결정 |
| F9 | 씀 | `pr-check.yml:104` actionlint |
| F10 | 씀 | `pr-check.yml:75` exp/ 갈래 차단 |
| F11 | 씀 | `pr-check.yml` 통과 증거 `tested-tree-<트리>` 아티팩트 |
| F12 | 해당 없음(c) | 대표 결정 |
| F13 | 씀 | `scripts/ci/test-*.sh`·`test_ci_tools.py`(★ `test-pr-images.sh` 추가) |
| F14 | 씀 | `pr-check.yml:23` concurrency cancel-in-progress |
| F15 | 씀 | 액션 SHA 고정, `persist-credentials: false`(`pr-check.yml:55`), 잡별 최소 권한 |
| F16 | 씀 | `pr-check.yml` openapi 잡의 `gen-admin-api` 드리프트 검사 |
| G1 | 씀 | `release.yml:48` `release-skip.sh` 같은 트리면 check 건너뜀 |
| G2 | 씀 | `release.yml:81` `concurrency` |
| G3 | 씀 | `release.yml` check ∥ image → promote |
| G4 | 해당 없음(c) | 대표 결정 |
| G5 | 씀 | `scripts/ci/promote.sh:49~65` 이미 앞선 커밋이 승격돼 있으면 건너뜀 |

- Jenkins 멀티브랜치 PR 검사 잡은 2026-11-09에 폐기했다. `Jenkinsfile.pr`와 멀티브랜치 설정 사본을 제거했으며 PR 검사·테스트는 GitHub Actions만 실행한다. 배포 잡도 검사하지 않는다(release의 check가 한다, #340).
- A1은 **arm64·CPU 전용** — ollama·paddle 없음(임베딩·OCR은 per-Tenant Provider / Vision OCR).

### 잡 파라미터

| 이름 | 기본 | 뜻 |
|---|---|---|
| `BUILD_ON` | `actions` | Actions가 빌드하고 `production`으로 승격한 이미지만 배포. `jenkins` 선택은 fail-closed로 거부한다. |
| `ROLLBACK_SHA` | 빈 값 | 채우면 빌드 없이 그 커밋의 이미지로 배포(이미 배포한 sha여도 다시). production은 그대로 |

파라미터·트리거는 라이브러리가 정한다(공용 라이브러리 README 「승격 브랜치에서 배포」).

## 무중단 메커니즘

| 요소 | 방법 |
|---|---|
| 앱 교체 | **`docker rollout`**(start-first): 새 컨테이너 → `/api/health?scope=ready`(db·redis) 통과 → 옛 것 드레인. **api·worker·worker-chat만**. db·redis·nginx는 싱글톤. |
| 프록시 수렴 | nginx **동적 resolver**(`127.0.0.11 valid=5s`) + 변수 `proxy_pass` → rollout로 바뀐 api IP를 reload 없이 ~5s 수렴. |
| nginx 재생성 가드(#302) | 실행 중 nginx의 `nginx.conf`가 repo와 다르면 `--force-recreate`(단일 파일 bind mount는 inode 교체라 compose가 못 봄). 같을 때도 force 없는 `up -d --no-deps nginx`를 불러 compose가 **서비스 정의(포트·볼륨·환경) 변경**을 스스로 반영한다(#300 포트 바인딩 사례). `IMAGE_TAG`는 nginx 정의에 없어 api 태그만 바뀐 배포는 no-op(무중단). |
| 기반 이미지 고정(#360) | `deploy.sh`는 우리 앱 이미지(ghcr: api·worker·worker-chat·events·widget-init·admin-init)만 pull한다. db·redis·nginx 이미지는 compose에 `태그@sha256:…`로 고정돼 상류가 같은 태그로 새 이미지를 내도 배포가 받지 않고 컨테이너를 다시 만들지 않는다. 떠 있는 컨테이너가 image 문자열만 다르고 같은 이미지(ID)·같은 정의면 `up`을 건너뛰고 로그에 `<서비스> 유지`를 남긴다(태그 → 태그@digest 첫 고정 때 compose가 해시 차이로 재생성하는 것을 막음). migrate `run`은 `--no-deps`(run도 의존을 재생성한다). 재생성되면 로그에 `생성/재생성됨`. |
| 마이그레이션 | **expand/contract** — migrate를 rollout보다 먼저. 옛/새 코드가 공존해야 하므로 컬럼 drop/rename·즉시 NOT NULL 금지. |
| 워커 드레인 | `stop_grace_period`(api 30s·worker 120s·worker-chat 60s). 배치(Celery)는 `acks_late=True`+`reject_on_worker_lost`로 SIGKILL돼도 재배달(전제: ingest 멱등 — 결정적 ID + upsert). chat(taskiq)은 `ListQueueBroker` pop=소비라 재배달 없음(at-most-once, 중복 응답 방지) — SIGTERM 후 신규 수신을 멈추고 진행 중 응답(LLM ~30s)을 마치도록 드레인. |
| 정적 SPA | init이 dist를 볼륨에 복사(additive). Vite content-hash라 in-flight 세션 안전. |

### 최초 async 컷오버(1회)

gunicorn/gevent→uvicorn + Celery worker-chat→taskiq로 전환하는 **첫 배포**만 특수하다. 서비스명
(`api`·`worker-chat`)은 유지하므로 `docker rollout`이 컨테이너를 in-place start-first로 교체한다.
주의점:
- **chat 큐 전환**: 옛 celery `chat` 리스트에 남아 있던 in-flight 작업은 새 taskiq 워커가 읽지
  않는다(다른 redis 키). 비멱등 at-most-once라 유실 시 방문자가 재전송하면 되므로 허용. 컷오버는
  유휴 시각에 권장.
- **스모크**: `/api/health`(uvicorn) + chat 1턴(slug 위젯으로 SSE 토큰 수신 확인)을 수동 검증.
- 이후 배포부턴 일반 무중단 롤링과 동일하다.

## 저장소 파일

| 파일 | 역할 |
|---|---|
| [Jenkinsfile](../Jenkinsfile) | 배포 잡: 라이브러리 `deployFromBranch`에 넘기는 값(Actions 이미지 3개·배포 스크립트) |
| [.github/workflows/pr-check.yml](../.github/workflows/pr-check.yml) | PR 검사(GitHub Actions): `check.sh` 단계별 잡 + 파괴적 migrate + vite build |
| [scripts/ci/check.sh](../scripts/ci/check.sh) | PR 검사·배포 전 검사(로컬 Docker 시험 전부) |
| [scripts/test-deploy.sh](../scripts/test-deploy.sh) | `deploy.sh` 시험(가짜 docker — 이미지 태그·자동 롤백 때 migrate 건너뜀) |
| [docker-compose.prod.yml](../docker-compose.prod.yml) | A1 스택 — GHCR 이미지, `${IMAGE_TAG}` 핀, healthcheck·stop_grace·메모리 limit, nginx를 `${NGINX_PORT}`로 노출(NPM 연결용) |
| [backend/nginx/nginx.prod.conf](../backend/nginx/nginx.prod.conf) | 동적 resolver + SSE + SPA 서빙, NPM의 `X-Forwarded-Proto` 보존 |
| [scripts/deploy.sh](../scripts/deploy.sh) | A1에서 앱 이미지만 pull→migrate(자동 롤백 땐 건너뜀)→init swap→rollout→스모크 |

## 1회 설정

### A1 호스트
**배포 디렉터리 = 배포 잡의 워크스페이스**다(따로 clone하지 않는다). Jenkins 에이전트
컨테이너에 `/opt` 마운트가 없어서다.
- 에이전트 안 경로: `/home/jenkins/agent/workspace/<배포 잡>`(= `$WORKSPACE`). 호스트 실경로: `/var/jenkins_home/workspace/<배포 잡>`.
- **전제: 호스트에 심볼릭 링크 `/home/jenkins/agent/workspace → /var/jenkins_home/workspace`**. compose는 상대
  bind mount(`backend/nginx/nginx.prod.conf` 등)를 에이전트 안 절대경로로 풀어 호스트 docker 데몬에 넘기므로,
  호스트에도 같은 경로가 있어야 같은 파일이 붙는다. 링크가 없으면 nginx가 설정 없이 뜬다.
- `.env`·`media`는 워크스페이스에 상주한다(Clean before checkout 끔이라 SCM 체크아웃이 지우지 않는다).

```bash
# 1) .env 작성 — 워크스페이스(호스트 경로)에 템플릿 복사 후 채운다 (아래 "환경변수" 참조). 이미지·git에 절대 포함 금지
cd /var/jenkins_home/workspace/<배포 잡>
cp .env.prod.example .env && chmod 600 .env && vi .env
#    NGINX_PORT를 비어 있는 호스트 포트로 정한다(운영 포트는 비공개 운영 문서). NPM이 이 포트로 붙는다. 운영 서버 보안목록엔 열지 말 것.

# 2) GHCR pull 인증 (classic PAT, read:packages, org면 SSO authorize)
echo "<PAT>" | docker login ghcr.io -u <github-user> --password-stdin
```

### Jenkins (A1, 도커로 구동)
- **이미지**: docker CLI + `docker compose` v2 + **`docker rollout` 플러그인** + git + python3 포함하게 빌드(`/usr/local/lib/docker/cli-plugins/docker-rollout`에 전역 설치).
- **`docker rollout` 플러그인은 에이전트(빌드 실행 유저) 쪽에 설치**한다: 운영은 `/root/.docker/cli-plugins/docker-rollout`.
  확인은 `docker rollout --help | grep 'Rollout new Compose'` — 플러그인이 없으면 `docker rollout --help`가 docker 일반 도움말을 **exit 0**으로 내서
  「있음」으로 오판한다(첫 배포 build 2가 이걸로 롤링 단계에서 실패). `scripts/deploy.sh`도 시작할 때 같은 grep으로 확인하고 없으면 migrate 전에 멈춘다.
- **배포 잡(파이프라인)**: 잡 설정(XML)은 공개 저장소에 두지 않는다 — 비공개 운영 문서에 있다.
  - Pipeline script from SCM: `git@github.com:sandcorporation/sandcorp-flow.git`(자격은 비공개 운영 문서), 브랜치 `*/production`(#340 전에는 `*/main`), Script Path `Jenkinsfile`.
  - 트리거(GitHub hook)·동시 실행 금지·파라미터는 라이브러리 `deployFromBranch`가 정한다.
  - **Manage Jenkins → Security → Git Host Key Verification → "Accept first connection"**.
  - 배포 단계는 운영 서버 노드의 잡 워크스페이스에서 돈다. 파이프라인의 `checkout scm`은 추적 파일만 바꾸므로 `.env`·`media`는 그대로다.
- **빌드 노드 자격은 필요 없다.** Jenkins는 이미지 빌드·GHCR 쓰기를 하지 않는다. 운영 서버의 Docker 로그인은 GHCR **읽기** 권한만 쓴다. 알림 자격은 기존대로 사용한다(자격 ID는 비공개 운영 문서).
- **GHCR login**: Jenkins 컨테이너 안(빌드 실행 유저)에서 1회. 컨테이너를 자주 재생성하면 Execute
  shell 맨 앞에서 Credential로 매번 login하는 게 견고: `echo "$GHCR_PAT" | docker login ghcr.io -u "$GHCR_USER" --password-stdin`.

### NPM (Nginx Proxy Manager)
- **Proxy Host** 추가: Domain = 서비스 도메인, Forward → **`<A1 호스트 IP>`** : **`${NGINX_PORT}`**(기본 8080).
  - NPM이 컨테이너면 호스트 도달에 호스트 LAN IP를 쓰거나 `host.docker.internal`(NPM에 `extra_hosts: host-gateway`) 사용.
- ☑ **Websockets Support**, **SSL**(Let's Encrypt 발급).
- **Advanced**(SSE 버퍼링 방지):
  ```nginx
  proxy_buffering off;
  proxy_request_buffering off;
  proxy_read_timeout 3600s;
  ```

### GitHub
- Actions 워크플로: `pr-check.yml`(PR 검사), `release.yml`(main push → 검사·이미지·승격), `image.yml`(release가 부른다, 수동 실행 가능). 모두 GitHub 호스팅 실행기, secrets 없음(GITHUB_TOKEN만).
- GHCR 패키지 `sandcorp-flow-{api,admin,widget}`은 Actions(GITHUB_TOKEN)가 만들고 저장소에 연결된다 — Jenkins 개인 토큰이 먼저 만든 패키지면 `permission_denied`라 지우고 다시 만든다(#340 첫 실행).
- `production` 브랜치: ruleset으로 강제 push·삭제 금지. Actions promote 잡만 fast-forward한다(사람은 push하지 않는다).
- 웹훅 `https://<jenkins-host>/github-webhook/`(push)만 있으면 된다.
- A1 pull용 **classic PAT**(`read:packages`)만 A1의 `docker login`에 사용(org면 SSO authorize).

### 기반 이미지 올리기(db·redis·nginx)

PR로만 올린다. `docker-compose.prod.yml`의 image를 `태그@sha256:<digest>`로 바꾼다 — 태그는 사람이 읽을 버전, digest가 실제로 받는 이미지다(`docker buildx imagetools inspect <이미지>:<태그>`의 `Digest`, 멀티아키 인덱스 digest). PR 검사의 `scripts/test-deploy.sh`가 비-ghcr image의 digest 고정과 pull 대상에 기반 서비스가 없음을 본다. 병합된 배포에서 그 서비스만 다시 만들어진다(db는 짧은 재시작 — 연결 오류가 잠깐 난다). pgvector의 PostgreSQL 메이저(pg16→pg17)는 데이터 디렉터리가 호환되지 않으므로 digest만 바꾸지 않는다(덤프·복원 절차 별도).

## 메모리 상한 (`docker-compose.prod.yml`)

운영 박스는 이미 컨테이너 55개가 도는 A1(4코어, 여유 메모리 약 8.7G)이라 이 스택은 **합계 약 3.2G 이하**로 묶는다.
유휴 실측은 x86 로컬 빌드로 한 `docker stats`(전 서비스 기동·health 40회 호출 뒤): 합계 약 0.8G.

| 서비스 | 상한 | 유휴 실측 | 근거 |
|---|---|---|---|
| db (pgvector) | 512M | 21M | shared_buffers 128MB + `max_connections=60`(앱 프로세스 합 ~15). 베타 규모 |
| redis | 256M | 4M | `maxmemory 192mb` + `noeviction` — 브로커·스트림이라 evict 금지, 차면 쓰기 오류로 드러남 |
| api | 512M | 161M → 약 300M(#177) | uvicorn 2 프로세스(async라 프로세스당 동시 SSE 다수). 1로 줄이면 롤아웃·이벤트루프 막힘 시 단일 장애점이라 2 유지. #177부터 워커가 시작 때 async 경로의 지연 import(langgraph·langchain_openai/anthropic·openai·taskiq)를 미리 불러 프로세스당 약 +70M — 시험 턴·메시지 enqueue를 처음 할 때 어차피 오르던 몫을 앞당긴 것(실측: setup 뒤 67M → warm_up 뒤 165M, 그중 URLconf ~28M은 원래 첫 요청에 오름) |
| worker (Celery 배치) | 768M | 143M | `--concurrency=2`로 고정(기본은 코어 수=4 자식 상주). 인입은 문서 몇 건씩이라 2로 충분, 피크는 PDF·그래프 빌드 |
| worker-chat (taskiq) | 512M | 151M | 프로세스 2 × 동시 25 유지 — LLM 대기 I/O 위주라 메모리가 아니라 동시성 한도 |
| events (relay + 소비자 4개) | 256M | 90M (e2e 전체 실행 직후) | `run_event_pipeline` 한 프로세스의 스레드 5개(#290). 따로 돌던 5개는 운영 실측 합 491MiB(각 87~109MiB, 한도 128M에 붙어 있었다). replica 1개 고정(relay 단일 인스턴스) |
| nginx | 64M | 3M | 정적 서빙 + 프록시 |
| **합계** | **2,880M** | ~0.8G | 목표 4G 이하 |

워커 수 판단: 줄인 것은 Celery 자식(4 → 2)뿐이다. 챗 taskiq·api는 동시성이 곧 서비스 품질이고 유휴 메모리가 작아 그대로 둔다.
relay·bridge 5개는 #290에서 `events` 하나로 합쳤다(그룹을 다시 떼는 법은 docs/event-pipeline.md).
`deploy.resources.limits`는 compose v2가 컨테이너 cgroup 한도로 적용한다(swarm 아님).

## 환경변수 (워크스페이스 `.env`)

| 키 | 필수 | 비고 |
|---|---|---|
| `DJANGO_SETTINGS_MODULE` | ✅ | **`config.settings.prod`** (없으면 dev 설정으로 뜸) |
| `SECRET_KEY` | ✅ | Django 시크릿 **이자** 테넌트 provider 키 암호화 Fernet 키의 파생원([crypto.py](../backend/apps/tenants/crypto.py)). ⚠️ **절대 로테이트 금지** — 바꾸면 저장된 모든 테넌트 API 키가 복호화 불가. |
| `ALLOWED_HOSTS` | ✅ | `flow.sandcorp.co.kr`(쉼표구분) **+ `127.0.0.1,localhost`**(컨테이너 healthcheck·배포 스모크가 127.0.0.1로 친다 — 빠지면 400). |
| `DB_HOST`·`DB_NAME`·`DB_USER`·`DB_PASSWORD`·`DB_PORT` | ✅ | `DB_HOST=db`, `DB_PORT=5432`. |
| `REDIS_URL` | ✅ | `redis://redis:6379/0`. |
| `EVENTS_TOPIC` | ✅ | EventBus(Streams) 토픽. |
| `AUTH_ISSUER`·`AUTH_RESOURCE`·`AUTH_MCP_RESOURCE`·`AUTH_REDIRECT_URI` | ✅ | sandcorp-auth 발급자·이 서비스의 API 리소스·MCP 리소스·로그인 콜백 주소(#465). **기본값이 없다** — 하나라도 비면 `config.settings.prod` 가 부팅 때 이름을 알리고 멈춘다. 값은 아래 「sandcorp-auth 등록」·README 환경변수 표. |
| `VITE_ACCOUNT_URL` | ○(빌드) | 어드민 「내 계정」이 가리킬 sandcorp-auth 계정 화면 주소. **빌드 때** 받는다 — GitHub Actions 저장소 변수 `VITE_ACCOUNT_URL`을 `image.yml`이 admin 이미지 `build-arg`로 넘긴다(비밀 아님). 비면 링크가 안 보인다. |
| `CSRF_TRUSTED_ORIGINS` | ○ | `https://flow.sandcorp.co.kr`(JWT API라 비필수). |
| `NGINX_PORT` | ○ | 호스트에 여는 nginx 포트(기본 8080). **이 박스는 컨테이너가 많으니 비어 있는 포트를 고르고** NPM Forward에 같은 값을 쓴다. |
| `CHAT_STREAMING_ENABLED` | ○ | 기본 on. 토큰 스트리밍 킬스위치. |
| `CHAT_RATE_LIMIT_PER_TENANT`·`_PER_VISITOR` | ○ | 레이트리밋. |
| `LANDING_TEL` | ○ | 랜딩 푸터·처리방침 보호책임자 줄의 전화번호(#326). widget-init이 `runtime-config.js`(`landingTel`)로 쓴다. 비면 전화 줄을 숨긴다. |
| `SENTRY_DSN_BACKEND`·`SENTRY_DSN_ADMIN`·`SENTRY_DSN_WIDGET` | ○ | GlitchTip DSN(아래 「GlitchTip 오류 수집」). 비면 그 앱의 SDK가 꺼진다. |
| `LOOP_THREAD_POOL_SIZE` | – | 턴이 도는 루프(api·worker-chat)의 기본 스레드 풀 크기(#322). 기본 32 — taskiq `--max-async-tasks`(25)보다 작게 두지 않는다. |

> 쿠키·HTTPS·CORS는 env가 아니라 코드(`config/settings/prod.py`·`base.py`)에 고정돼 있다: `SESSION_COOKIE_SECURE`·`CSRF_COOKIE_SECURE` 켜짐(NPM의 `X-Forwarded-Proto` 신뢰), CORS는 위젯이 고객 사이트에 임베드되므로 모든 출처 허용(Bearer JWT, 쿠키 인증 아님). HTTPS 강제는 NPM(프록시) 몫이다. 앱은 리디렉션하지 않는다(`SecurityMiddleware` 없음).
> `AUTH_*`(#20·#21, sandcorp-auth)·`PLATFORM_*`(#39, 플랫폼 OpenAI 키)는 해당 티켓이 이름을 정해 `.env.prod.example`에 더한다. 그 전까지 운영 `.env`에 넣지 않는다.

> prod는 `PLATFORM_DEFAULT_PROVIDERS_ENABLED=False`라 `OPEN_ROUTER_*`·`OLLAMA_*`는
> 불필요 — 테넌트가 자기 LLM·Embedding·OCR Provider를 설정한다(ADR-0012). 미설정 테넌트는 인입·검색이
> 설계대로 실패한다.

## GlitchTip 오류 수집 (#308)

운영 오류를 자체 GlitchTip(Sentry SDK)으로 보낸다. 프로젝트는 `flow-backend`·`flow-admin`·`flow-widget`.

- **운영 `.env` 세 줄**(값은 운영 담당이 넣는다. 문서·PR·로그에 값을 적지 않는다):
  `SENTRY_DSN_BACKEND=`·`SENTRY_DSN_ADMIN=`·`SENTRY_DSN_WIDGET=`. 비면 그 앱의 SDK가 꺼진다(dev·시험 compose는 넣지 않는다).
- compose가 컨테이너 env `SENTRY_DSN`으로 넘긴다 — BACKEND는 api·worker·worker-chat·events(모두 settings 끝의
  `configure_sentry()`로 켜진다), ADMIN·WIDGET은 `admin-init`·`widget-init`.
- **release = 배포 커밋 sha 40자**: compose가 `SENTRY_RELEASE: ${IMAGE_TAG}`를 넣는다. `IMAGE_TAG`는 deploy.sh가
  `SANDCORP_IMAGE_SHA`(deployFromBranch의 `GIT_COMMIT`, 롤백이면 `ROLLBACK_SHA` — 이미지 태그가 40자 sha라 짧은 sha는 pull부터 실패한다)로 정한다.
  environment는 `production` 고정.
- **프런트는 빌드에 박지 않는다**: `admin-init`·`widget-init`이 시작할 때 `runtime-config.sh`가 산출물을 볼륨에 복사하고
  env로 `runtime-config.js`(`window.__FLOW_RUNTIME__`)를 쓴다. index.html이 앱보다 먼저 읽는다. DSN이 비면 SDK 청크를 받지도 않는다.
  DSN만 바꿨을 때는 init 컨테이너가 다시 돌아야 반영된다(다음 배포, 또는 `docker compose … up -d admin-init widget-init`).
- **widget은 고객 사이트에 iframe으로만 들어간다**(`/chatbot/<slug>/`) — 고객 페이지에 스크립트를 심지 않으므로 SDK의 전역
  핸들러는 iframe 안 우리 window만 감싼다. 그래도 `allowUrls`로 우리 번들(`<출처>/embed/`·`/admin-ui/`)에서 난 오류만 받는다(확장 스크립트 제외).
- 보내지 않는 것: 요청 본문·쿠키·자격증명 헤더·프레임 지역 변수·토큰 모양 문자열(JWT·`Bearer`·`sk-` 키·`token=` 쿼리), 의도한 4xx
  (ninja `HttpError` 4xx·검증 실패·인증 실패, `Http404`·`PermissionDenied`). 소스맵은 올리지 않는다.
- **확인**(DSN을 넣고 재배포한 뒤, 운영 서버 워크스페이스에서):

  ```bash
  docker compose -f docker-compose.prod.yml exec -T api python manage.py glitchtip_test
  ```

  `GlitchTipOnboardingTest("연동 시험 flow <날짜>")`를 보내고(flush) 그 예외로 끝난다(종료 코드 1이 정상). DSN이 없으면
  「SDK가 꺼져 있다」를 찍는다. 프런트는 운영 화면에서 일으키지 않는다 — `curl -s https://flow.sandcorp.co.kr/embed/runtime-config.js`에
  DSN이 들어갔는지까지만 보고, 실제 이벤트는 첫 자연 오류로 확인한다.

## 배포 / 롤백

- **배포**: `main`에 병합 → release.yml이 검사·이미지·승격 → production push → 배포 잡이 배포. 이미 배포한 sha는 다시 돌지 않는다(NOT_BUILT) — 같은 sha를 강제로 다시 배포하려면 `ROLLBACK_SHA=<그 sha>`. 배포까지 갔다 실패한 sha는 「Build Now」가 다시 시도한다.
- release가 실패하면(검사·굽기) production은 그대로고 배포도 없다. 고친 PR을 병합하면 그 sha로 승격된다. GitHub 장애 등으로 굽기만 막혔으면 실패한 잡만 다시(`gh run rerun <id> --failed`), Actions 자체를 쓸 수 없으면 배포하지 않는다. GitHub Actions를 복구한 뒤 실패한 release 실행을 다시 한다.
- **되돌리기(정석)**: main에 **revert PR** → 병합하면 release가 그 커밋을 승격·배포한다. production은 앞으로만 간다 — 옛 sha로 강제로 옮기는 워크플로는 두지 않는다(ruleset이 강제 push를 막고, 조직 ruleset은 Actions를 bypass로 받지 않는다).
- **되돌리기(급할 때)**: 배포 잡을 「Build with Parameters」로 `ROLLBACK_SHA=<되돌릴 커밋 sha 40자>`. 빌드 없이 운영 서버가 그 sha 이미지를 pull해 같은 migrate·교체 절차를 밟는다(배포 스크립트·compose는 지금 production 것, 검사 없음). production은 그대로라 다음 승격이 다시 앞으로 간다 — 곧이어 revert PR로 main도 맞춘다. migrate는 앞으로만 가므로 되돌리는 코드가 새 스키마를 못 읽으면 DB를 따로 되돌려야 한다.
  - ⚠️ expand/contract라 **마이그레이션 역방향이 불가**할 수 있음 — 파괴적 스키마 변경은 애초에 금지(롤백 가능성 보존).

## 트러블슈팅

- **https가 http로 보임(NPM 뒤)**: `SECURE_PROXY_SSL_HEADER`(prod.py) + nginx가 NPM의 `X-Forwarded-Proto` 전달(둘 다 적용됨). NPM이 https 종단하는지 확인. 앱은 리디렉션하지 않으므로 리다이렉트 루프는 NPM 설정 쪽이다.
- **NPM이 502/연결 안 됨**: NPM Forward가 `<A1 호스트 IP>:${NGINX_PORT}`인지 확인(컨테이너 NPM이면 host-gateway). nginx 컨테이너가 그 포트로 `up` 됐는지(`docker compose ... ps nginx`)도 확인.
- **rollout이 안 먹음/명령 없음**: 에이전트에 `docker rollout` 플러그인 미설치. `docker rollout --help | grep 'Rollout new Compose'`로 확인(없으면 일반 도움말이 exit 0으로 나온다).
- **GHCR pull 403/denied**: A1 `docker login` 만료 또는 PAT 권한/ SSO. classic `read:packages` + org authorize.
- **스모크/healthcheck가 `/api/health`에서 400**: `ALLOWED_HOSTS`에 `127.0.0.1,localhost` 누락(DisallowedHost). → 추가.
- **첫 배포 `migrate` 실패**: `.env`의 `DJANGO_SETTINGS_MODULE`·DB 변수 확인. db 컨테이너 healthy 대기 후 migrate(deploy.sh가 처리).
- **이벤트 파이프라인 정지**: events(relay·bridge)는 events 마이그레이션 미적용 시 루프 오류를 반복 — migrate가 모든 마이그레이션을 적용하므로 배포에 포함됨.

## 시험 대화 SSE 실시간 확인 (#239)

시험 대화(`POST /api/tenant/flows/{id}/test/`, /try는 `/api/try/flows/{id}/test/`)는 턴 도중에 노드마다 `node_start`·`node_end`를 보낸다(ADR-0035). 중간 어딘가가 응답을 모았다가 한 번에 보내면 편집기 캔버스의 「실행 중」 표시가 턴이 끝난 뒤에야 한꺼번에 바뀐다.

**코드로 본 경로(2026-10 기준)**: NPM → nginx(`backend/nginx/nginx.prod.conf`) → uvicorn(`docker-compose.prod.yml`, `--workers 2`, ASGI) → Django.
- Django 미들웨어는 `CorsMiddleware`·`CommonMiddleware` 둘뿐이고 GZip 등 응답 본문을 읽는 미들웨어가 없다 — 스트리밍 응답을 모으지 않는다.
- uvicorn은 ASGI `more_body` 청크를 그대로 흘린다. 시험 대화 응답은 `Cache-Control: no-cache`·`X-Accel-Buffering: no`를 단다.
- nginx `location /api/`에는 버퍼링 지시문이 없지만, 응답 헤더 `X-Accel-Buffering: no`가 그 응답의 `proxy_buffering`을 끈다. gzip 지시문 없음.
- NPM은 Advanced에 `proxy_buffering off`(위 「NPM」 절). NPM이 `X-Accel-Buffering` 헤더를 지우지 않는 한 둘 중 하나로도 충분하다.

**하트비트·timeout(#253)**: 노드 이벤트가 없는 동안 앱이 `TEST_SSE_HEARTBEAT_SECONDS`(기본 15초)마다 SSE 주석 줄(`: heartbeat`)을 보내고, nginx는 시험 SSE 경로(`/api/(tenant|try)/flows/{id}/test/`)에만 `proxy_read_timeout 300s`를 둔다(기본 60초면 LLM 호출 하나가 길 때 끊긴다). 운영 턴 경로 `/api/chat/stream`은 그대로(3600s). 소비자(`parseSse`)는 `data:` 없는 블록을 건너뛴다.

**운영 확인 절차**(배포 뒤 한 번, 설정을 바꿨을 때마다): Admin 토큰과 시험할 흐름 id를 준비하고(시험 한 턴은 체험 턴 1과 실제 LLM 비용을 쓴다), 이벤트마다 도착 시각을 찍는다.

```bash
curl -sN -X POST "https://flow.sandcorp.co.kr/api/tenant/flows/<flow-id>/test/" \
  -H "Authorization: Bearer <admin-token>" -H "Content-Type: application/json" \
  -d '{"message":"영업시간이 어떻게 되나요?"}' \
  | while IFS= read -r line; do case "$line" in event:*) echo "$(date +%H:%M:%S.%N | cut -c1-12) $line";; esac; done
```

- **정상**: `event: node_start`(시작 노드)가 곧바로 찍히고, AI 답변 노드의 `node_start`와 `node_end` 사이가 LLM 응답 시간(보통 1초 이상)만큼 벌어진다. `trace`·`reply`·`done`은 끝에 몰려 와도 정상이다(턴이 끝난 뒤 보낸다).
- **모임(버퍼링)**: 모든 `event:` 줄이 같은 시각에 한꺼번에 찍힌다. NPM Advanced의 `proxy_buffering off`와 nginx가 `X-Accel-Buffering` 헤더를 받는지(`curl -sD- -o/dev/null …`로 응답 헤더 확인), 앞단에 압축(gzip)이 켜졌는지 본다.
- 같은 확인을 nginx 앞(`http://<A1>:${NGINX_PORT}/api/…`)과 NPM 앞(공개 주소)에서 각각 해 보면 어느 층이 모으는지 가를 수 있다.
- **지식 검색 노드(#256)**: 지식 검색 노드가 있는 흐름으로 같은 curl을 돌린다. 정상이면 kb `node_start`가 앞 노드 `node_end` 바로 뒤에 찍히고, kb `node_end`는 그 `duration_ms`만큼 뒤에 온다. kb `node_start`·`node_end`가 같은 시각에 함께 찍히면(고치기 전 build 107의 모습) 스트림의 이벤트 가림이 턴의 sync 스레드 뒤에 줄 선 것이다 — `apps/flows/api.py` `stream_test_turn`이 이벤트마다 `sync_to_async`로 가리지 않고 턴 전에 만든 `node_events.cleaner`로 가리는지 본다(ADR-0035 덧붙임).

## 동시 위젯 턴의 지식 검색 대기 확인 (#262)

운영 위젯 턴은 taskiq `worker-chat`(`--workers 2 --max-async-tasks 25`)에서 돈다. 한 워커 프로세스의 턴들은 DB 단계를 thread-sensitive 스레드 하나에서 돌리지만, 지식 검색의 임베딩 HTTP는 그 스레드 밖(풀 스레드)에서 기다린다(ADR-0035 #262 덧붙임). 그래서 한 대화의 임베딩이 느려도 다른 대화의 DB·검색 단계가 그 시간만큼 기다리지 않는다. DB 연결 수는 늘지 않는다. 그 풀은 파이썬 기본(`min(32, CPU+4)`, 운영 서버 4코어면 8)이 아니라 `LOOP_THREAD_POOL_SIZE`(기본 32)로 건다(#322, `apps.core.loop_pool`) — 동시 턴이 8개를 넘어도 임베딩·http_tool이 줄을 서지 않는다.

**운영 확인 절차**(배포 뒤 한 번): 지식 검색 노드가 있는 공개 흐름에서 서로 다른 방문자 대화 5개를 거의 동시에 보낸다(위젯 창 여러 개, 또는 `POST /api/chat/message`를 동시에). 각 세션 상세의 판단 기록(노드 배지 시간, 또는 `GET …/sessions/{id}/decision-traces`의 `duration_ms`)에서 지식 검색 노드 시간을 본다.
- **정상**: 다섯 대화의 kb `duration_ms`가 혼자 보낸 대화의 kb 시간과 비슷하다.
- **줄 섬(고치기 전 모습)**: kb `duration_ms`가 계단처럼 커진다(대략 임베딩 시간 × 앞에 선 대화 수). 지식 검색 노드가 임베딩을 `apps/agent/nodes.py` `_aquery_embed`(thread_sensitive=False)로 부르는지 본다.
- **HTTP 도구(#268)**도 같다: 외부 API 요청은 그 스레드 밖(`asyncio.to_thread`)에서 기다린다. HTTP 도구 노드가 있는 흐름이면 같은 방법으로 다른 대화의 노드 시간이 외부 API 시간만큼 늘지 않는지 본다. DB 단계 자체는 여전히 한 스레드에서 줄을 서지만 턴당 20~30ms라 보류했다(ADR-0035 #268 덧붙임).

## Langfuse 토큰/트레이스 관찰 (선택)

테넌트별 토큰 추적은 앱 자체(우리 DB + `/usage` 화면)로 동작하며 Langfuse 없이도 무방하다.
오퍼레이터 디버깅(실제 프롬프트·RAG 근거·응답 트레이스)을 원하면 Langfuse v3를 A1에 셀프호스트한다:

```bash
# langfuse.env(시크릿: PG/Clickhouse/MinIO 비번·NEXTAUTH_SECRET·SALT·ENCRYPTION_KEY 64hex) 작성 후
docker compose -f docker-compose.langfuse.yml --env-file langfuse.env up -d
# Langfuse UI(NPM 별도 호스트, 오퍼레이터 전용)에서 프로젝트 API 키 발급 →
# 워크스페이스 .env 에 LANGFUSE_HOST·PUBLIC_KEY·SECRET_KEY 입력 후 재배포
```
- env 미설정이면 앱은 **완전 no-op**(코드는 가드형). `LANGFUSE_CAPTURE_CONTENT=false`로 본문 마스킹.
- 전용 데이터스토어(postgres·redis·clickhouse·minio)라 운영 pg/redis와 분리. Clickhouse가 메모리를 쓰므로 A1 여유 확인.

## 서버 쪽 할 일 (운영 담당 체크리스트)

저장소 밖에서 사람이 하는 일. 값은 쓰지 않고 이름만 적는다.

1. **DNS**: `flow.sandcorp.co.kr` A 레코드 → NPM이 있는 A1 공인 IP(다른 sandcorp.co.kr 서브도메인과 같은 방식).
2. **A1 호스트 준비(1회)**
   - [x] 배포 디렉터리 = Jenkins 워크스페이스 `/var/jenkins_home/workspace/<배포 잡>`, 호스트 심볼릭 링크 `/home/jenkins/agent/workspace → /var/jenkins_home/workspace`(위 「A1 호스트」).
   - [x] 워크스페이스에 `cp .env.prod.example .env` 후 아래 필수 키를 채운다. 파일 권한 600.
   - [ ] `docker login ghcr.io`(Jenkins 실행 유저, `read:packages` PAT) 확인. 이미지 이름은 `sandcorp-flow-{api,admin,widget}`.
   - [x] `docker rollout` 플러그인을 에이전트 `/root/.docker/cli-plugins/docker-rollout`에 설치, 확인은 `docker rollout --help | grep 'Rollout new Compose'`(exit 0만 보면 오판).
3. [x] **운영 `.env` 필수 키**(16개 투입)(이름만): `DJANGO_SETTINGS_MODULE=config.settings.prod`, `SECRET_KEY`(생성 후 **영구 고정**), `ALLOWED_HOSTS`(`flow.sandcorp.co.kr,127.0.0.1,localhost`), `CSRF_TRUSTED_ORIGINS`(`https://flow.sandcorp.co.kr`), `DB_HOST`·`DB_PORT`·`DB_NAME=sandcorp_flow`·`DB_USER`·`DB_PASSWORD`, `REDIS_URL`, `EVENTS_TOPIC`, `NGINX_PORT`. `AUTH_OWNER_SUB`(#20, 값은 대표 계정 username). `AUTH_CLIENT_ID`·`AUTH_CLIENT_SECRET`·`AUTH_REDIRECT_URI`·`AUTH_WEBHOOK_SECRET`(#21, 7번). 플랫폼 키·체험 한도 이름은 10번.
4. [x] **NGINX_PORT 정하기**: 박스에서 비어 있는 호스트 포트(`ss -ltn`)를 골라 `.env`에 쓴다. 운영 서버 보안목록에는 열지 않는다.
5. [x] **NPM**(NPMplus 호스트 19·인증서 27, `flow.sandcorp.co.kr` → `<docker 호스트>:<NGINX_PORT>`): Proxy Host `flow.sandcorp.co.kr` → Forward `<A1 호스트>:<NGINX_PORT>`(http), Websockets 켬, SSL Let's Encrypt + Force SSL, Advanced 칸에 `proxy_buffering off; proxy_request_buffering off; proxy_read_timeout 3600s;`(SSE).
6. [x] **배포 잡**: 위 「Jenkins」 절의 파이프라인 잡(SCM `git@github.com:sandcorporation/sandcorp-flow.git`, 브랜치 `*/production`, Script Path `Jenkinsfile` — 잡 설정 XML은 비공개 운영 문서). 저장소 웹훅은 push 이벤트만 전달한다.
7. **sandcorp-auth 등록**(ADR-0028):
   - [x] **리소스**(auth 리소스 id 6): sandcorp-auth에 Flow 리소스 `https://flow.sandcorp.co.kr/api`(스코프 `admin`·`login`)가 등록돼 있는지 확인한다. 토큰의 `aud`가 이 값과 정확히 같아야 한다(끝 `/` 없음).
   - [ ] **운영 `.env`**(#20): `AUTH_OWNER_SUB`(값은 대표 계정 username — 예시는 `owner-sub`). `AUTH_ISSUER`·`AUTH_RESOURCE`는 기본값이 없어 **반드시 적는다**(#465, 비면 부팅이 멈춘다). `AUTH_JWKS_URL`(기본 `<AUTH_ISSUER>/.well-known/jwks.json`)은 기본값이면 적지 않는다. `AUTH_OWNER_SUB`가 비면 대표 토큰이 모두 401이다.
   - [ ] **확인**: `curl -s https://flow.sandcorp.co.kr/.well-known/oauth-protected-resource`가 `resource`=`https://flow.sandcorp.co.kr/api`인 JSON을 돌려주고, `curl -sI https://flow.sandcorp.co.kr/api/operator/tenants/`가 401 + `WWW-Authenticate: Bearer resource_metadata="https://flow.sandcorp.co.kr/.well-known/oauth-protected-resource"`인지 본다(nginx `location = /.well-known/oauth-protected-resource`가 api로 넘긴다).
   - [ ] **로그인 클라이언트**(#21) — 아래 순서대로 한다.
     1. **기밀(confidential) 클라이언트 등록**: 토큰 엔드포인트 인증 `client_secret_basic`, 인가 코드 + PKCE(S256).
        - 리디렉션 URI: `https://flow.sandcorp.co.kr/api/auth/callback`(끝 `/` 없음, 문자 하나까지 일치). Operator 전용이 아니라 일반 사용자(#40)도 같은 콜백을 쓴다.
        - 리소스: `https://flow.sandcorp.co.kr/api`, 이 클라이언트가 받을 스코프 `admin`·`login`.
        - 요청 스코프: 관리 화면(Operator) 진입은 `openid profile email login admin`, 고객 진입은 `openid profile email login`(Flow가 `/authorize`에 `resource=https://flow.sandcorp.co.kr/api`와 함께 보낸다).
        - 「일반 사용자 허용」(`allows_members=True`): `manage.py clients members --client-id <id> --allow`. 일반 사용자는 지금은 거절 화면으로 가고(#40에서 연다), 대표만 Operator 세션을 받는다.
     2. **탈퇴 웹훅 비밀 발급**: `manage.py clients webhook --client-id <id> --url https://flow.sandcorp.co.kr/api/auth/webhook`. Flow 수신부는 `POST /api/auth/webhook`(#55, nginx `location /api/`가 api로 넘긴다). 비밀이 `.env`에 없으면 503으로 거부하고 auth가 재시도한다. 확인: 비밀을 넣고 재배포한 뒤 auth 쪽 전송 기록에서 2xx를 본다.
     3. **운영 `.env`에 넣기**: `AUTH_CLIENT_ID`·`AUTH_CLIENT_SECRET`(1에서 발급), `AUTH_REDIRECT_URI=https://flow.sandcorp.co.kr/api/auth/callback`, `AUTH_WEBHOOK_SECRET`(2에서 발급). `AUTH_AUTHORIZE_URL`(기본 `<AUTH_ISSUER>/authorize`)·`AUTH_TOKEN_URL`(기본 `<AUTH_ISSUER>/token`)·`AUTH_LOGIN_REDIRECT`(기본 `/admin-ui/operator`)는 기본값이면 적지 않는다. 클라이언트 값이 비면 로그인 버튼이 「설정되지 않음」 거절 화면으로 간다.
   - [ ] **확인**: `https://flow.sandcorp.co.kr/admin-ui/operator` → 「sandcorp 계정으로 로그인」 → sandcorp-auth 로그인·동의 → Tenants 화면. 대표가 아닌 계정이면 「로그인할 수 없습니다」.
8. [x] **첫 배포 확인**(2026-10-24 Jenkins build 3, deb7835 — `/api/health`·`/admin-ui/` 200, 보호 리소스 메타데이터·401 헤더 정상, 컨테이너 12개 Up, 메모리 약 0.95G): `main` push → Actions 3개 이미지 빌드·검사·production 승격 → Jenkins 배포. 끝나면 `curl -sI https://flow.sandcorp.co.kr/api/health`가 200, `https://flow.sandcorp.co.kr/admin-ui/`가 열리는지, `docker compose -f docker-compose.prod.yml ps`에서 전부 Up/healthy인지, `docker stats --no-stream`이 위 상한 안인지 본다.
9. **Operator 계정**: 만들 것이 없다. Operator 비밀번호 로그인은 없고(#21), 7번 등록을 마친 뒤 대표 계정으로 관리 화면에 로그인하면 첫 로그인 때 Flow 쪽 사용자·Operator 행이 생긴다. `createsuperuser`는 쓰지 않는다.
10. [ ] **플랫폼 키·체험 한도**(#41, ADR-0026) — 운영 `.env`에 넣고 재배포한다. 표의 권장값은 코드 기본값과 같다(키 말고는 적지 않아도 같다).

    | 이름 | 권장 기본값 | 설명 |
    |---|---|---|
    | `PLATFORM_OPENAI_API_KEY` | (값은 운영 담당 보관) | 플랫폼 OpenAI 키. 비면 Provider 없는 테넌트의 챗이 방문자에게 「상담 준비 중」으로 멈추고 관리 화면이 「플랫폼 체험이 준비되지 않았습니다」를 보인다(서버 오류 없음). |
    | `PLATFORM_LLM_MODEL` | `gpt-4o-mini` | 체험 테넌트의 챗·자료 정리 모델. |
    | `PLATFORM_EMBED_MODEL` | `text-embedding-3-small` | 체험 테넌트의 임베딩. 본래 1536차원이지만 OpenAI `dimensions` 인자로 테넌트 `embed_dim`(기본 1024)에 맞춰 보낸다 — 인덱스 차원·「Provider 바꾸면 재임베딩」 규칙이 그대로다. |
    | `TRIAL_TURNS` | `200` | 조직이 받는 체험 턴(1턴 = 방문자 메시지 하나). 사용자가 만드는 조직은 계정마다 처음 하나만 받고 뒤 조직은 0, 운영자가 만든 조직은 받는다. 0009 마이그레이션 때 기존 조직도 이 값을 받는다. |
    | `FLOW_MCP_ALLOWED_ORIGINS` | (적지 않아도 된다) | sandcorp-kit 적용(#428) 설정. 값의 뜻은 README 「sandcorp-kit」. 키트는 `requirements.txt`가 커밋 SHA로 고정해 받는다(공개 저장소, 자격 불필요). `/mcp`는 키트 검증기·키트 엔진 하나뿐이다 — 이전의 롤백 스위치 `FLOW_MCP_TOKEN`·`FLOW_MCP_ENGINE`은 **F10에서 없앴다**(운영 `.env`에 남아 있어도 읽지 않으니 지워도 된다). 병합 뒤 `wait-deploy.py --job <배포 잡> --pr <PR> --start-timeout 30`으로 배포를 기다리고 `McpAuditEvent`의 `started` 잔류와 `/mcp` 5xx·401 비율을 본다. 이상하면 `check_mcp_jwks`(아래)와 `MCP token rejected` 경고 줄의 사유를 먼저 본다. 거절된 토큰마다 경고 한 줄이 남는다(`MCP token rejected: reason=… kid=… alg=… iss=… aud=…`, 토큰·서명·sub는 없음). |
    | `TENANT_SECRET_KEYS` | (선택, 값은 운영 담당 보관) | 테넌트 비밀(공급자 API 키·`TenantSecret`) 암호화 키(#439) — Fernet 키를 쉼표로, **첫 키가 쓰기 키**. `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`로 만든다. **영구 보존**(잃으면 저장된 키를 풀 수 없다). 비면 지금처럼 `SECRET_KEY` 파생 키로 쓰고 기동 검사 경고 `flow_crypto.W001`만 난다 — 옛 암호문은 키를 켠 뒤에도 늘 풀린다. 켠 뒤 기존 행을 옮기려면 DB 덤프 → `manage.py rotate_secret_keys --dry-run`(`복호화 실패 0건` 확인) → `manage.py rotate_secret_keys`. 키를 바꿀 때는 새 키를 앞에 두고 옛 키를 남긴 채 같은 순서로 돌린 뒤에만 옛 키를 뺀다. |
    | `TRIAL_HISTORY_KEYS` | (선택, 값은 운영 담당 보관) | 탈퇴한 계정의 무료 대화 지급 이력(#600)에 남기는 이메일 해시의 전용 키(#630) — 긴 임의 문자열을 쉼표로, **첫 키가 쓰기 키**. 비면 `SECRET_KEY`로 쓴다. 바꿀 때는 새 키를 앞에 두고 옛 키를 남긴다(조회는 남은 모든 키와 `SECRET_KEY`로 한다). 옛 키는 보관 기간 1년이 지난 뒤에 뺀다. |
    | `MCP_AUDIT_RETENTION_DAYS` | `180` | MCP 쓰기 감사 로그 보존 일수(#208). 지나면 `prune_mcp_audit`(하루 한 번 cron)가 지운다. |
    | `TRY_TENANT_TTL_HOURS` | `24` | Try Session 체험 테넌트의 수명(ADR-0030). 첫 쓰기(세션 생성)부터 잰다(ADR-0032). 지나면 `prune_try_tenants`가 테넌트째 지운다. |
    | `TRY_SESSION_TURNS` | `20` | Try Session(체험 테넌트)당 시험 대화 턴(#135). 체험 테넌트의 `trial_turns_remaining`으로 두고 `admit_turn`이 깎는다(dev 폴백 켜짐이면 세지 않음). |
    | `TRY_SESSIONS_PER_IP_PER_DAY` | `3` | IP당 하루 체험 세션 수(첫 쓰기 때 센다, ADR-0032 — 진입·새로고침은 안 센다). IP는 `TRUSTED_PROXY_COUNT` 규칙(XFF 끝에서 N번째)으로 정하고 HMAC으로만 저장. |
    | `TRY_DAILY_BUDGET_USD` | `5` | 체험 전체 하루 비용 상한(판단 기록 비용 합). 누적이 상한 미만일 때만 시험 대화를 들이고 턴 뒤 더한다 — 진행 중인 턴들만큼(보통 한 턴) 넘을 수 있다. 넘으면 LLM 없이 `try_daily_budget`(「내일 다시」). |
    | `PRICE_ALERT_WEBHOOK_URL` | (빈 값) | 모델 단가 일일 대조(#236)가 문제를 찾았을 때만 보내는 웹훅 주소. 비면 stdout·로그·종료 코드만. 전송 실패는 로그만 남기고 종료 코드는 대조 결과를 따른다. |
    | `PRICE_ALERT_WEBHOOK_TYPE` | `generic` | 위 웹훅 종류: `discord`(`content`)·`slack`(`text`)·`generic`(`summary`·`problems`·`checked_at` JSON). |
    | `PRICE_CHECK_RECENT_DAYS` / `PRICE_CHECK_TOLERANCE` | `7` / `0.01` | (선택) 「표에 없는 모델」을 보는 최근 일수 / 표와 LiteLLM의 단가 차이 허용 비율(큰 쪽 기준 1%). |
    - **단가 대조 알림을 받으면(#236)**: 명령은 표를 고치지 않는다. 사람이 공식 가격 페이지(OpenAI·Anthropic)를 확인하고 `backend/apps/usage/model_prices.toml`을 고쳐(기준일 갱신) 배포한다. LiteLLM이 틀렸을 수도 있다. `대조 실패`(종료 2)는 LiteLLM 파일을 못 받았거나 형식이 바뀐 것이라 명령(`price_check.py`)을 손본다. 표에 모델을 더한 배포 뒤에는 `reprice_usage`(옵션 없이 dry-run → 확인 → `--apply`)를 한 번 돈다 — 모르는 모델일 때 쌓인 `unpriced_requests` 행(「일부 미포함」)을 지금 단가로 다시 계산하고 플래그를 0으로 만든다(#244). 단가 값을 고쳐 옛 행까지 새 단가로 맞추고 싶을 때만 `--fix-mismatch`(작게 기록된 행만 고치고, 단가가 내려간 경우는 고치지 않는다).
    | `TRY_QUOTA_TIMEZONE` | `Asia/Seoul` | 위 「하루」의 날짜 기준. |
    | `TRY_ALLOWED_ORIGINS` | (빈 값) | `/api/try` 쓰기 요청(POST·PUT·PATCH)에 허용할 Origin(쉼표). 비어 있어도 API와 같은 호스트의 Origin은 허용 — `/try` 화면을 다른 도메인(예: sandcorp.co.kr)에서 띄울 때만 넣는다. |
    | `PLATFORM_OPENAI_BASE_URL` | `https://api.openai.com/v1` | 바꿀 일 없음(시험·프록시용). |
    | `TENANT_CREATE_LIMIT_PER_USER` | `3` | 온보딩에서 한 계정이 만들 수 있는 조직 수. |
    | `ONBOARDING_RATE_LIMIT_PER_HOUR` | `10` | 온보딩 시도 IP당 시간당 상한. |
    | `TRUSTED_PROXY_COUNT` | `2`(prod 기본) | X-Forwarded-For를 덧붙이는 프록시 단수(NPM→nginx). 프록시 구성이 바뀔 때만. |

    **JWKS 확인(#428 F04)** — 롤백 수단이 없으므로(F10) 배포 전에 아래를 확인한다.
    - **JWKS 가져오기 제약**: 키트 검증기는 JWKS를 키트 바깥 호출 관문으로만 받는다. `AUTH_JWKS_URL`이 `AUTH_ISSUER`와 **같은 출처**(기본)면 그 출처만 허용하는 전송기라 주소 계열은 보지 않지만 **리다이렉트(3xx)를 따라가지 않는다** — JWKS 주소가 옮겨 갔으면 안 된다. **다른 출처**면 공용 전송기라 `https`·443·공용 주소만 되고 사설 주소는 거부한다(리다이렉트는 정해진 횟수까지 따라간다). 못 받으면 키트 검증기는 정상 토큰도 401로 돌린다.
    - **한 줄 확인**: 운영 네트워크에서 키트와 같은 전송으로 JWKS를 받아 본다 — `docker compose -f docker-compose.prod.yml exec -T api python manage.py check_mcp_jwks`. 성공이면 `OK: 키 N개 — <kid…>`, 실패면 이유(`private_address`·상태 코드 등)와 함께 종료 코드 1. 실패하면 `AUTH_JWKS_URL`을 고친 뒤 다시 확인한다. 설정만 보고 미리 알리는 시스템 검사 `flow_mcp.W001`(JWKS 출처가 issuer와 다름)도 있다 — 경고라 시작을 막지 않는다.

    확인: Provider 없는 시험 조직의 위젯에서 한 마디 → 답이 오고 관리 화면 상단 「체험 중 — 남은 대화」가 1 줄어든다.
11. [ ] **MCP 서버 등록**(#74·#75) — 등록 전에는 운영 `/mcp`가 401만 내는 게 정상이다.
    1. **리소스**: sandcorp-auth에 Flow MCP 리소스 `https://flow.sandcorp.co.kr/mcp`(끝 `/` 없음)를 API 리소스(`…/api`)와 **따로** 등록하고 스코프 `flow.read`(읽기 도구)·`flow.write`(편집·시험·설정·문서 URL)·`flow.deploy`(배포·되돌리기·승인)·`flow.admin`(팀·삭제·토글)을 둔다(`flow.deploy`·`flow.admin`은 #210에서 추가 — 16번).
    2. **일반 사용자 스코프 허용**: auth의 「일반 사용자(member)가 받을 수 있는 스코프」(지금 `login`·`openid`·`profile`·`email`)에 `flow.read`·`flow.write`·`flow.deploy`·`flow.admin`을 더한다. 빠지면 멤버 토큰에 스코프가 없어 `/mcp`가 403이다. 실제 판정은 Flow 역할과 도구별 권한 비트다(README 「MCP」 도구 표).
    3. **claude.ai 클라이언트**: claude.ai 커넥터는 CIMD(Client ID Metadata Document)로 접속한다. 그 클라이언트가 위 리소스·스코프를 받을 수 있게 하고 「일반 사용자 허용」(`allows_members`)을 켠다.
    4. **운영 `.env`**: `AUTH_MCP_RESOURCE`는 기본값이 없어 **반드시 적는다**(#465, 비면 부팅이 멈춘다).
    5. **확인**: `curl -s https://flow.sandcorp.co.kr/.well-known/oauth-protected-resource/mcp`가 `resource`=`https://flow.sandcorp.co.kr/mcp`, `scopes_supported`=`["flow.read","flow.write","flow.deploy","flow.admin"]`인 JSON, `curl -si -X POST https://flow.sandcorp.co.kr/mcp`가 401 + `WWW-Authenticate: Bearer resource_metadata="https://flow.sandcorp.co.kr/.well-known/oauth-protected-resource/mcp"`. 그다음 claude.ai → 설정 → 커넥터에 `https://flow.sandcorp.co.kr/mcp`를 더해 로그인하고 `list_tenants`가 내 테넌트를 돌려주는지 본다.

12. [x] **Try Session 체험 도서관·정리**(#134, ADR-0030) — 10번 플랫폼 키가 들어간 뒤.
    1. **도서관 적재(1회, 예제 문서가 바뀌면 `--force`)**: `docker compose -f docker-compose.prod.yml exec api python manage.py seed_try_library`.
       도서관 테넌트는 Provider 없이 플랫폼 키로 임베딩·추출한다(키가 비면 `KnowledgeSeedError` — 키를 넣고 다시 돌리면 실패분만 이어 적재).
       확인: 출력 `try library <id> seeded`, 운영자 테넌트 목록에는 도서관이 **나오지 않는다**(숨은 테넌트).
    2. **24시간 정리**: `python manage.py prune_try_tenants`를 주기로 돌린다(호스트 cron 매시간, 또는 상주 `--every 3600`). 호스트 root crontab 매시 15분 등록(compose exec -T api, 로그 /var/log/sandcorp-flow-cron.log).
    3. **공개 API 확인(#135)**: `curl -s https://flow.sandcorp.co.kr/api/try/templates/`가 예제 셋을 돌려주고,
       `curl -si -X POST https://flow.sandcorp.co.kr/api/try/sessions/ -H 'Content-Type: application/json' -d '{"template":"shop_support"}'`
       (Origin 없음)가 403 `try_bad_origin`인지 본다. 본문에 `graph`(선택, 지역 편집 그래프)를 실어도 같다. 브라우저에서 같은 호스트로 만든 세션은 `Set-Cookie: sf_try=…; HttpOnly; Secure; SameSite=Strict; Path=/api/try/`.
       하루 비용 누적은 `try_spend_days` 표(정리에 지워지지 않음), IP 하루 세션 수는 `try_ip_days`(이틀 지난 행은 정리 때 삭제).
    4. **확인 기록**: 2026-10-25 build 52·53(3e8bff5·c3cf15f) — 0012·0013 적용, seed_try_library 문서 9건·도서관 숨김 확인, prune 수동 1회 0건, 공개 API templates 200·Origin 없음 403 try_bad_origin·세션 201+Set-Cookie(HttpOnly·Secure·SameSite=Strict·Path=/api/try/)·deploy 403 try_restricted·시험 대화 SSE 정상·turns 20→19.

13. [x] **Sandcorp 공개 위젯·공개 흐름 보기(#39)** — 10번 `PLATFORM_OPENAI_API_KEY`가 들어간 뒤, 이번 배포 직후 한 번.
    1. **env**(값 없이 이름만, 10번 표와 같은 키를 재사용): `PLATFORM_OPENAI_API_KEY`(필수), `PLATFORM_LLM_MODEL`·`PLATFORM_EMBED_MODEL`(기본값이면 생략 —
       임베딩은 `text-embedding-3-small`·`text-embedding-3-large`·`text-embedding-ada-002` 중 하나, 그 밖이면 시드가 멈춘다),
       레이트리밋 `CHAT_RATE_LIMIT_PER_VISITOR`(20)·`CHAT_RATE_LIMIT_PER_TENANT`(300)·`PUBLIC_FLOW_RATE_LIMIT_PER_MINUTE`(60, IP당 분당).
    2. **시드**: `docker compose -f docker-compose.prod.yml exec api python manage.py seed_sandcorp`.
       「Sandcorp」 테넌트의 LLM·임베딩·OCR Provider를 플랫폼 키로 맞추고(암호화 저장, 돌릴 때마다 env 값으로 다시 맞춘다 — 관리 화면에서 바꾼 Provider도 덮는다),
       「공개 흐름 보기」를 켠다. 임베딩 설정이 바뀌면 이미 적재된 지식을 그 자리에서 다시 임베딩한다. 흐름은 건드리지 않는다(`--update-flow`일 때만).
       키가 비면 Provider는 그대로 두고 경고만 낸다(플랫폼 체험 한도로만 돈다). 출력에 키 값은 나오지 않는다.
    3. **확인**: `curl -s https://flow.sandcorp.co.kr/api/public/flows/sandcorp/`가 200 JSON(`template`=`sandcorp_home`, `Cache-Control: public, max-age=60`),
       `curl -s -o /dev/null -w '%{http_code}' https://flow.sandcorp.co.kr/api/public/flows/없는-slug/`가 404.
       관리 화면 설정에서 Provider 3종이 `openai`, 「공개 흐름 보기」가 켜짐. sandcorp.co.kr 위젯에서 한 마디 → 답이 오고 「체험 중 — 남은 대화」가 줄지 않는다(자기 Provider).
14. [ ] **「이 흐름으로 가입」 옮기기(#42)** — 배포 직후 한 번, 실제 sandcorp-auth 왕복으로 확인. sandcorp-auth 등록 변경은 **필요 없다**
    (돌아오는 주소는 기존 콜백 `/api/auth/callback` 그대로 — 옮기기 표시는 서명된 시도 쿠키에 담긴다). env도 새로 넣을 것 없음
    (`AUTH_TRY_CLAIM_REDIRECT` 기본 `/admin-ui/try/claim`).
    1. 로그아웃한 브라우저에서 `https://flow.sandcorp.co.kr/admin-ui/try?template=shop` → 곧바로 편집기(아직 세션 없음) → 노드 하나 고치기(첫 저장에 세션) → 머리줄 「이 흐름으로 가입」.
    2. sandcorp-auth 로그인 → `/admin-ui/try/claim`에 착지. (새 계정) 조직 이름 → 「만들고 흐름 옮기기」 / (Admin 조직이 있는 계정) 「기존 테넌트에 추가」.
    3. `/admin-ui/tenant/flows/<id>?claimed=1` 편집기에 「체험에서 옮긴 흐름이에요」 안내·고친 노드 그대로·배포 중 표시 없음, 흐름 목록에 기본 흐름 옆에 보임.
    4. 같은 브라우저에서 `/admin-ui/try/flow/<체험 흐름 id>`를 다시 열면 `/try?expired=1`로 돌아간다(체험 세션 삭제됨).
15. [ ] **방문 즉시 편집기·「고쳐 보기」 확인(#194, ADR-0032)** — 배포 직후 한 번(env·마이그레이션 없음 — `POST sessions/`의 `graph`는 선택 칸이라 옛 번들도 그대로 돈다).
    1. `https://flow.sandcorp.co.kr/try?template=home` 진입 직후 `GET /api/try/session/` = `null`(Network 탭), 카드·버튼 없이 편집기가 뜨고 머리줄에 「첫 저장 때 체험이 시작돼요」.
    2. 노드를 끌어 옮기기만 하면 `POST sessions/`가 없다(위치만은 첫 쓰기가 아님). 새로고침해도 위치가 남는다.
    3. 노드 설정을 바꿔 「설정 적용」 → `POST sessions/` 본문에 `graph`, 응답 201 `draft` → 「초안 저장됨」·「남은 대화 N턴」. 새로고침 → 같은 `flow_id`, 고친 값 그대로.
    4. 카드 화면 `/try`에서 「고쳐 보기」 → `/try?template=…`로 이동만(POST 없음). `/admin-ui/try/view/<id>`는 `/try?template=<id>`로 돌아간다.
    5. 바깥 사이트 홈 iframe(`/try?embed=1&template=home`): 곧바로 편집기. 929px 폭에서 캔버스가 위, 노드 목록은 아래. 편집 전 「이 흐름으로 가입」 → 새 탭이 `/admin-ui/try/signup`을 거쳐 sandcorp 로그인으로, iframe에서 `GET /session/`이 새 탭과 같은 세션.
    6. 오늘 이 네트워크의 체험 3개를 다 쓴 뒤 `/try?template=home`: 편집기는 열리고, 설정을 바꾸면 「저장하지 못했습니다: 오늘 이 네트워크에서…」인데 화면 값은 유지된다.
    7. 두 탭에서 같은 `/try?template=home`을 열어 한쪽을 먼저 저장 → 다른 쪽에서 저장해도 두 번째 체험이 안 생기고 이 탭 편집이 반영된다. 쿠키를 지우고 저장하면 첫 화면으로 튕기지 않고 안내가 뜬다.
16. [ ] **M8 MCP 운영 확인(우산 #207, #208~#215·#223·#216)** — 아래 순서대로 한 번에 돈다. 마이그레이션은 새 표·칸뿐이다(`mcp.0001` `mcp_audit_event`, `mcp.0002` `mcp_confirm_use`, `mcp.0003` `legacy_scope` 칸). 기존 표·데이터는 그대로다.
    - **환경 전제**: 운영 `.env`의 새 키는 없다(`MCP_AUDIT_RETENTION_DAYS`는 기본 180). auth 리소스 7(`https://flow.sandcorp.co.kr/mcp`)에 `flow.deploy`(id 16)·`flow.admin`(id 17)이 등록돼 members에게 허용돼 있다(끝남, `scopes list`에서 4개 모두 members=on).
    - **세션 준비**: claude.ai의 MCP 도구 목록은 대화를 시작할 때 고정된다. **새 도구는 새 대화에서만 보인다**(#208·#210·#211·#212에서 확인이 밀린 까닭). Admin 계정으로 새 대화를 열고 아래를 돈다. Member 거부 확인은 Member 계정이 있어야 하고, 없으면 시험(백엔드)으로 갈음한다.

    | # | 항목 | 확인 방법 | 상태 |
    |---|---|---|---|
    | 1 | 마이그레이션 | `mcp.0001`~`0003` 적용 | 확인됨(build 90·91·92) |
    | 2 | 정리 cron | root crontab 매일 04:30 `docker compose -f docker-compose.prod.yml exec -T api python manage.py prune_mcp_audit >> /var/log/sandcorp-flow-cron.log 2>&1`. 수동 실행 출력 `pruned N MCP audit event(s), M spent confirm token(s)` | 확인됨(build 90·91) |
    | 3 | 쓰기 한 줄 기록 | `save_version`(미배포)을 한 번 부르면 `mcp_audit_event`에 `result_code=ok`로 tenant·user·sub·client_id·jti가 찬다 | 확인됨(build 90, id 1) |
    | 4 | 스코프 4개 | `curl -s https://flow.sandcorp.co.kr/.well-known/oauth-protected-resource/mcp`의 `scopes_supported` 4개 | 확인됨(build 92) |
    | 5 | 재연결 전 legacy | 안 끊은 옛 커넥터로 `deploy_version`(이미 배포 중인 번호) → 성공 + 응답 `notice`, 감사 `legacy_scope=true` | 확인됨(build 92, id 2) |
    | 6 | 재연결 | 커넥터를 끊고 다시 연결 → 동의 화면에 4개 스코프. 같은 연결로 `deploy_version`은 `notice` 없음, 감사 `legacy_scope=false`. step-up은 쓰지 않는다 | 확인됨(build 92, id 3) |
    | 7 | `rollback_flow` | 배포 번호가 2 이상인 흐름에서 호출 → 바로 앞 번호 배포(2단계 없음). Member는 `admin_required` | 새 대화에서 확인 |
    | 8 | `list_audit_events` | Admin이 호출 → 위 7·`deploy_version` 호출이 최신 순으로 보인다(`tool`·`result_code`·`legacy_scope`·`confirm_stage`). `GET /api/tenant/audit-events/`(Admin 세션)도 같은 줄. Member는 `admin_required`·403 | 새 대화에서 확인 |
    | 9 | 읽기 10개 | `get_settings`·`list_members`·`list_invites`·`list_secrets`·`list_allowed_domains`·`get_usage`·`list_deploy_requests`·`get_session_trace`·`list_visitors`·`get_visitor_memory`. **`get_settings` 응답에 API 키·`********`·base_url·웹훅 주소가 없고**(`api_key_set`·`webhook_set` 불리언만) `list_invites`에 토큰·링크가 없다 | 새 대화에서 확인 |
    | 10 | `update_settings` | 환영 문구 같은 비밀 아닌 칸 하나를 바꾸고 응답 `changed{before,after}` 확인(원래 값으로 되돌린다). Provider·slug 칸을 보내면 `invalid_arguments`. 감사에 `tool=update_settings` | 새 대화에서 확인 |
    | 11 | 2단계 한 번 | `set_public_flow_view`(켜기/끄기)를 인자만으로 부르면 `confirm_required`+미리보기+`confirm_token`(실행 안 됨) → 미리보기를 보고 같은 인자에 토큰을 실어 다시 부르면 실행(원래 값으로 되돌린다). 감사에 같은 도구 `preview`·`confirm` 두 줄(토큰 값은 `[redacted]`). 같은 토큰 재사용은 `confirm_token_used` | 새 대화에서 확인 |
    | 12 | `self_approval` | 승인 필요 테넌트에서 내가 낸 배포 요청을 `approve_deploy_request`로 부르면 **미리보기부터** `self_approval`(토큰 없음). 다른 Admin의 요청이면 미리보기→확정으로 승인 | 대기 요청이 있는 flow.deploy 토큰으로 확인됨(#213 PR 노트: 대기 요청 미리보기→확정). 자기 승인 거부는 새 대화에서 |
    | 13 | URL 가드 | `add_document_url`에 사설 IP(`http://10.0.0.1/`)·`localhost` → `url_not_allowed`(토큰 없음, 가져오지 않음). 공개 URL이면 미리보기에 `already_registered` 여부 | 새 대화에서 확인 |
    | 14 | 팀 도구 미리보기(확정하지 않는다) | `change_member_role`·`deactivate_member`·`cancel_invite`를 미리보기까지만. 자기 강등·자기 비활성화는 `warning`, 마지막 Admin은 `last_admin`, `cancel_invite` 응답에 토큰·링크 없음 | 새 대화에서 확인 |
    | 15 | 설정 화면 HITL 저장(#223) | 관리 화면 설정에서 상담 시간대를 잘못된 값(`Asia/Seoul2`)으로 저장 → 400 문구가 저장 실패로 보이고, 올바른 IANA 이름·시간표는 저장된다 | 화면에서 확인 |
    | 16 | 모델 단가 일일 대조(#236) | root crontab 매일 05:00 `docker compose -f docker-compose.prod.yml exec -T api python manage.py check_model_prices >> /var/log/sandcorp-flow-cron.log 2>&1`. 수동 실행(`... exec -T api python manage.py check_model_prices; echo exit=$?`) 기대 출력: 한 줄 `모델 단가 대조: 문제 없음 (표 16개 모델)` + 종료 코드 0(`claude-haiku-5-5`의 `구간 단가 있음(대조 제외)` 줄은 정상). 문제가 있으면 `문제 있음`(종료 1: 표에 없는 모델·단가 차이 1% 초과·LiteLLM에 키 없음) 또는 `대조 실패`(종료 2: 파일 못 받음·형식 바뀜) 뒤에 줄별 내용이 붙고, 로그에 warning/error가 남는다. 선택 웹훅은 아래 env 2개를 `.env`에 넣고 재배포해야 켜진다 | 운영 담당 등록 전 |
    | 17 | 사용량 비용 다시 계산(#244, 일회성) | `docker compose -f docker-compose.prod.yml exec -T api python manage.py reprice_usage --fix-mismatch`(dry-run, 아무것도 안 바뀜). 기대 출력: 바꿀 행마다 한 줄 `  id=266 tenant=… chat claude-haiku-5-5 2026-10-28 requests=4 cost 0.000374 -> 0.000869 unpriced 0 -> 0 (작게 기록됨)`과 끝 줄 `reprice_usage (dry-run): 바꿀 행 N개 — 쓰려면 --apply`. 확인할 것: id 266이 들어 있고 전·후 값이 이슈 표(0.000374 → 0.000869)와 같다, 다른 줄도 「토큰×지금 단가」로 납득된다(구간 단가 모델 `claude-haiku-5-5`는 낮은 구간 단가 기준 근사). 확인한 뒤 같은 명령에 `--apply`를 붙여 돌리면 줄은 같고 끝 줄이 `reprice_usage (apply): 바꾼 행 N개`. 다시 dry-run하면 `바꿀 행 0개`. 큰 쪽으로 어긋난 행·지금도 단가 없는 모델 행은 건드리지 않는다. 사용량 화면에서 id 266 비용 확인 | 운영 담당 실행 전 |
    | 18 | 탈퇴 무료 대화 이력 정리(#600) | root crontab 매일 04:40 `docker compose -f docker-compose.prod.yml exec -T api python manage.py prune_trial_withdrawals >> /var/log/sandcorp-flow-cron.log 2>&1`. 수동 실행 출력 `pruned N trial withdrawal(s)`. 탈퇴 때 남긴 이메일 해시를 보관 1년 뒤 지운다(`tenants.0021` `trial_withdrawals` 새 표) | 운영 담당 등록 전 |

    - **호환 분기 걷기(#220) — 끝남**: `registry.py` 호환 절·`Tool.legacy_scope`, 두 도구의 `legacy_scope=`, `protocol.py` 분기·`notice`를 지웠다. 이제 `flow.write`만 가진 옛 커넥터의 `deploy_version`·`rollback_flow`는 403(`scope="flow.deploy"`)이고 재연결로 푼다. 감사 표 `legacy_scope` 칸은 지난 기록 보존용으로 남기며 늘 false다(칸 삭제 마이그레이션 없음). 5번 행(legacy 성공)은 더는 재현되지 않는다.
    - **되돌리기**: 11·10에서 바꾼 값은 원래대로 되돌린다. 감사 행은 보존 180일 뒤 `prune_mcp_audit`가 지운다. `started`로 남은 행은 「결과 모름」이다(`MCP audit result write failed` 로그와 함께 본다).
17. [ ] **MCP 스코프 전환 순서(#210, 참고)**: 위 16번의 4~6은 이 순서를 따른다 — (1) auth에 `flow.deploy`·`flow.admin` 등록 → (2) 배포로 `scopes_supported` 4개·`deploy_version` 호환 분기 → (3) 커넥터 재연결 → (4) 분기 걷기(#220, 끝남). 새 스코프 도구(`flow.admin` 도구·`approve/reject_deploy_request`)는 옛 연결에서 403 `insufficient_scope`이고 재연결로 풀린다.

18. [ ] **위젯 허용 사이트(#248, ADR-0034 E3)** — 배포 직후 한 번. **배포만으로는 아무것도 바뀌지 않는다**(목록이 비면 `frame-ancestors *`, 도입 전과 같다). 마이그레이션은 새 칸 둘뿐이다(`flows.0008`·`tenants.0015` `embed_origins`, DB 기본값 `[]`).
    1. **nginx 재생성 확인**: 이번 배포가 `nginx.prod.conf`의 `/chatbot/`에 `auth_request`를 더했다. deploy.sh가 conf 변경을 감지해 nginx를 다시 만든다(수동이면 `docker compose -f docker-compose.prod.yml up -d --no-deps --force-recreate nginx`).
       확인: `curl -sI https://flow.sandcorp.co.kr/chatbot/sandcorp/ | grep -i content-security`가 `frame-ancestors *`, 상태 200. `curl -s -o /dev/null -w '%{http_code}' https://flow.sandcorp.co.kr/_internal/embed-policy`가 404(바깥에서 닿지 않음).
    2. **목록 넣기(운영 담당)**: 관리 화면 설정 > 보안 「내 사이트에 붙이기」 카드의 「허용 사이트」에 sandcorp 테넌트 목록 `https://sandcorp.co.kr`, `https://www.sandcorp.co.kr`(그 사이트를 로컬에서 개발한다면 `http://localhost:*`도)을 넣고 저장한다(Admin, `flow.deploy`). 캐시는 저장 때 지워진다(그 밖에는 60초).
    3. **확인**: `curl -sI https://flow.sandcorp.co.kr/chatbot/sandcorp/ | grep -i content-security`가 `frame-ancestors 'self' https://sandcorp.co.kr https://www.sandcorp.co.kr`. 바깥 사이트 홈에서 위젯이 뜨고, 목록에 없는 출처(예: 임의의 정적 페이지에 같은 iframe)에서는 브라우저가 막는다(콘솔에 `frame-ancestors` 거부).
    4. **NPMplus**: `/chatbot/` 응답에 프록시가 `X-Frame-Options`나 다른 `Content-Security-Policy`를 덧붙이지 않는지 본다(`curl -sI …/chatbot/sandcorp/`에 XFO가 없어야 한다 — 있으면 iframe이 목록과 상관없이 막힐 수 있다).
    - **실패할 때**: 정책 엔드포인트가 죽거나 늦으면(api 재시작·롤아웃·5xx·2초 넘음) nginx는 `frame-ancestors *`로 위젯을 그대로 낸다(fail-open, 막지 않는다). 목록을 넣은 뒤라면 그 몇 초 동안 제한이 풀린다.
    - **MCP로도 바꿀 수 있다(#250)**: 테넌트 목록은 `set_embed_origins`, 흐름 목록은 `set_flow_embed`의 `origins`(Admin·`flow.deploy`·2단계·감사). 검증과 캐시 지우기는 화면과 같은 함수라 결과가 같다. 배포 후 확인(위 1~4)은 그대로다.
    - **되돌리기**: 목록을 비우면 곧바로 `*`. 설정째 되돌리려면 되돌리기 PR(병합 → 배포가 nginx를 다시 만든다). 칸은 남아도 옛 코드가 읽지 않는다.

### 바깥 사이트(sandcorp.co.kr)가 쓰는 Flow 주소(#39, #165)

**이 표가 바깥(바깥 사이트 등)에 약속한 주소의 단일 출처다.** README·다른 문서는 이 표를 가리키고, 주소를 바꾸면 `bash scripts/test-nginx-metrics.sh`(짧은 주소 계약)가 깨진다. 호스트는 `https://flow.sandcorp.co.kr`.

| 쓰임 | 주소 | 비고 |
|---|---|---|
| 체험 진입 | `/try` | 301 → `/admin-ui/try`(쿼리 보존). 템플릿 고르는 화면(카드의 「고쳐 보기」는 `/try?template=`으로 이동만) |
| 체험 — 홈 상담 | `/try?template=home` | 곧바로 `sandcorp_home` 편집기(방문 즉시 편집기, ADR-0032). 세션은 첫 저장·시험 대화에 생김 |
| 체험 — 쇼핑몰 고객 지원 | `/try?template=shop` | 곧바로 `shop_support` 편집기 |
| 체험 — 학원 예약 | `/try?template=academy` | 곧바로 `academy_reservation` 편집기 |
| 체험 — 가입 중간 페이지 | `/admin-ui/try/signup?template=home` | 임베드 「이 흐름으로 가입」 새 탭이 세션이 없을 때 가는 곳(세션을 만든 뒤 로그인으로). noindex·nofollow — 바깥 사이트가 직접 링크하지 않는다 |
| 공개 흐름 보기(읽기 전용) | `/flows/{slug}` — 예: `/flows/sandcorp` | 301 → `/admin-ui/flows/{slug}`. 테넌트가 「공개 흐름 보기」를 켠 경우만(꺼짐·없는 slug·미배포는 화면의 「공개된 흐름이 없습니다.」) |
| 공개 흐름 보기 API | `GET /api/public/flows/{slug}/` | 인증 없음, 200은 `max-age=60`, IP당 분당 60회 |
| 체험 임베드(iframe, #178) | `<iframe id="flow-try" src="https://flow.sandcorp.co.kr/try?embed=1&template=home" title="Flow 체험" allow="clipboard-write" style="width:100%;border:0;height:640px"></iframe>` + 아래 높이 수신 스니펫 | **임베드 모드**(ADR-0031). 권장 폭 100%(390~1200 확인)·초기 높이 640px(hello 뒤 실제 높이로 바뀜). `template=home`(`shop`·`academy`)이면 곧바로 편집기(세션은 첫 저장·시험 대화에 생김, 방문만으로는 안 만들어짐). 다크 호스트는 `&theme=dark`(`light`), 없으면 OS를 따름. 부모와 flow가 **같은 사이트**여야 한다 |
| 위젯 embed(iframe) | `<iframe src="https://flow.sandcorp.co.kr/chatbot/sandcorp/" width="400" height="600" style="border:none" allow="microphone"></iframe>` | 공개 slug URL, ADR-0011 — 토큰 없음. **바꾸지 않는다** |
| 공개 챗봇 페이지 | `/chatbot/sandcorp/` | 위 iframe과 같은 주소(slug `sandcorp`) |
| 흐름별 위젯 주소(#246) | `/chatbot/sandcorp/<embed_key>/` — 예: `<iframe src="https://flow.sandcorp.co.kr/chatbot/sandcorp/<embed_key>/" …>` | 바깥 사이트가 약속한 주소가 아니라 테넌트가 흐름마다 붙이는 주소(ADR-0034). 키는 흐름 「임베드」 패널·MCP `list_flows`(`embed_path`)에서 본다. 켜기·기본 흐름 바꾸기·허용 사이트는 admin 화면 또는 MCP `set_flow_embed`·`set_default_flow`·`set_embed_origins`(Admin, `flow.deploy`, 2단계)로 한다. 위 바깥 사이트 줄은 그대로다 |
| 위젯 SPA 자산 | `/embed/` | 위젯 base. 바깥 사이트는 직접 쓰지 않는다 |

#### 체험 임베드(바깥 사이트가 붙이는 법)

```html
<iframe id="flow-try" src="https://flow.sandcorp.co.kr/try?embed=1&template=home" title="Flow 체험"
        allow="clipboard-write" style="width:100%;border:0;height:640px"></iframe>
<script>
  const f = document.getElementById('flow-try')
  const FLOW_ORIGIN = 'https://flow.sandcorp.co.kr' // /try 는 301 로 같은 호스트의 /admin-ui/try 에 도착한다
  f.addEventListener('load', () => f.contentWindow.postMessage({ type: 'sandcorp-flow:hello' }, FLOW_ORIGIN))
  window.addEventListener('message', (e) => {
    if (e.origin !== FLOW_ORIGIN || e.source !== f.contentWindow) return
    if (e.data && e.data.type === 'sandcorp-flow:height') f.style.height = e.data.height + 'px'
  })
</script>
```

- **초기 높이 640px의 근거**: 929px 폭(격자가 한 줄로 쌓이는 폭)에서 캔버스가 위 약 100~520px에 보이고 내용 높이가 약 932px로 고정이다. 높이 메시지로 곧 실제 값으로 자라므로 640px이면 첫 화면에 캔버스 전체와 아래 노드 목록 일부가 보인다. 1200px(3열)·390px(폰)도 첫 화면에서 편집기가 보인다.
- **「고쳐 보기 시작」은 없다**: iframe `src`를 열면 곧바로 편집기다. 부모 쪽에 그 버튼·설명 문구가 있었다면 지운다.
- **높이 규약**: 부모가 `{type:'sandcorp-flow:hello'}`를 FLOW 출처로 보내면 iframe이 `event.source === window.parent`일 때만 `event.origin`으로 `{type:'sandcorp-flow:height', height}`를 보낸다(내용이 바뀔 때마다). hello 전엔 아무것도 안 보낸다. 부모는 `e.origin`·`e.source`를 꼭 확인할 것(위 스니펫). 호스트가 iframe 높이를 늘려도 순환하지 않는다(임베드에선 뷰포트 단위를 안 쓴다).
- **바깥 사이트 쪽 전제**: CSP를 새로 걸면 `frame-src https://flow.sandcorp.co.kr`이 필요하다(지금은 CSP 없음). 임베드 전용 블록의 허용 호스트는 고정한다.
- **flow 쪽 전제**: 운영 `.env`의 `TRY_EMBED_ORIGINS`(공백 구분 — `TRY_EMBED_ORIGINS="https://sandcorp.co.kr https://www.sandcorp.co.kr"`)가 `/admin-ui/try` 문서의 CSP `frame-ancestors 'self' …`가 된다(위 #179 항목). NPMplus가 flow 호스트에 붙이는 `X-Frame-Options: SAMEORIGIN`은 `/admin-ui/try`에서 빼야 한다(upstream 쪽 — 이미 제거됨, #179). 목록에 없는 사이트의 iframe은 브라우저가 거부한다.
- **같은 사이트 필수**: 체험 쿠키가 `SameSite=Strict`라 부모(`sandcorp.co.kr`)와 flow(`flow.sandcorp.co.kr`)의 eTLD+1이 같아야 iframe 안 체험이 동작한다. 다른 사이트 부모에선 `/api/try/…`가 401이다.
- 「이 흐름으로 가입」과 그 밖의 바깥 링크는 새 탭(`target=_blank rel=noopener`)으로 열린다 — 새 탭은 일반(비임베드) 화면이고 같은 체험 쿠키를 쓴다. 세션이 아직 없으면(편집 전) 가입 링크는 `/admin-ui/try/signup?template=…`(`rel="noopener nofollow"`)이고, 이 페이지가 세션을 만들어 로그인으로 보낸다. 새 탭은 iframe과 sessionStorage가 달라 iframe 안의 미저장 위치 이동은 가입 사본에 실리지 않는다(첫 진짜 쓰기 뒤에는 세션이 있어 해당 없음).
- 시험: `e2e/tests/try-embed.spec.js`(화면·순환 없음), `e2e/tests/try-embed-hosts.spec.js`(같은 사이트 두 호스트 iframe 여정 — 첫 저장 세션·새로고침 세션·가입 새 탭·hello→height), `e2e/tests/try-lazy.spec.js`(POST 0→1→1), 프레임 거부 헤더는 `bash scripts/test-nginx-metrics.sh`.

- 체험 템플릿 slug는 `backend/apps/flows/examples/*.json`의 예제 이름과 `admin/src/lib/tryTemplates.ts`의 `SHORT` 표가 단일 출처다(`home`·`shop`·`academy`; 전체 id `sandcorp_home`·`shop_support`·`academy_reservation`도 그대로 받는다). 모르는 값은 편집기를 열지 않고 카드 고르기 화면에 「그 템플릿을 찾지 못했어요」를 보인다. 예전 `/admin-ui/try/view/:id`(읽기 전용 흐름 보기)는 `/try?template=:id`로 리다이렉트된다.
- 방식: **301 리다이렉트**(그 경로에서 바로 서빙하지 않음). SPA는 basename `/admin-ui` 아래에서만 돌고 자산·라우터·방문 지표(sub_filter)가 거기 맞춰져 있어, 같은 index.html을 `/try`에도 서빙하면 주소가 둘이 된다. 301이면 브라우저 주소창이 `/admin-ui/try…`로 바뀌어 새로고침·공유가 한 주소로 모이고, 지표 스니펫은 도착한 페이지에 한 번만 붙는다(리다이렉트 응답엔 본문이 없다). `Location`은 상대 경로(`absolute_redirect off`) — NPM이 TLS를 종단해 이 nginx는 http:80이라 절대 URL이면 `http://`로 내려가기 때문이다.
- 겹침 없음: 정확히 `/try`·`/try/`와 `/flows/` 접두만 잡는다(`/tryout`·`/flowsX`·`/flows`는 404). `/api/`·`/embed/`·`/chatbot/`·`/mcp`·`/favicon.ico`·`/admin-ui/`·랜딩 `location = /`는 그대로(계약 시험이 확인).
- 앱 안쪽 `navigate`(예: 공개 흐름 보기의 「고쳐 보기」)는 SPA basename 안이라 `/admin-ui/try…`로 가도 된다. 바깥에 노출되는 링크(랜딩 「체험해 보기」·템플릿 링크, 설정 「공개 흐름 보기」에 보이는 주소)만 짧은 주소다.
- 예전 주소 `/admin-ui/try`·`/admin-ui/flows/{slug}`도 계속 열린다(호환).

- [ ] **nginx 재적재(#165)**: 이번 배포가 `nginx.prod.conf`에 짧은 주소 location을 더했다. nginx는 싱글톤이지만 deploy.sh가 conf 변경을 감지해 자동 재생성한다(추가 작업 없음; 수동이면 `docker compose -f docker-compose.prod.yml up -d --no-deps --force-recreate nginx`). 확인: `curl -sI 'https://flow.sandcorp.co.kr/try?template=home'`가 `301`·`location: /admin-ui/try?template=home`, `curl -sI https://flow.sandcorp.co.kr/flows/sandcorp`가 `301`·`location: /admin-ui/flows/sandcorp`. NPMplus 쪽 작업은 없다(같은 호스트·경로 전달 그대로 — `/try`·`/flows/`를 막는 별도 규칙이 있으면 풀 것).

- [ ] **nginx 재적재(#142)**: 이번 배포가 `backend/nginx/nginx.prod.conf`에 `location = /favicon.ico`를 더했다. nginx는 싱글톤이라 rollout 대상이 아니다 — 배포 후 nginx 컨테이너를 재시작(또는 `nginx -s reload`)해야 반영된다. 확인: `curl -sI https://flow.sandcorp.co.kr/favicon.ico`가 200.
- [ ] **방문 지표 스니펫(#154)**: 운영 `.env`에 `METRICS_SNIPPET_URL=https://metrics.sandcorp.co.kr/m.js`(필요하면 `METRICS_SITE_KEY`, 기본 `flow`)를 넣는다. 방식: nginx 컨테이너가 시작할 때 `backend/nginx/flow-metrics.conf.template`을 envsubst해 `sub_filter`가 랜딩·약관·처리방침·admin `index.html`의 `</head>` 앞에 `<script defer src=… data-site=…>`를 넣는다(위젯 `/embed/`·`/chatbot/`은 제외, URL이 비면 태그 없음). 정적 HTML은 CI에서 빌드돼 env를 굽지 않는다. **반영**: nginx는 싱글톤·rollout 대상이 아니고 env는 컨테이너 시작 때만 읽으므로, `.env`를 바꾼 뒤 `docker compose -f docker-compose.prod.yml up -d --no-deps --force-recreate nginx`(이번 배포는 nginx.prod.conf가 바뀌어 deploy.sh가 자동 재생성하므로, `.env`를 **배포 전에** 채워 두면 추가 작업이 없다). 확인: `curl -s https://flow.sandcorp.co.kr/ | grep -o '<script defer src="https://metrics[^>]*>'`가 한 줄, `curl -s https://flow.sandcorp.co.kr/embed/ | grep -c metrics`가 0. 며칠 뒤 방문 지표 서비스(다른 사내 저장소, 비공개)에서 key `flow`의 방문 집계와 포트폴리오 Flow 카드·홈 합계를 확인. SPA 경로 전환(pushState)은 m.js가 스스로 잡는다. 시험: `bash scripts/test-nginx-metrics.sh`.
- [x] **iframe 허용 출처(#179)**: 운영 `.env`에 `TRY_EMBED_ORIGINS=https://sandcorp.co.kr,https://www.sandcorp.co.kr`(운영 담당이 이미 넣음; 이름은 `.env.example`). 앱 nginx는 `X-Frame-Options`를 내지 않고 CSP `frame-ancestors`만 낸다: `/admin-ui/try`·`/admin-ui/try/…` = `'self'` + `TRY_EMBED_ORIGINS`(공백 구분, 비면 `'self'`만), 그 외 `/admin-ui/`·랜딩 `/`·`/privacy`·`/terms` = `'self'`, 위젯 `/embed/` = `*`, `/chatbot/` = 허용 사이트 목록에 따라(#248 — 비면 `*`, 아래 18번). 방식은 지표와 같은 envsubst 템플릿(`flow-metrics.conf.template`)이고 env는 컨테이너 시작 때 읽는다(변경 시 nginx 재생성). 확인: `curl -sI https://flow.sandcorp.co.kr/admin-ui/try | grep -i content-security`. **NPMplus가 모든 경로에 붙이는 `X-Frame-Options: SAMEORIGIN`의 조정(경로별 또는 호스트 전체)은 운영 담당 몫** — CSP `frame-ancestors`가 있으면 현대 브라우저는 XFO를 무시하지만 구형·비호환 클라이언트를 위해 프록시 쪽을 빼야 앱 계약이 그대로 보인다. 시험: `bash scripts/test-nginx-metrics.sh`.
- [ ] **링크 공유 카드(#186)**: 정적 head 메타(`og:*`·`twitter:*`)와 이미지는 이미지 빌드에 구워져 배포만으로 반영된다(nginx 재생성 불필요). 확인: `for u in / /terms /admin-ui/; do curl -s https://flow.sandcorp.co.kr$u | grep -o 'property="og:image" content="[^"]*"'; done`이 `/embed/flow/og.png`·`/admin-ui/flow/og.png`를 내고, `curl -sI https://flow.sandcorp.co.kr/embed/flow/og.png`가 200 `image/png`, `curl -s https://flow.sandcorp.co.kr/embed/ | grep -c og:image`가 0. 카드 미리보기(디스코드·X 카드 검사)는 사람이 붙여 보고, 안 갱신되면 각 서비스의 캐시(디스코드는 쿼리를 붙인 주소로 시험)를 의심한다. **이미지 재생성**: `bash scripts/og-image/build.sh`(원본 `scripts/og-image/og-*.svg`, docker 안 Chromium 렌더, Pretendard는 `PRETENDARD_DIR`) 후 `widget/public/flow/og.png`·`admin/public/flow/og.png`를 커밋. 시험: `bash scripts/test-nginx-metrics.sh`.
- [ ] **nginx 접근 로그 시간(#185)**: 이번 배포가 `nginx.prod.conf`에 `log_format`을 더했다. deploy.sh가 conf 변경을 감지해 nginx 컨테이너를 자동 재생성한다(짧은 재시작). 확인: `docker compose -f docker-compose.prod.yml logs --tail 5 nginx`의 줄 끝에 `rt=0.00x urt=…`가 찍히는지, `curl -sI https://flow.sandcorp.co.kr/`가 200인지.

## nginx 접근 로그 — 느린 요청 찾기 (#185)

운영 nginx(`nginx.prod.conf`)의 접근 로그는 기본 combined 줄 **끝에** 두 시간을 덧붙인다(앞부분은 combined 그대로라 기존 파서가 안 깨진다). 로그는 컨테이너 stdout이라 `docker logs`로 본다.

```
172.18.0.1 - - [26/Oct/2026:09:12:03 +0000] "POST /api/chat/message HTTP/1.1" 200 812 "-" "Mozilla/5.0 ..." rt=1.482 urt=1.480
172.18.0.1 - - [26/Oct/2026:09:12:04 +0000] "GET /terms HTTP/1.1" 200 2880 "-" "Mozilla/5.0 ..." rt=0.000 urt=-
```

- `rt` = nginx가 요청을 받아 응답을 다 보낼 때까지(느린 클라이언트 전송 포함, 초). `urt` = api가 응답한 시간. 정적 응답은 `urt=-`, 업스트림 재시도는 `0.001, 0.250`처럼 쉼표로 이어진다.
- `rt`와 `urt`가 비슷하면 api가 느린 것, `rt`만 크면 클라이언트 전송이 느린 것이다. SSE(`/api/chat/stream`)는 연결을 오래 유지하므로 `rt`가 길어도 정상이다.

```bash
N="docker compose -f docker-compose.prod.yml logs --no-log-prefix --since 1h nginx"
# rt 가 1초 넘는 /api 요청 수 (SSE 제외)
$N | grep ' /api/' | grep -v '/api/chat/stream' | sed -E 's/.* rt=([0-9.]+) .*/\1/' | awk '$1>1' | wc -l
# 느린 /api 요청 상위 엔드포인트(경로·메서드별 건수)
$N | grep ' /api/' | grep -v '/api/chat/stream' | awk '{for(i=1;i<=NF;i++) if($i ~ /^rt=/){split($i,a,"="); if(a[2]>1) print $6, $7}}' | sort | uniq -c | sort -rn | head
```

## 관련 문서
- [ADR-0032](./adr/0032-try-session-created-on-first-write.md) — 체험 세션은 첫 쓰기 때 만든다(방문 즉시 편집기)
- [ADR-0031](./adr/0031-try-embed-mode.md) — /try 임베드 모드(같은 사이트·frame-ancestors·높이 규약)
- [ADR-0015](./adr/0015-zero-downtime-rolling-deploy.md) — 무중단 롤링 설계·기각안
- [ADR-0012](./adr/0012-per-tenant-llm-embedding-providers.md) — per-Tenant Provider(플랫폼 기본 off)
- [docs/event-pipeline.md](./event-pipeline.md) — 이벤트 파이프라인 운영

## 감시: health와 생존 신호 (#362)

- `GET /api/health`는 db(`SELECT 1`)와 redis(ping, 1초 타임아웃)를 보고, 운영에서는 worker·worker-chat·events의 생존 신호도 본다. 하나라도 실패면 **503** + `{"status":"error","failed":[...]}`(`workers`가 실패면 `workers_missing`에 역할 이름). 정상이면 200 `{"status":"ok"}`라 외부 감시(Gatus 등)가 이 주소의 상태 코드만 봐도 알림이 된다.
- `?scope=ready`는 db·redis만 본다. 컨테이너 healthcheck와 deploy.sh 스모크·롤링 교체가 쓴다 — worker 신호가 아직 없는 새 api를 막지 않고, worker가 죽었다고 api를 로테이션에서 빼지도 않는다.
- 생존 신호: worker(celery `worker_ready`)·worker-chat(taskiq startup)·events(`run_event_pipeline`) 프로세스의 스레드가 15초마다 redis 키 `flow:heartbeat:<역할>`(TTL 90초)을 갱신하고 `/tmp/flow-heartbeat`를 만진다. 점검할 역할은 api의 `HEALTH_REQUIRED_WORKERS`(쉼표 목록, 운영 compose가 채움 — 개발·시험은 비어 있어 점검하지 않는다). 프로세스가 죽거나 멈추거나 redis에 못 닿으면 최대 90초 뒤 health가 503이다. 스레드 생존 신호라 태스크 소비 자체를 증명하지는 않는다.
- worker·worker-chat·events 컨테이너 healthcheck는 그 파일이 90초 안에 갱신됐는지 본다(`docker ps`의 unhealthy).
- 외부 감시가 `/api/health`를 1~2분 간격으로 보고 실패 즉시 알린다면 redis·worker 정지는 약 2~3분 안에 잡힌다. 감시 쪽 조건은 상태 코드 200이면 충분하다(응답 본문 `[BODY]` 조건을 쓴다면 `status == ok`).
- **db·redis·nginx 재생성 판단(#362)**: deploy.sh는 세 서비스를 한 함수(`up_base_service`)로 올린다. 떠 있는 컨테이너가 image 문자열만 다르고 같은 이미지·같은 정의면 건드리지 않고, 아니면 `up`에 맡긴 뒤 「건너뛰기 불가 — 까닭」 한 줄(고정 digest 이미지가 호스트에 없음 / 이미지 ID 다름 / image 외 정의 다름)과 재생성 여부를 배포 로그에 남긴다.
