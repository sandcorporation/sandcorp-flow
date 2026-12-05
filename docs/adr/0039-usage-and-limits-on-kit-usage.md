# ADR-0039: 사용량·단가·한도는 키트 kit_usage 로

## Status
Accepted (2026-12-05, #714). ADR-0038 의 키트 앱 범위를 넓힌다.

## Context
flow 는 일 롤업(`TokenUsage`), 단가 표 읽기, 채팅 Redis 60초 창, 체험 하루 비용 누적(`TrySpendDay`)을 직접 갖고 있었다.
키트 0.9.0 의 `kit_usage` 가 일 버킷·단가·한도 규칙을 제공한다.

## Decision
- 기록은 `kit_usage.service.record`, 한도는 `USAGE["RULES"]`(`chat.visitor`·`chat.tenant`·`chat.ip`·`try.daily_cost`), 단가는 `USAGE["PRICES"]` 다.
  단가의 원본은 `apps/usage/model_prices.toml` 그대로이고 설정이 그 파일을 읽는다. 이름 맞추기(날짜 꼬리표·접두사)는 flow 가 한 뒤 키트에 넘긴다.
- 키트 표의 열쇠인 키트 테넌트는 사용량용으로만 만든다(`apps/usage/kit.py`: `t-<flow 테넌트 uuid hex>`, 체험 공용 `flow-try`). flow 의 Tenant·Membership 은 옮기지 않는다.
- 옛 `token_usage` 행은 `usage/0004` 가 버킷으로 **복사**하고 표는 보존한다.
- 옮기지 않는 것: 체험 턴 잔량(`trial_turns_remaining`), IP당 하루 체험 세션(`TryIpDay`), 온보딩·공개 흐름 한도 — 사용량이 아니라 flow 의 잔량·가입 규칙이다.

## Consequences
- 분당 한도는 첫 요청부터 60초가 아니라 시계 분 창이다. 규칙은 키 이름 순(`chat.ip` → `chat.tenant` → `chat.visitor`)으로 보고 처음 넘는 데서 멈춘다.
- 비용 반올림은 올림(6자리)이다.
- 키트 상태 캐시 포트가 Redis 라 키트의 JWKS 캐시도 Redis 를 쓴다.
- `reprice_usage` 는 없다. `manage.py kit_usage recompute --tenant <slug>` 를 쓴다(옮겨 온 버킷 제외).
- 롤백하면 옛 코드는 `token_usage` 를 그대로 읽고 쓴다. 전환 뒤 `kit_usage` 에만 쌓인 사용량은 옛 화면에 보이지 않는다.
