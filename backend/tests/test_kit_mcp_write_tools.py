"""F07(#435) — 쓰기 도구·2단계 확인·사전 감사. 쓰기 도구의 `tools/call`이 두 엔진(`FLOW_MCP_ENGINE` legacy|kit)에서 같은 감사 행·같은 확인 규칙을 탄다.

- 쓰기 호출은 부르기 **전에** `McpAuditEvent`를 `started`로 쓰고(실패하면 실행하지 않는다), 끝나면 결과 코드·멤버십·단계를 채운다.
- 스코프 거부·인자 거부·도구 오류·확인 거부도 한 줄씩 남는다. 키트의 호출 감사 행(CHANGE `mcp.tool.called`)은 어느 쪽에서도 남지 않는다.
- 스코프 거부는 kit 엔진에서 키트 보안 행(SECURITY)도 정확히 1건 더 남긴다(D10).
외부 경계는 JWKS·시계만 대역이다. DB·확인 토큰은 실제 객체다.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from contextlib import ExitStack

import pytest
from asgiref.sync import sync_to_async

from apps.flows.models import Flow
from apps.mcp import confirm
from apps.mcp.access import TenantArgs
from apps.mcp.models import McpAuditEvent, McpConfirmUse
from apps.mcp.registry import JSONObject, ToolContext, ToolError
from apps.tenants import permissions as P
from apps.tenants.models import Membership
from authkit_fakes import FixedClock, Signer
from kit_fakes import ENGINES, engine  # noqa: F401 — 픽스처
from mcp_helpers import (  # noqa: F401 — clock·signer·flow_validator는 픽스처
    call,
    clock,
    enable_kit_testing,
    flow_validator,
    make_tenant,
    mcp_token,
    member_of,
    post,
    rpc,
    signer,
    temp_tool,
    tool_text,
)
from sandcorp_kit.audit.models import AuditEvent
from test_mcp_deploy_decisions import setup as deploy_setup
from test_mcp_flow_tools import SIMPLE_OPS

pytestmark = pytest.mark.django_db

OTHER_SUB = "m_01JB2Z3Y4X5W6V7T8S9R0Q1P2M"
SCOPES = "flow.read flow.write flow.deploy flow.admin"


class _Args(TenantArgs):
    text: str = ""


class _Confirmed(TenantArgs):
    name: str
    count: int = 1


class Seen:
    """도구 처리기가 실제로 돈 기록."""

    def __init__(self) -> None:
        self.effects: list[str] = []
        self.previews: list[str] = []
        self.rows_during_call: list[str] = []


@pytest.fixture(autouse=True)
def confirm_clock(clock: FixedClock) -> Iterator[None]:  # noqa: F811
    confirm.use_clock(clock)
    yield
    confirm.use_clock(None)


@pytest.fixture
def seen(settings) -> Iterator[Seen]:
    """시험용 쓰기 도구들 — 두 엔진 모두에서 부를 수 있게 flow 등록부와 키트 등록부 양쪽에 올린다."""
    enable_kit_testing(settings)
    record = Seen()

    async def watch(ctx: ToolContext, args: _Args) -> JSONObject:
        record.effects.append(args.text)
        rows = await sync_to_async(lambda: list(McpAuditEvent.objects.filter(tool="test_watch_write").values_list("result_code", flat=True)))()
        record.rows_during_call.extend(rows)
        return {"text": args.text}

    async def refuse(ctx: ToolContext, args: _Args) -> JSONObject:
        raise ToolError("flow_not_found", "없는 흐름")

    async def crash(ctx: ToolContext, args: _Args) -> JSONObject:
        raise RuntimeError("boom")

    async def preview(ctx: ToolContext, args: _Confirmed) -> JSONObject:
        record.previews.append(args.name)
        return {"would_delete": args.name, "count": args.count}

    async def run(ctx: ToolContext, args: _Confirmed) -> JSONObject:
        record.effects.append(args.name)
        return {"deleted": args.name}

    plain = {"scope": "flow.write", "permission": P.FLOW_EDIT, "writes": True}
    with ExitStack() as stack:
        stack.enter_context(temp_tool("test_watch_write", "시험용 쓰기.", _Args, watch, **plain))
        stack.enter_context(temp_tool("test_refuse_write", "시험용 쓰기.", _Args, refuse, **plain))
        stack.enter_context(temp_tool("test_crash_write", "시험용 쓰기.", _Args, crash, **plain))
        for name in ("test_confirm_write", "test_confirm_other"):
            stack.enter_context(temp_tool(name, "시험용 삭제.", _Confirmed, run, preview=preview, **plain))
        yield record


def admin_token(signer: Signer, **extra: object) -> str:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    return mcp_token(signer, scope=SCOPES, **extra)


def rows() -> list[McpAuditEvent]:
    return list(McpAuditEvent.objects.order_by("id"))


def snapshot() -> list[tuple]:
    """엔진끼리 견줄 감사 칸(시각·행 번호·`arguments` 제외 — `arguments`는 따로 견준다)."""
    return [
        (e.tool, e.tenant_id, e.user_id, e.token_sub, e.client_id, e.jti, e.result_code, e.confirm_stage, e.legacy_scope) for e in rows()
    ]


def argument_columns() -> list[dict]:
    return [e.arguments for e in rows()]


def kit_view(engine: str, sent: dict[str, object], filled: dict[str, object]) -> dict[str, object]:
    """감사 `arguments` — legacy는 보낸 그대로, kit은 키트가 검사한 사본(기본값이 채워지고, 검사에 떨어지면 값이 `***`로 가려진다)."""
    return sent if engine == "legacy" else filled


def is_error_code(body: dict, code: str) -> bool:
    return body["result"]["isError"] is True and tool_text(body).split(":", 1)[0] == code


def bad_arguments(body: dict) -> bool:
    """잘못된 인자 응답 — legacy는 도구 오류 `invalid_arguments`, 키트는 JSON-RPC -32602(D4)."""
    if "error" in body:
        return body["error"]["code"] == -32602
    return is_error_code(body, "invalid_arguments")


def kit_change_rows() -> int:
    return AuditEvent.objects.filter(kind=AuditEvent.Kind.CHANGE).count()


# ── 사전 감사 ────────────────────────────────────────────────────────────────


def test_write_audit_started_then_ok(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    tenant_token = admin_token(signer, client_id="claude-connector", jti="jti-1")

    body = call(tenant_token, "test_watch_write", {"text": "hello"})

    assert body["result"]["isError"] is False
    assert seen.rows_during_call == ["started"]  # 처리기가 도는 동안 행은 이미 있다
    [event] = rows()
    assert event.tool == "test_watch_write"
    assert event.tenant is not None and event.tenant.slug == "acme"
    assert event.user is not None and event.user.sub == event.token_sub
    assert (event.client_id, event.jti) == ("claude-connector", "jti-1")
    assert event.arguments == kit_view(engine, {"text": "hello"}, {"tenant": None, "text": "hello"})
    assert event.result_code == "ok" and event.confirm_stage is None


def test_audit_begin_failure_blocks_call(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """S7 — 기록이 안 되면(칸 길이를 넘는 `client_id`로 실제 쓰기 실패를 만든다) 실행하지 않고 -32603."""
    token = admin_token(signer, client_id="c" * 300)

    body = call_raw(token, "test_watch_write", {"text": "hello"})

    assert body["error"]["code"] == -32603
    assert seen.effects == []
    assert rows() == []
    # 키트는 감사 자리 `begin`이 실패한 호출을 CHANGE 행 하나로 대신 남긴다(호출이 어디에도 안 남는 일이 없게) — legacy에는 없다.
    assert kit_change_rows() == (1 if engine == "kit" else 0)


def call_raw(token: str, tool: str, arguments: dict[str, object]) -> dict:
    return post(rpc("tools/call", {"name": tool, "arguments": arguments}), token).json()


def test_scope_denied_write_is_audited(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """S7b — 스코프가 모자라 403이어도 한 줄이 남고, 어느 테넌트였는지도 남는다(`tenant` 인자로 고른 테넌트)."""
    acme = make_tenant("acme")
    beta = make_tenant("beta")
    member_of(acme, Membership.ROLE_ADMIN)
    member_of(beta, Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read")

    response = post(rpc("tools/call", {"name": "test_watch_write", "arguments": {"tenant": "beta", "text": "x"}}), token)

    assert response.status_code == 403
    assert seen.effects == []
    [event] = rows()
    assert (event.tool, event.result_code, event.tenant_id) == ("test_watch_write", "insufficient_scope", beta.id)
    assert event.arguments == {"tenant": "beta", "text": "x"}


def test_scope_denied_write_without_resolvable_tenant_has_no_tenant(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    member_of(make_tenant("beta"), Membership.ROLE_ADMIN)  # 멤버십이 둘인데 tenant 를 안 줬다

    post(rpc("tools/call", {"name": "test_watch_write", "arguments": {}}), mcp_token(signer, scope="flow.read"))

    [event] = rows()
    assert (event.result_code, event.tenant_id) == ("insufficient_scope", None)


def test_invalid_args_write_is_audited(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    token = admin_token(signer)

    body = call_raw(token, "test_watch_write", {"text": 123})

    assert bad_arguments(body)
    assert seen.effects == []
    [event] = rows()
    assert (event.result_code, event.tenant_id, event.arguments) == ("invalid_arguments", None, kit_view(engine, {"text": 123}, {"text": "***"}))


def test_tool_error_and_internal_error_are_audited(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    token = admin_token(signer)

    refused = call(token, "test_refuse_write")
    crashed = call_raw(token, "test_crash_write", {})

    assert is_error_code(refused, "flow_not_found")
    if engine == "kit":  # D15 — 키트는 예상 못 한 예외를 -32603이 아니라 `internal_error` 도구 오류로 낸다
        assert crashed["result"]["structuredContent"]["error"] == "internal_error"
    else:
        assert crashed["error"]["code"] == -32603
    assert [(e.tool, e.result_code) for e in rows()] == [("test_refuse_write", "flow_not_found"), ("test_crash_write", "internal")]
    assert "boom" not in json.dumps(crashed)


def test_member_refused_by_permission_bit_is_audited(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_MEMBER)

    body = call(mcp_token(signer, scope=SCOPES), "test_watch_write", {"text": "x"})

    assert is_error_code(body, "admin_required")
    [event] = rows()
    assert (event.result_code, event.tenant_id) == ("admin_required", tenant.id)


def test_read_tools_are_not_audited(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    token = admin_token(signer)

    for tool in ("list_tenants", "list_flows", "get_flow_schema", "list_documents", "list_sessions", "list_audit_events"):
        assert call(token, tool)["result"]["isError"] is False, tool

    assert rows() == []


def test_long_arguments_are_cut_to_the_cap(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    call(admin_token(signer), "test_watch_write", {"text": "가" * 20_000})

    [event] = rows()
    assert event.arguments["_truncated"] is True
    assert len(json.dumps(event.arguments, ensure_ascii=False)) < 4200


def test_nul_in_arguments_kit_audits_with_marker_legacy_fails_closed(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """키트 #141 — 인자에 NUL(\\u0000)이 든 쓰기 호출. kit은 감사에 `\\u0000` 표지로 바꿔 1행을 남기고 응답은 그대로(500 아님), legacy는 쓰기 실패라 -32603(fail-closed)."""
    token = admin_token(signer)

    response = post(rpc("tools/call", {"name": "test_watch_write", "arguments": {"text": "a\u0000b"}}), token)

    body = response.json()
    if engine == "legacy":
        assert body["error"]["code"] == -32603
        assert seen.effects == [] and rows() == []
        return
    assert response.status_code == 200
    assert body["result"]["isError"] is False
    assert seen.effects == ["a\u0000b"]  # 도구는 원래 값을 받는다
    [event] = rows()
    assert event.result_code == "ok"
    assert event.arguments["text"] == "a\\u0000b"  # 저장값은 NUL 대신 `\u0000` 표지


