"""키트 MCP 엔진(`FLOW_MCP_ENGINE=kit`)과 flow MCP 도구를 잇는 다리(#428 F05).

키트가 맡는 것: 프로토콜(JSON-RPC·배치·판 협상)·인자 검증·스코프 문지기·2단계 확인 자리·오류 모양.
flow가 맡는 것: **인증**(뷰가 토큰을 한 번 검증해 `request.flow_mcp_token`에 둔다), 멤버십·권한 비트, 2단계 확인 토큰(`apps.mcp.confirm`),
감사 로그(`McpAuditEvent`, F07), 도구 처리기 43개(그대로).

- `resolve_principal` — 키트 `PRINCIPAL_RESOLVER`. 검증된 토큰을 키트 주체로 옮길 뿐 다시 검증하지 않는다. flow `User`를 읽거나 만들지 않는다
  (멤버십은 처리기가 호출마다 읽는다). 테넌트는 비워 둔다 — 키트가 주체·요청 테넌트를 대조하지 않고 통과시킨다(flow는 키트 TenantMiddleware를 안 쓴다).
- `bridge`/`bridge_all` — flow 도구를 키트 도구로. 처리기 `_run_bridged`가 legacy `_run`과 같은 순서(멤버십 → 권한 → 2단계/처리기)를 탄다.
- `FlowCallAudit` — 키트 `MCP["CALL_AUDIT"]` 자리. 키트의 호출 감사 행(CHANGE `mcp.tool.called`)을 대신해 flow 감사 로그를 묶는다.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from django.conf import settings
from django.http import HttpRequest
from pydantic import BaseModel

from apps.mcp import tools as _tools  # noqa: F401  도구 등록(import 부작용)
from apps.mcp.access import TenantArgs, caller_memberships, require_tool_permission, resolve_membership
from apps.mcp.models import McpAuditEvent
from apps.mcp.protocol import run_two_step
from apps.mcp.registry import JSONObject, Tool, ToolContext, ToolError, all_tools
from apps.tenants.models import Membership
from sandcorp_authkit.tokens import AccessToken
from sandcorp_kit.core.errors import KitError
from sandcorp_kit.core.principal import Principal
from sandcorp_kit.core.scopes import is_scope
from sandcorp_kit.mcp import registry as kit_registry
from sandcorp_kit.mcp.registry import ToolContext as KitToolContext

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


class WriteAuditNotBound(RuntimeError):
    """쓰기 도구의 감사 자리가 아직 묶이지 않았다 — 키트가 도구를 실행하지 않고 -32603(감사 없는 쓰기를 만들지 않는다)."""


class FlowCallAudit:
    """키트 `CALL_AUDIT` 한 쌍. 읽기 도구는 기록하지 않는다(legacy와 같다). 키트 호출 감사 행은 읽기·쓰기 모두 남지 않는다.

    쓰기 도구는 F07이 `McpAuditEvent`로 묶기 전까지 `begin`이 거부한다."""

    def begin(self, entry: kit_registry.Tool, context: KitToolContext, arguments, stage: str) -> object | None:
        if entry.read_only:
            return None
        raise WriteAuditNotBound(entry.name)

    def finish(self, handle: object | None, context: KitToolContext, outcome: str, code: str | None) -> None:
        return None
