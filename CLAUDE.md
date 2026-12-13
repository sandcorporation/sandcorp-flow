# 작업의 순서
/grill-* /to-prd /to-issues /tdd 의 순서
작업 종료 후 README.md 업데이트
작업 내역별로 커밋

# 테스트 작성시
- **백엔드 시험 자리(#712)**: 한 앱만 보는 시험은 `backend/tests/by_app/<앱>/`, 여러 앱·배포·설정·kit 계약 시험은 `backend/tests/shared/`. 앱 자리의 시험은 그 앱의 코드가 참조하는 앱만 볼 수 있다(`python3 scripts/ci/backend_select.py --check`, ① lint 잡). 도우미·conftest·fixtures 는 `backend/tests/` 바로 아래.
- 새 시험은 test-speed-budget 스킬 「시험 짜는 법」을 따른다: 단위는 DB·네트워크·sleep 없이, DB 는 꼭 필요한 시험만, 공용 데이터는 한 번만 만든다, e2e 는 핵심 흐름만.
- RED/GREEN/REFACTOR 사이클을 따르세요.
- 기본적으로 MOCK을 사용하지 마세요. 실제 객체를 사용하세요. (내부 협력자/우리 코드는 절대 mock하지 않음)
- 예외: 비결정적인 외부 경계(예: LLM/OpenRouter 호출)는 결정적 Fake/Mock으로 교체하세요. 테스트는 외부 모델의 판단 품질이 아니라 우리 코드의 동작을 검증해야 합니다. 단, DB·SSE·HTTP 수신부 등 결정적으로 만들 수 있는 것은 실제 객체를 사용하세요. **임베딩은 기본 시험에서 결정적 가짜**(`fake_llm`의 `/v1/embeddings` — 같은 글이면 같은 1024차원 정규화 벡터, HTTP·사용량 기록 경로는 실제)를 쓰고, 실제 bge-m3(ollama)는 `real_embedding` 마커 시험에서 **수동으로만** 돌립니다(`TEST_REAL_EMBEDDING=1 bash scripts/test.sh`).
- 가능한한 모든 유저 스토리를 테스트하세요. (예: 로그인, 로그아웃, 회원가입 등)
- 테스트는 독립적이어야 합니다. 다른 테스트에 의존하지 마세요.
- **고정 시간 대기 금지, 사건을 기다리세요.** `waitForTimeout`·`networkidle`·`setTimeout`/`sleep` 대신 web-first 단언, `waitForResponse`(동작 전에 걸기), `e2e/tests/settle.js`의 `settled`(화면 가라앉음)·`trackRequests().idle()`(요청 끝남), vitest는 `findBy*`/`waitFor`/`admin/src/flushAsync.ts`를 쓰세요. `scripts/lint-fixed-waits.sh`(pre-commit 훅)가 막고, 정말 사건이 없을 때만 같은 줄 끝에 `// wait-ok: 이유`로 풉니다. fake 지연 마커(`[[delay:N]]`)는 의도된 지연이라 해당 없습니다.

# 인증

- 인증 코드는 sandcorp-authkit에서, 이 저장소에는 어댑터 한 파일(`backend/apps/tenants/authkit.py`)만. 시험 대역은 `sandcorp_authkit.testing`이고 Flow 기본값만 `backend/tests/authkit_fakes.py`에 둔다(#282).

# 테스트 실행 (무조건 Docker)

- **PR 검사에 맡긴다.** 시험 묶음 전체(`bash scripts/ci/check.sh`, 전체 `scripts/test.sh`·e2e 전체)는 로컬에서 돌리지 않는다 — PR을 열면 GitHub Actions 워크플로 `.github/workflows/pr-check.yml`이 PR 머지 결과로 `scripts/ci/check.sh`의 단계(lint·deploy.sh 시험·pytest·vitest·typecheck·OpenAPI 드리프트·nginx·e2e)와 파괴적 migrate 검사·vite build를 잡마다 나란히 돌린다. `gh pr checks <PR> --watch`로 기다리고 **전 잡 초록일 때만** 병합하며, 병합 뒤에는 release.yml(검사·이미지 병렬→`production` 승격)을 거쳐 배포 잡이 production을 배포하므로 `wait-deploy.py --job <배포 잡> --pr <PR> --start-timeout 30`으로 기다린다(승격까지 10분 남짓이라 기본 10분이면 NO_BUILD로 끝날 수 있다. release가 깨지면 배포가 없다 — `gh run list --workflow release.yml -L 3`, docs/deployment.md 「전체 흐름」·「PR 검사」). Jenkins PR 잡과 해당 Jenkinsfile·설정은 폐기했다. CI·PR 검사·이미지 빌드는 GitHub Actions 전용이며 Jenkins는 production 이미지 배포만 한다.
- **로컬은 바꾼 부분과 관련된 시험만.** 시험이 실패하면 그 시험만 좁혀서(`scripts/test.sh tests/by_app/rag/test_rag.py::test_fn`, `-k`, 스펙 파일:줄) 다시 돌린다. 바꾼 코드에 닿는 시험 파일 하나(`bash scripts/test.sh tests/by_app/rag/test_document_label_race.py`)를 돌리거나, PR 검사가 고르는 대상을 `git diff --name-only origin/main | python3 scripts/ci/backend_select.py`로 본다. 일부 단계만 보려면 `CHECK_ONLY="backend vitest" bash scripts/ci/check.sh`.
- **모든 테스트는 Docker 컨테이너에서 실행합니다. 호스트에서 직접 `pytest`/`vitest`/`npm test`를 돌리지 마세요.** 호스트엔 DB(Postgres+pgvector)·Redis·fake-llm이 없어 결과를 신뢰할 수 없습니다.
- **이미지 빌드에 자격이 필요 없다**: backend 이미지는 `sandcorp-authkit`을 공개 저장소 sandcorp-auth에서 git+https로 받는다(#320). ssh-agent·`ssh-add`는 필요 없다.
- **백엔드**: 로컬은 `bash scripts/test.sh tests/by_app/<앱>/test_xxx.py[::test_fn]` 또는 `tests/shared/test_xxx.py`(시험 파일 지정). `bash scripts/test.sh`(전체)는 CI용이다. 이 스크립트가 `docker-compose.test.yml`로 필요한 인프라(db·redis·fake-llm)를 띄우고 종료 시 정리합니다. ollama는 기본으로 뜨지 않습니다(임베딩은 가짜). OCR은 테넌트 Vision Provider라 컨테이너가 없고 시험은 `transcribe_image` Fake입니다.
- **compose 프로젝트 이름은 워크트리마다 다르다**(#386, `scripts/compose-project.sh`): `test.sh`·`gen-admin-api.sh`는 저절로 따르고, compose 를 직접 부를 때(e2e·vitest·`down -v`)는 `bash scripts/dc.sh <test|dev> …`를 쓴다 — 맨 `docker compose -f …`는 파일의 고정 `name:`이라 다른 워크트리 스택과 겹친다. `COMPOSE_PROJECT_NAME`을 주면 그것을 쓴다.
- **프론트(admin/widget)**: Docker node 컨테이너에서 vitest 실행. 예) `bash scripts/dc.sh dev run --rm --no-deps admin sh -c "npx vitest run src/sessionRoles.test.tsx"`(시험 파일 하나; `npm run test:run`은 전체라 CI용). node_modules 는 기계 공용 store(`~/.cache/sandcorp-dep-store`, `scripts/dep-store.sh`)의 잠금 파일 해시 트리를 마운트하므로 dc.sh 가 알아서 준비하고 `npm install` 은 필요 없다(#520). (vitest는 jsdom+fetch mock이라 백엔드 인프라가 불필요하므로 `--no-deps`로 `api` 의존만 건너뛰는 것은 정상입니다.)
- **백엔드에선 테스트가 요구하는 인프라(DB·Redis·fake-llm)를 건너뛰지 마세요.** 일부만 띄우고 돌리면(`--no-deps` 등) 통과처럼 보여도 인프라 의존 테스트가 조용히 실패·누락됩니다. 백엔드 검증은 항상 `scripts/test.sh`로 풀스택에서.

- **`real_embedding` 마커 시험**(`TEST_REAL_EMBEDDING=1 bash scripts/test.sh`)은 임베딩이 바뀔 때만 돌린다 — bge-m3 교체, 가짜 임베딩 계약 변경, 임베딩 코드를 바꾸는 PR에서 그 작업자가 실행한다. 정기 실행이나 배포 전 수동 실행은 하지 않는다.

## 시험 시간 한도 (#257, 스킬 `test-speed-budget`)

- **백엔드**: 시험 하나의 본문 CPU(이 프로세스+자식)가 **1.0초**를 넘으면 통과도 실패다(`backend/tests/conftest.py`의 훅). 한도는 환경변수 `TEST_CPU_LIMIT`(초, `0`이면 끔)로 덮고 기본값은 1.0이다 — 붐비는 머신 보정은 `TEST_CPU_LIMIT=1.5 bash scripts/test.sh`. 목표는 0.5초(지금 최댓값 약 0.42초). **한도를 올리는 것은 마지막 수단이고 사람의 결정이다** — 넘으면 원인을 줄인다(비싼 준비는 세션·모듈 픽스처로, 로컬 HTTP 서버는 `serve_forever(poll_interval=0.01)`로 종료 대기를 줄인다). 시험별 시간은 `scripts/test.sh`가 `backend/.junit/backend.xml`에 남긴다(속성 `cpu_seconds` = 본문 CPU, `time` = setup·teardown 포함 벽시계). `python3 ~/.claude/skills/test-speed-budget/snippets/junit_slowest.py backend/.junit/backend.xml 20 0.5`로 느린 시험을 찾고, `time`만 크고 `cpu_seconds`가 작으면 본문이 아니라 준비·대기다.
- **e2e**: 시험 하나(앞뒤 걸이 포함) **3초**, 재시도 0(`e2e/playwright.config.js`). 스펙에서 `test.setTimeout`/`test.slow`로 올리지 않는다 — 긴 시나리오는 시험을 쪼개고 앞 단계는 화면이 아니라 API로 만든다. admin·widget은 Vite dev가 아니라 이미지 빌드 때 `vite build`한 결과를 `vite preview`로 서빙한다(`Dockerfile.e2e`; dev는 화면을 처음 열 때 모듈을 변환해 시험 시간을 부풀렸다). 스펙이 쓰는 주소·프록시는 dev와 같다. 화면 코드를 고치면 `bash scripts/dc.sh test build`를 다시 해야 e2e에 반영된다. 워커는 Playwright 1(`E2E_WORKERS`)·api 2(`E2E_API_WORKERS`)가 기본이다 — 한 잡 안 병렬 일꾼도 시험 쪼개기라 CI 는 1 이다(#625, `scripts/ci/split-lint.py`). 부하(CPU 4개 점유) 실측에서 api 1워커는 2초 넘는 시험이 2건으로 늘었고, api 4워커는 2워커와 같았다. `fake-llm`의 `[[delay:N]]` 마커는 1초 이하로 쓴다(소수 가능, 예 `0.5`). 시험별 시간은 json 리포터(`npx playwright test --reporter=line,json`, `outputFile`)의 `duration`으로 보고, 2초를 넘는 시험은 쪼갤 거리다. 판마다 `down -v`로 새로 띄운다 — 스택을 이어 쓰면 온보딩 한도(`ONBOARDING_RATE_LIMIT_PER_HOUR` 10/시간)가 차서 try-claim 이 429로 떨어진다(시간 초과처럼 보인다). try-* 스펙을 `--repeat-each`로 반복할 때만 덮어쓰기 compose로 `TRY_SESSIONS_PER_IP_PER_DAY`·`ONBOARDING_RATE_LIMIT_PER_HOUR`를 올린다.
- **vitest**: 한도를 걸지 않는다(CPU 방식이 맞지 않는다). 분포만 본다: `npx vitest run --reporter=junit --outputFile.junit=<경로>` 후 `junit_slowest.py`.

# admin API 클라이언트 (OpenAPI 코드젠)

- admin의 HTTP 클라이언트(`admin/src/generated`)는 백엔드 OpenAPI에서 **orval로 자동 생성**됩니다(ADR-0014). **손으로 편집하지 마세요.**
- **백엔드 Ninja Schema/엔드포인트를 바꾸면** `bash scripts/gen-admin-api.sh`로 재생성하고 `admin/openapi.json`·`admin/src/generated` 변경분을 **함께 커밋**하세요(전부 docker로 실행).
- 드리프트 방지: `git config core.hooksPath scripts/hooks`로 pre-commit 훅을 켜면, 백엔드 API 변경(api.py·스키마 모듈, ninja/pydantic을 import하는 비테스트 `.py`)을 재생성 없이 커밋하려 할 때 차단됩니다. 그 밖의 `.py`만 바뀌면 docker 없이 통과합니다.
- 인증·refresh·SSE는 생성 코드가 아니라 `admin/src/mutator.ts`(custom instance)와 손작성 `auth.ts`에 있습니다 — 이쪽은 직접 관리합니다.

## Agent skills

### Issue tracker

이슈는 GitHub `sandcorporation/sandcorp-flow` 이슈로 관리합니다. `docs/agents/issue-tracker.md` 참조.

### Triage labels

표준 레이블 어휘 사용: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. `docs/agents/triage-labels.md` 참조.

### Domain docs

단일 컨텍스트 구조 — 루트의 `CONTEXT.md` 하나 + `docs/adr/`. `docs/agents/domain.md` 참조.

## Git

이슈·명세·브랜치·커밋·PR 규칙은 project-bootstrap references/6-git-conventions.md 를 따른다.

예외:
- staging 병합 PR 의 Closes 는 이슈를 닫지 않으니 staging → main PR 본문에 Closes 를 모은다.