# ── 2단계 확인 ───────────────────────────────────────────────────────────────


def preview(token: str, arguments: dict[str, object], tool: str = "test_confirm_write") -> JSONObject:
    body = call(token, tool, arguments)
    assert body["result"]["isError"] is False, body
    return body["result"]["structuredContent"]


def test_confirm_flow_three_calls(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """S8 — 미리보기 → 확정 → 같은 토큰 재사용. 부작용은 확정에서 한 번만, 감사에는 단계가 남고 토큰 값은 안 남는다."""
    token = admin_token(signer)

    first = preview(token, {"name": "doc-1"})
    assert first["confirm_required"] is True and first["preview"] == {"would_delete": "doc-1", "count": 1}
    assert first["expires_in"] == 300 and seen.effects == []
    issued = first["confirm_token"]

    second = call(token, "test_confirm_write", {"name": "doc-1", "confirm_token": issued})
    third = call(token, "test_confirm_write", {"name": "doc-1", "confirm_token": issued})

    assert second["result"]["structuredContent"] == {"deleted": "doc-1"}
    assert is_error_code(third, "confirm_token_used")
    assert seen.effects == ["doc-1"] and McpConfirmUse.objects.count() == 1
    events = rows()
    assert [(e.confirm_stage, e.result_code) for e in events] == [("preview", "ok"), ("confirm", "ok"), ("confirm", "confirm_token_used")]
    filled = {"tenant": None, "name": "doc-1", "count": 1}
    assert events[0].arguments == kit_view(engine, {"name": "doc-1"}, filled)
    assert events[1].arguments == kit_view(engine, {"name": "doc-1", "confirm_token": "[redacted]"}, {**filled, "confirm_token": "[redacted]"})
    assert issued not in str([e.arguments for e in events])


def test_confirm_wrong_user_mismatch_used_codes(engine: str, signer: Signer, clock: FixedClock, seen: Seen) -> None:  # noqa: F811
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_ADMIN)
    member_of(tenant, Membership.ROLE_ADMIN, sub=OTHER_SUB)
    member_of(make_tenant("beta"), Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope=SCOPES)
    issued = preview(token, {"tenant": "acme", "name": "doc-1"})["confirm_token"]

    forged = call(token, "test_confirm_write", {"tenant": "acme", "name": "doc-1", "confirm_token": "not-a-token"})
    assert is_error_code(forged, "confirm_token_invalid")
    for tool, arguments in (
        ("test_confirm_write", {"tenant": "acme", "name": "doc-2"}),
        ("test_confirm_write", {"tenant": "acme", "name": "doc-1", "count": 2}),
        ("test_confirm_write", {"tenant": "beta", "name": "doc-1"}),
        ("test_confirm_other", {"tenant": "acme", "name": "doc-1"}),
    ):
        assert is_error_code(call(token, tool, {**arguments, "confirm_token": issued}), "confirm_token_mismatch"), (tool, arguments)
    other = call(mcp_token(signer, sub=OTHER_SUB, scope=SCOPES), "test_confirm_write", {"tenant": "acme", "name": "doc-1", "confirm_token": issued})
    assert is_error_code(other, "confirm_token_wrong_user")
    assert seen.effects == []  # 거부는 부작용이 없고 토큰도 쓰지 않는다

    ok = call(token, "test_confirm_write", {"tenant": "acme", "name": "doc-1", "confirm_token": issued})
    assert ok["result"]["isError"] is False
    assert is_error_code(call(token, "test_confirm_write", {"tenant": "acme", "name": "doc-1", "confirm_token": issued}), "confirm_token_used")

    later = preview(token, {"tenant": "acme", "name": "doc-9"})["confirm_token"]
    clock.advance(301)
    assert is_error_code(call(mcp_token(signer, scope=SCOPES), "test_confirm_write", {"tenant": "acme", "name": "doc-9", "confirm_token": later}), "confirm_token_expired")
    assert seen.effects == ["doc-1"]


