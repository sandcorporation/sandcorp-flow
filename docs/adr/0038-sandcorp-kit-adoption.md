# ADR-0038: 키트 적용 — /mcp 는 sandcorp-kit 으로, flow 자체 엔진은 걷는다

## Status
Accepted (2026-12-02, #428 F10·#438).

## Context
`/mcp`(Streamable HTTP)의 Bearer 검증·JSON-RPC 처리는 flow 가 직접 구현했다(`apps/mcp/protocol.py` `dispatch`, `views.py`, 검증은 sandcorp-authkit).
공통 키트(sandcorp-kit)가 같은 일을 하는 MCP 엔진·토큰 검증기·감사·스코프 문지기를 갖추면서, 단계별로 갈아 끼웠다.
- 단계 A(F02–F04): Origin 허용 목록, 토큰 검증기 스위치 `FLOW_MCP_TOKEN=authkit|kit`(기본 `kit`).
- 단계 B(F05–F09): 프로토콜 엔진 스위치 `FLOW_MCP_ENGINE=legacy|kit`(기본 `kit`), 도구 43개를 다리(`kit_bridge.py`)로 키트 등록부에 올림, 쓰기 사전 감사·2단계 확인은 flow 것을 그대로 쓴다.
두 스위치는 롤백 수단이었다. 운영 두 배포 동안 kit 경로로 `/mcp` 5xx·오류 0건을 확인했다(F10 조건 「한 릴리스 이상 안정 운영」).

## Decision
- **`/mcp`는 키트 하나뿐이다.** 뷰(`apps/mcp/views.py`)는 Origin 검사 → 키트 검증기(`kit_token.authenticate_kit`, flow 계정 규칙은 키트 확장 검사로) → 키트 엔진(`sandcorp_kit.mcp.http`) 순이다.
  `FLOW_MCP_TOKEN`·`FLOW_MCP_ENGINE`·`env_choice`, authkit 기반 MCP 검증 분기, 옛 `dispatch`·`_call`·`_run`을 지웠다. 운영 `.env`에 남은 두 변수는 읽지 않는다.
- **남기는 것**: 도구 등록부(`registry.register`)와 도구 처리기 43개, 멤버십·권한 비트(`access.py`), 2단계 확인(`confirm.py`·`McpConfirmUse`·`protocol.run_two_step`),
  사전 감사(`McpAuditEvent`·`FlowCallAudit`). 이들은 flow 의 도메인 규칙이라 키트가 아니라 flow 에 둔다.
- **키트 앱 범위**: `INSTALLED_APPS` 에는 `core`·`audit`·`perm`·`auth`·`mcp` 만 올린다. flow 의 Tenant·Membership·사용자를 키트 표로 옮기지 않는다 — 키트 표는 flow 요청이 행을 만들지 않는다(예외: ADR-0039 의 사용량 버킷과 그 열쇠 키트 테넌트).
  사람 로그인·세션·refresh·쿠키는 IdP + sandcorp-authkit 그대로다.
- **버전은 커밋 SHA 로 고정**한다(`requirements.txt`, 옆 주석에 태그). 현재 `django-v0.9.0`(#714 에서 `usage` 를 더 올렸다, ADR-0039). 올릴 때는 키트 CHANGELOG 의 「올릴 때」와 새 마이그레이션(INSTALLED_APPS 에 있는 앱의 것만 돈다)을 본다.
- 테스트: `[legacy]`/`[authkit]` 매개변수·`legacy_engine` 픽스처·legacy 골든을 걷고, 옛 MCP 시험은 키트 엔진 응답 모양(§4.2 D3–D16)으로 통과시킨다.

## Consequences
- 롤백 환경변수가 없다. 문제가 생기면 이전 이미지로 되돌리거나 고친 PR 로 앞으로 간다(`docs/deployment.md`). 배포 전 `manage.py check_mcp_jwks` 로 JWKS 를 받아 본다.
- 응답 모양은 키트 엔진의 것이다 — 인자 검사 실패는 JSON-RPC `-32602`(`invalid_args`), 스코프 부족 403 은 `resource_metadata` 를 싣고, 처리기 예외는 숨겨진 `internal_error` 도구 오류, 배치는 요청별로 답한다.
  감사 `arguments` 는 키트가 검사한 사본(기본값 포함, 검사 실패 값은 `***`)이다.
- MCP 도구 설명 문구는 flow 등록부가 소유하고 키트 목록에 그대로 나간다.
