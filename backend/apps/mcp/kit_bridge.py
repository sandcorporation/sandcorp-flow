"""키트 MCP 엔진(`FLOW_MCP_ENGINE=kit`)과 flow MCP 도구를 잇는 다리(#428 F05).

키트가 맡는 것: 프로토콜(JSON-RPC·배치·판 협상)·인자 검증·스코프 문지기·2단계 확인 자리·오류 모양.
flow가 맡는 것: **인증**(뷰가 토큰을 한 번 검증해 `request.flow_mcp_token`에 둔다), 멤버십·권한 비트, 2단계 확인 토큰(`apps.mcp.confirm`),
사전 감사 로그(`McpAuditEvent`, F07), 도구 처리기 43개(그대로).

- `resolve_principal` — 키트 `PRINCIPAL_RESOLVER`. 검증된 토큰을 키트 주체로 옮길 뿐 다시 검증하지 않는다. flow `User`를 읽거나 만들지 않는다
  (멤버십은 처리기가 호출마다 읽는다). 테넌트는 비워 둔다 — 키트가 주체·요청 테넌트를 대조하지 않고 통과시킨다(flow는 키트 TenantMiddleware를 안 쓴다).
- `bridge`/`bridge_all` — flow 도구를 키트 도구로. 처리기 `_run_bridged`가 legacy `_run`과 같은 순서(멤버십 → 권한 → 2단계/처리기)를 탄다.
- `FlowCallAudit` — 키트 `MCP["CALL_AUDIT"]` 자리. 키트의 호출 감사 행(CHANGE `mcp.tool.called`)을 대신해 쓰기 도구 호출을 `McpAuditEvent`로 기록한다(F07).
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field

from django.conf import settings
from django.http import HttpRequest
from pydantic import BaseModel

from apps.mcp import audit
from apps.mcp import tools as _tools  # noqa: F401  도구 등록(import 부작용)
from apps.mcp.access import TenantArgs, caller_memberships, membership_or_none_sync, require_tool_permission, resolve_membership
from apps.mcp.confirm import CONFIRM_FIELD
from apps.mcp.models import McpAuditEvent
from apps.mcp.protocol import run_two_step
from apps.mcp.registry import JSONObject, Tool, ToolContext, ToolError, all_tools
from apps.tenants.models import Membership
from sandcorp_authkit.tokens import AccessToken
from sandcorp_kit.core.errors import KitError
from sandcorp_kit.core.logs import redact
from sandcorp_kit.core.principal import Principal
from sandcorp_kit.core.scopes import is_scope
from sandcorp_kit.mcp import registry as kit_registry
from sandcorp_kit.mcp.registry import ToolContext as KitToolContext

logger = logging.getLogger(__name__)

OUTCOME_KEY = "flow_outcome"
_CONFIRM_DESCRIPTION = "미리보기 응답의 confirm_token. 없으면 실행하지 않고 미리보기를 돌려준다."


def _token_of(request: HttpRequest | None) -> AccessToken:
    token = getattr(request, "flow_mcp_token", None)
    if not isinstance(token, AccessToken):  # 뷰가 검증 없이 키트로 넘긴 버그 — 키트가 internal_error 로 닫는다
        raise RuntimeError("MCP request reached the kit engine without a validated flow_mcp_token")
    return token


def resolve_principal(request: HttpRequest) -> Principal:
    """키트 `PRINCIPAL_RESOLVER` — 뷰가 검증한 토큰이 곧 주체다. 스코프는 구체 스코프만 싣는다(flow는 정확히 맞춰 본다 —
    토큰의 `flow.*` 같은 값을 키트가 와일드카드로 읽지 않게)."""
    token = _token_of(request)
    return Principal(
        iss=settings.AUTH_ISSUER,
        sub=token.sub,
        kind="user",
        via="mcp",
        client_id=token.client_id,
        scopes=frozenset(scope for scope in token.scopes if is_scope(scope)),
    )


# ── 호출 결과(감사가 읽는다) ──────────────────────────────────────────────────────


@dataclass
class CallOutcome:
    """호출별 결과 — 처리기가 채우고 감사 자리(`FlowCallAudit.finish`, F07)가 읽는다. 기본은 internal(예상 못 한 길이 「성공」으로 남지 않게)."""

    code: str = McpAuditEvent.INTERNAL
    membership: Membership | None = None
    stage: str | None = None
    extras: dict[str, object] = field(default_factory=dict)


def outcome_of(context: KitToolContext) -> CallOutcome:
    found = context.state.get(OUTCOME_KEY)
    if isinstance(found, CallOutcome):
        return found
    created = CallOutcome()
    context.state[OUTCOME_KEY] = created
    return created


# ── 도구 다리 ─────────────────────────────────────────────────────────────────────


def _run_bridged(tool: Tool):
    async def run(context: KitToolContext, args: BaseModel) -> JSONObject:
        token = _token_of(context.request)
        issuer = settings.AUTH_ISSUER
        outcome = outcome_of(context)
        try:
            flow_ctx = ToolContext(token=token, issuer=issuer)
            if isinstance(args, TenantArgs):
                memberships = await caller_memberships(token, issuer)
                membership = resolve_membership(memberships, args.tenant)
                outcome.membership = membership
                require_tool_permission(membership, tool.permission)  # 판정은 has_permission 한 곳(#208)
                flow_ctx = ToolContext(token=token, issuer=issuer, memberships=memberships, membership=membership)
            elif tool.writes or tool.permission is not None:  # 쓰기·권한 도구는 언제나 테넌트 도구다(등록 실수)
                raise RuntimeError(f"tool {tool.name} must take TenantArgs")
            output = await (run_two_step(tool, flow_ctx, args, context.confirm_token) if tool.confirm else tool.handler(flow_ctx, args))
        except ToolError as exc:
            outcome.code = exc.code
            raise KitError(f"{exc.code}: {exc.message}", code=exc.code) from exc
        except Exception:
            outcome.code = McpAuditEvent.INTERNAL  # 키트가 로그를 남기고 internal_error 로 답한다(D15)
            raise
        outcome.code = McpAuditEvent.OK
        return output

    return run


def bridge(tool: Tool) -> kit_registry.Tool:
    """flow 도구 하나 → 키트 도구. 이름·설명·스코프·힌트는 그대로, 2단계 도구는 `confirm="app"`(토큰은 flow가 발급·소비한다)."""
    return kit_registry.Tool(
        name=tool.name,
        description=tool.description,
        scope=tool.scope,
        args=tool.base_args_model or tool.args_model,
        handler=_run_bridged(tool),
        read_only=not tool.writes,
        destructive=tool.destructive,
        idempotent=tool.idempotent,
        confirm="app" if tool.confirm else False,
        confirm_description=_CONFIRM_DESCRIPTION if tool.confirm else "",
    )


def bridge_all() -> None:
    """등록된 flow 도구 전부를 키트 등록부에(앱 적재 때, 키트 `mcp_tools` 탐색이 부른다)."""
    for tool in all_tools():
        kit_registry.register(bridge(tool))


# ── 호출 감사 자리(MCP["CALL_AUDIT"]) ──────────────────────────────────────────────

_CALLS_KEY = "_flow_mcp_calls"
_USED_KEY = "_flow_mcp_calls_used"


def _raw_arguments(request: HttpRequest | None, tool_name: str) -> dict[str, object] | None:
    """이 호출이 **보낸 그대로의** 인자 — 키트가 `begin`에 주는 것은 검사를 거친 사본(기본값이 채워지고, 검사에 떨어지면 값이 전부 가려진다)이라
    legacy 감사 행과 같은 `arguments`를 남기려면 요청 본문에서 다시 읽는다. 배치면 같은 이름의 아직 안 쓴 호출을 차례로 쓴다.
    못 찾으면 None(그때는 키트가 준 사본을 쓴다)."""
    if request is None:
        return None
    calls = request.__dict__.get(_CALLS_KEY)
    if calls is None:
        try:
            payload = json.loads(request.body)
        except ValueError:
            payload = None
        messages = payload if isinstance(payload, list) else [payload]
        calls = []
        for message in messages:
            params = message.get("params") if isinstance(message, dict) and message.get("method") == "tools/call" else None
            name = params.get("name") if isinstance(params, dict) else None
            arguments = params.get("arguments", {}) if isinstance(params, dict) else None
            calls.append((name, arguments) if isinstance(arguments, dict) else (None, None))
        request.__dict__[_CALLS_KEY] = calls
        request.__dict__[_USED_KEY] = set()
    used: set[int] = request.__dict__[_USED_KEY]
    for index, (name, arguments) in enumerate(calls):
        if index not in used and name == tool_name:
            used.add(index)
            return arguments
    return None


@dataclass(frozen=True)
class _AuditHandle:
    event_id: int
    tenant: object  # 호출이 보낸 `tenant` 인자(스코프 거부 때 멤버십을 푸는 데 쓴다)
    stage: str | None  # 2단계 도구의 단계(preview/confirm)


def _stage_of(entry: kit_registry.Tool, context: KitToolContext) -> str | None:
    """2단계 도구의 단계 — 확인 토큰을 실었는지로 정한다(검사에서 막혀도). legacy와 같다."""
    if entry.confirm != "app":
        return None
    return McpAuditEvent.CONFIRM if context.confirm_token is not None else McpAuditEvent.PREVIEW


class FlowCallAudit:
    """키트 `CALL_AUDIT` 한 쌍 — 쓰기 도구의 호출을 flow `McpAuditEvent`로 기록한다(#208·G4). 읽기 도구는 기록하지 않는다(legacy와 같다).
    키트의 호출 감사 행(CHANGE `mcp.tool.called`)은 읽기·쓰기 모두 남지 않는다. 스코프 거부의 키트 보안 기록(SECURITY)은 이것과 별개로 남는다(D10).

    - `begin`: 도구를 부르기 **전에** `started` 한 줄. 예외면 키트가 도구를 실행하지 않고 -32603(기록 없는 쓰기를 만들지 않는다).
    - `finish`: 결과 코드·멤버십·단계를 채운다. 실패해도 응답은 그대로, 행은 `started`로 남는다(로그만)."""

    def begin(self, entry: kit_registry.Tool, context: KitToolContext, arguments, stage: str) -> object | None:
        if entry.read_only:
            return None
        token = _token_of(context.request)
        raw = _raw_arguments(context.request, entry.name)
        recorded: dict[str, object] = dict(raw if raw is not None else arguments)
        if entry.confirm == "app" and context.confirm_token is not None:  # 토큰 값은 기록하지 않는다
            recorded[CONFIRM_FIELD] = "[redacted]"
        recorded = redact(recorded)  # type: ignore[assignment]  # 키트의 비밀 필드 가림(flow 쓰기 인자에는 해당 이름이 없다)
        tenant = (raw if raw is not None else arguments).get("tenant")
        event_id = audit.write_begin(entry.name, token, settings.AUTH_ISSUER, recorded)  # type: ignore[arg-type]
        return _AuditHandle(event_id, tenant, _stage_of(entry, context))

    def finish(self, handle: object | None, context: KitToolContext, outcome: str, code: str | None) -> None:
        if not isinstance(handle, _AuditHandle):
            return
        try:
            result, membership = self._result(context, outcome, handle)
            tenant_id = membership.tenant_id if membership else None
            audit.write_finish(handle.event_id, result, tenant_id, handle.stage)
        except Exception:  # 결과는 이미 정해졌다 — 행은 started로 남는다
            logger.exception("MCP audit result write failed (event %s)", handle.event_id)

    @staticmethod
    def _result(context: KitToolContext, outcome: str, handle: _AuditHandle) -> tuple[str, Membership | None]:
        found = context.state.get(OUTCOME_KEY)
        if isinstance(found, CallOutcome):  # 처리기가 돌았다
            return found.code, found.membership
        if outcome == "denied":  # 스코프 거부 — 처리기가 안 불렸다. 어느 테넌트였는지는 남긴다(S7b)
            token = _token_of(context.request)
            return "insufficient_scope", membership_or_none_sync(token, settings.AUTH_ISSUER, handle.tenant)
        if outcome == "invalid_args":
            return "invalid_arguments", None
        return McpAuditEvent.INTERNAL, None