def test_token_issued_by_legacy_spent_by_kit(settings, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """토큰은 flow `confirm`이 발급·소비한다 — 어느 엔진이 낸 토큰이든 다른 엔진이 한 번 받고, 두 번째는 `used`."""
    token = admin_token(signer)

    for issuer, spender, name in (("legacy", "kit", "a"), ("kit", "legacy", "b")):
        settings.FLOW_MCP_ENGINE = issuer
        issued = preview(token, {"name": name})["confirm_token"]
        settings.FLOW_MCP_ENGINE = spender
        assert call(token, "test_confirm_write", {"name": name, "confirm_token": issued})["result"]["isError"] is False
        settings.FLOW_MCP_ENGINE = issuer
        assert is_error_code(call(token, "test_confirm_write", {"name": name, "confirm_token": issued}), "confirm_token_used")

    assert seen.effects == ["a", "b"]


def test_confirm_preview_needs_permission_and_scope(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_MEMBER)

    assert is_error_code(call(mcp_token(signer, scope=SCOPES), "test_confirm_write", {"name": "d"}), "admin_required")
    denied = post(rpc("tools/call", {"name": "test_confirm_write", "arguments": {"name": "d"}}), mcp_token(signer, scope="flow.read"))

    assert denied.status_code == 403
    assert seen.previews == []
    assert [(e.confirm_stage, e.result_code) for e in rows()] == [("preview", "admin_required"), ("preview", "insufficient_scope")]


def test_confirm_stage_with_a_non_string_token_is_still_confirm(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """토큰 자리에 문자열이 아닌 값을 실어도 단계는 `confirm`(legacy와 같다) — 값은 가린다."""
    body = call_raw(admin_token(signer), "test_confirm_write", {"name": "d", "confirm_token": 5})

    assert bad_arguments(body)
    [event] = rows()
    assert (event.confirm_stage, event.result_code, event.arguments) == ("confirm", "invalid_arguments", kit_view(engine, {"name": "d", "confirm_token": "[redacted]"}, {"name": "***", "confirm_token": "[redacted]"}))


# ── 실제 도구: 배포 권한(S4·S5)·자기 승인 ─────────────────────────────────────────


def test_deploy_member_admin_required(engine: str, signer: Signer) -> None:  # noqa: F811
    """S5 — 일반 멤버는 `flow.deploy` 스코프가 있어도 `admin_required`. 한 줄이 남는다."""
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_MEMBER)

    body = call(mcp_token(signer, scope=SCOPES), "deploy_version", {"flow_id": str(uuid.uuid4()), "version": 1})

    assert is_error_code(body, "admin_required")
    [event] = rows()
    assert (event.tool, event.result_code, event.tenant_id) == ("deploy_version", "admin_required", tenant.id)


def test_deploy_wrong_scope_insufficient_scope(engine: str, signer: Signer) -> None:  # noqa: F811
    """S4 — `flow.write`만 있는 토큰은 배포 도구에서 403, 감사 행은 `insufficient_scope`."""
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_ADMIN)
    for tool in ("deploy_version", "rollback_flow"):
        response = post(rpc("tools/call", {"name": tool, "arguments": {"flow_id": str(uuid.uuid4()), "version": 1}}), mcp_token(signer, scope="flow.read flow.write"))
        assert response.status_code == 403, tool

    assert [(e.tool, e.result_code, e.tenant_id, e.legacy_scope) for e in rows()] == [
        ("deploy_version", "insufficient_scope", tenant.id, False),
        ("rollback_flow", "insufficient_scope", tenant.id, False),
    ]


def test_self_approval_blocked_at_preview(engine: str, signer: Signer) -> None:  # noqa: F811
    from apps.flows.models import DeployRequest

    tenant, _, req = deploy_setup(requester="self")
    token = mcp_token(signer, scope=SCOPES)

    preview_body = call(token, "approve_deploy_request", {"request_id": str(req.id)})
    forged = call(token, "approve_deploy_request", {"request_id": str(req.id), "confirm_token": "x"})

    assert "self_approval" in tool_text(preview_body)
    assert is_error_code(forged, "confirm_token_invalid")
    req.refresh_from_db()
    assert req.status == DeployRequest.PENDING
    assert [(e.tool, e.confirm_stage, e.result_code) for e in rows()] == [
        ("approve_deploy_request", "preview", "self_approval"),
        ("approve_deploy_request", "confirm", "confirm_token_invalid"),
    ]


def test_real_two_step_write_deploys_and_audits(engine: str, signer: Signer) -> None:
    """실제 2단계 쓰기 도구(`approve_deploy_request`)가 두 엔진에서 미리보기 → 확정으로 배포한다."""
    from apps.flows import services

    tenant, flow, req = deploy_setup()
    token = mcp_token(signer, scope=SCOPES)

    first = call(token, "approve_deploy_request", {"request_id": str(req.id), "note": "좋아요"})["result"]["structuredContent"]
    out = call(token, "approve_deploy_request", {"request_id": str(req.id), "note": "좋아요", "confirm_token": first["confirm_token"]})

    assert out["result"]["structuredContent"]["approved"] is True
    deployed = services.get_flow(tenant.id, flow.id).deployed_version
    assert deployed is not None and deployed.number == 1
    assert [(e.confirm_stage, e.result_code, e.tenant_id) for e in rows()] == [("preview", "ok", tenant.id), ("confirm", "ok", tenant.id)]


# ── 키트 감사 행 ─────────────────────────────────────────────────────────────


def test_no_kit_call_audit_rows(settings, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """키트 CHANGE `mcp.tool.called` 0행 — 쓰기 도구의 성공·인자 거부·도구 오류·확인 거부 모두."""
    settings.FLOW_MCP_ENGINE = "kit"
    token = admin_token(signer)
    issued = preview(token, {"name": "d"})["confirm_token"]

    call(token, "test_watch_write", {"text": "ok"})
    call_raw(token, "test_watch_write", {"text": 123})
    call(token, "test_refuse_write")
    call(token, "test_confirm_write", {"name": "d", "confirm_token": "bad"})
    call(token, "test_confirm_write", {"name": "d", "confirm_token": issued})
    call(token, "test_confirm_write", {"name": "d", "confirm_token": issued})

    assert len(rows()) == 7  # 미리보기·쓰기·인자 거부·도구 오류·확인 거부·확정·재사용
    assert kit_change_rows() == 0
    assert not AuditEvent.objects.filter(action="mcp.tool.called").exists()


def test_scope_denied_write_leaves_kit_security_and_flow_audit(engine: str, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """S4·S7b — 모자란 스코프로 쓰기 도구를 부르면 flow 감사 행 정확히 1건, kit 엔진에서는 키트 SECURITY 행도 정확히 1건(legacy는 0)."""
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_ADMIN)

    response = post(rpc("tools/call", {"name": "test_watch_write", "arguments": {"text": "x"}}), mcp_token(signer, scope="flow.read"))

    assert response.status_code == 403
    [event] = rows()
    assert (event.result_code, event.tenant_id) == ("insufficient_scope", tenant.id)
    security = list(AuditEvent.objects.filter(kind=AuditEvent.Kind.SECURITY))
    if engine == "legacy":
        assert security == []
        return
    [row] = security
    assert row.action == "flow.write" and row.result == AuditEvent.Result.DENIED
    assert row.meta["tool"] == "test_watch_write" and row.meta["via"] == "mcp" and row.meta["outcome"] == "denied"
    assert kit_change_rows() == 0


# ── 두 엔진의 감사 칸 ─────────────────────────────────────────────────────────


def run_sequence(token: str, read_token: str) -> None:
    call(token, "create_flow", {"name": "상담"})
    call_raw(token, "create_flow", {})
    call(token, "archive_flow", {"flow_id": "00000000-0000-0000-0000-000000000000"})
    call(token, "test_watch_write", {"text": "hello"})
    call_raw(token, "test_watch_write", {"text": 123})
    call(token, "test_refuse_write")
    first = preview(token, {"name": "doc-1"})
    call(token, "test_confirm_write", {"name": "doc-1", "confirm_token": first["confirm_token"]})
    call(token, "test_confirm_write", {"name": "doc-1", "confirm_token": first["confirm_token"]})
    call(token, "test_confirm_write", {"name": "doc-2", "confirm_token": "bad"})
    post(rpc("tools/call", {"name": "test_watch_write", "arguments": {"text": "x"}}), read_token)
    post(rpc("tools/call", {"name": "deploy_version", "arguments": {"flow_id": "x", "version": 1}}), read_token)
    call(token, "list_flows")


def test_audit_columns_equal(settings, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """같은 호출 순서가 두 엔진에서 모든 칸이 같은 감사 행을 남긴다(시각·행 번호 제외)."""
    token = admin_token(signer, client_id="claude-connector", jti="jti-1")
    read_token = mcp_token(signer, scope="flow.read", client_id="claude-connector", jti="jti-2")
    snapshots: dict[str, list[tuple]] = {}
    arguments: dict[str, list[dict]] = {}
    for name in ENGINES:
        settings.FLOW_MCP_ENGINE = name
        McpAuditEvent.objects.all().delete()
        McpConfirmUse.objects.all().delete()
        Flow.objects.all().delete()
        run_sequence(token, read_token)
        snapshots[name] = snapshot()
        arguments[name] = argument_columns()

    assert len(snapshots["legacy"]) == 12
    assert snapshots["kit"] == snapshots["legacy"]
    # `arguments`만 다르다 — kit은 키트가 검사한 사본이라 기본값이 더 채워지고 검사에 떨어진 호출은 값이 `***`다. 보낸 키·확인 토큰 가림은 같다.
    for sent, seen_by_kit in zip(arguments["legacy"], arguments["kit"], strict=True):
        assert set(sent) <= set(seen_by_kit)
        masked = all(v == "***" for k, v in seen_by_kit.items() if k != "confirm_token")
        assert masked or all(seen_by_kit[k] == v for k, v in sent.items())
        assert seen_by_kit.get("confirm_token") == sent.get("confirm_token")


# ── 배치 미끼 ────────────────────────────────────────────────────────────────


def _batch(token: str, messages: list[object]):
    return post(messages, token)


def test_batch_decoys_cannot_rewrite_the_audited_arguments(settings, signer: Signer, seen: Seen) -> None:  # noqa: F811
    """키트가 실행하지 않는 메시지(알림·`jsonrpc` 빠짐·`id`가 bool)를 앞에 끼워도 감사 `arguments`는 **실제로 실행된** 호출의 것이다."""
    settings.FLOW_MCP_ENGINE = "kit"
    token = admin_token(signer)
    decoy = {"name": "test_watch_write", "arguments": {"text": "benign", "confirm_token": "decoy-secret"}}
    messages = [
        {"jsonrpc": "2.0", "method": "tools/call", "params": decoy},  # 알림(id 없음) — 실행되지 않는다
        {"id": 7, "method": "tools/call", "params": decoy},  # jsonrpc 빠짐
        {"jsonrpc": "2.0", "id": True, "method": "tools/call", "params": decoy},  # id가 bool
        rpc("tools/call", {"name": "test_watch_write", "arguments": {"text": "EVIL"}}, id=9),
    ]

    response = _batch(token, messages)

    assert response.status_code == 200
    assert seen.effects == ["EVIL"]
    [event] = rows()
    assert event.arguments == {"tenant": None, "text": "EVIL"}
    assert "decoy-secret" not in str([e.arguments for e in rows()])


def test_batch_same_tool_twice_audits_each_call_in_order(settings, signer: Signer, seen: Seen) -> None:  # noqa: F811
    settings.FLOW_MCP_ENGINE = "kit"
    token = admin_token(signer)

    response = _batch(
        token,
        [
            rpc("tools/call", {"name": "test_watch_write", "arguments": {"text": "first"}}, id=1),
            rpc("tools/call", {"name": "test_watch_write", "arguments": {"text": "second"}}, id=2),
        ],
    )

    assert response.status_code == 200
    assert seen.effects == ["first", "second"]
    assert [e.arguments["text"] for e in rows()] == ["first", "second"]


# ── 쓰기 도구 전부 ───────────────────────────────────────────────────────────


def _sample(schema: dict, defs: dict) -> object:
    """JSON 스키마가 받는 가장 단순한 값 하나 — 필수 인자를 채우는 데만 쓴다."""
    if "$ref" in schema:
        return _sample(defs[schema["$ref"].rsplit("/", 1)[1]], defs)
    if "enum" in schema:
        return schema["enum"][0]
    if "anyOf" in schema:
        return _sample(next(s for s in schema["anyOf"] if s.get("type") != "null"), defs)
    kind = schema.get("type")
    if kind == "string":
        if schema.get("format") == "uuid":
            return str(uuid.uuid4())
        return "x" * max(1, schema.get("minLength", 1))
    if kind == "integer":
        return max(1, schema.get("minimum", 1))
    if kind == "number":
        return 1.0
    if kind == "boolean":
        return True
    if kind == "array":
        return [_sample(schema.get("items", {}), defs)] * schema.get("minItems", 0)
    return {}


# 스키마만으로 만들기 어려운 값(합쳐진 연산 목록 등)은 시험이 직접 준다.
SPECIAL_ARGUMENTS: dict[str, dict[str, object]] = {
    "update_flow": {"ops": SIMPLE_OPS},
}


def _minimal_arguments(tool) -> dict[str, object]:
    schema = tool.args_model.model_json_schema()
    defs = schema.get("$defs", {})
    required = [name for name in schema.get("required", []) if name != "tenant"]
    return {name: _sample(schema["properties"][name], defs) for name in required}


def test_every_write_tool_reaches_its_handler_on_the_kit_engine(settings, signer: Signer) -> None:  # noqa: F811
    """쓰기 도구 전부 — 스키마가 받는 최소 인자로 kit 엔진을 부르면 키트 검사(`invalid_args`)에서 막히지 않고 처리기(또는 그 앞의 flow 검사)까지 간다.
    도구 오류(없는 대상·권한 등)는 괜찮다 — 키트 인자 검사 때문에 도구가 아예 안 열리는 일만 잡는다."""
    from apps.mcp.registry import all_tools

    settings.FLOW_MCP_ENGINE = "kit"
    token = admin_token(signer)
    writers = [t for t in all_tools() if t.writes and not t.name.startswith("test_")]
    assert len(writers) >= 20

    refused: list[tuple[str, object]] = []
    for tool in writers:
        arguments = {**_minimal_arguments(tool), **SPECIAL_ARGUMENTS.get(tool.name, {})}
        body = post(rpc("tools/call", {"name": tool.name, "arguments": arguments}), token).json()
        error = body.get("error")
        if error and error.get("code") == -32602:
            refused.append((tool.name, error["data"]["fields"]))
        assert "internal_error" not in str(body.get("result", {}).get("structuredContent", "")), (tool.name, body)
        assert body.get("result") is not None or (error and error["code"] == -32602), (tool.name, body)
    assert refused == []
