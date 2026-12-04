"""F04(#432)·F09(#437) — 시나리오 묶음(스펙 #428 §4.1·§4.2). 의도된 차이(D3–D16)는 키트 엔진의 새 동작으로 못박는다(아래 「단계 B」).

사람 시나리오를 처음부터 끝까지 본다: 실토큰 모양을 받고, `aud`·issuer 규칙이 그대로이며, 멤버십·권한 비트·감사가 규칙대로 돈다. 외부 경계(JWKS·시계)만 대역이다.
"""

from __future__ import annotations

import json
import uuid

import jwt
import pytest
from django.conf import settings
from django.http import HttpResponse
from django.test import RequestFactory

from apps.mcp import registry, views
from apps.mcp.models import McpAuditEvent
from apps.tenants.models import Membership, User
from authkit_fakes import ISSUER, MEMBER_SUB, OWNER, FixedClock, Signer
from mcp_helpers import (  # noqa: F401 — clock·signer·flow_validator는 픽스처
    error_code,
    API,
    MCP,
    MCP_METADATA,
    call,
    clock,
    flow_validator,
    make_tenant,
    mcp_token,
    member_of,
    post,
    rpc,
    signer,
)
from sandcorp_authkit.resource import metadata_url
from sandcorp_authkit.tokens import AccessToken
from tests.by_app.mcp.test_mcp_flow_tools import SIMPLE_OPS, err, new_flow, ok

pytestmark = pytest.mark.django_db

OTHER_MEMBER_SUB = "m_01JB2Z3Y4X5W6V7T8S9R0Q1P2P"


def assert_step_up(response, scope: str) -> None:
    """S4·S7b·D14 — 403 + `WWW-Authenticate`(`error`·`scope`·`resource_metadata`)와 JSON-RPC -32003."""
    base = f'Bearer error="insufficient_scope", scope="{scope}"'
    assert response["WWW-Authenticate"] == f'{base}, resource_metadata="{metadata_url(settings.AUTH_MCP_RESOURCE)}"'
    assert response.json()["error"] == {
        "code": -32003,
        "message": "insufficient_scope",
        "data": {"error": "insufficient_scope", "scope": scope},
    }


def _tool_call(token: str, name: str, arguments: dict[str, object] | None = None):
    return post(rpc("tools/call", {"name": name, "arguments": arguments or {}}), token)


# ── S3b · S3c ─────────────────────────────────────────────────────────────────


def test_s3b_social_session_owner_with_admin_membership_edits_flow(signer: Signer) -> None:  # noqa: F811
    """소셜 세션(`amr: ["fed"]`) 소유자 — Operator 기능은 닫혀도 MCP는 멤버십대로 쓴다."""
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_ADMIN, sub=OWNER)
    token = signer.token(aud=MCP, scope="flow.read flow.write", amr=["fed"])
    flow_id = new_flow(token)

    result = ok(call(token, "update_flow", {"flow_id": flow_id, "ops": SIMPLE_OPS}))

    assert result["valid"] is True  # 거절하지 않는다 — 멤버십(Admin)대로 편집된다


def test_s3c_plain_member_lists_own_memberships(signer: Signer) -> None:  # noqa: F811
    """일반 멤버(`acct: member`, `User`만 있고 `Operator` 없음)는 자기 멤버십 목록을 본다."""
    mine = make_tenant("acme")
    member_of(mine, Membership.ROLE_MEMBER)
    theirs = make_tenant("other")
    member_of(theirs, Membership.ROLE_ADMIN, sub=OTHER_MEMBER_SUB)

    listed = ok(call(mcp_token(signer, scope="flow.read"), "list_tenants"))

    assert [t["slug"] for t in listed["tenants"]] == ["acme"]
    assert listed["tenants"][0]["role"] == Membership.ROLE_MEMBER


# ── S4 · S5 · S5b ─────────────────────────────────────────────────────────────


def test_s4_member_without_deploy_scope_gets_403_step_up(signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)

    response = _tool_call(mcp_token(signer, scope="flow.read flow.write"), "deploy_version", {"flow_id": str(uuid.uuid4()), "version": 1})

    assert response.status_code == 403
    assert_step_up(response, "flow.deploy")


def test_s5_member_with_deploy_scope_lacks_the_bit(signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)

    body = call(mcp_token(signer, scope="flow.read flow.deploy"), "deploy_version", {"flow_id": str(uuid.uuid4()), "version": 1})

    assert error_code(body) == "admin_required"


def test_s5b_missing_base_scope_is_403_before_any_tool(signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)

    response = _tool_call(mcp_token(signer, scope="flow.write"), "create_flow", {"name": "x"})

    assert response.status_code == 403
    assert response["WWW-Authenticate"] == 'Bearer error="insufficient_scope", scope="flow.read"'  # 기본 스코프는 flow 뷰가 먼저 본다
    assert not McpAuditEvent.objects.exists()  # 도구 단계까지 가지 않았다


# ── S6 ────────────────────────────────────────────────────────────────────────


def test_s6_admin_update_flow_leaves_one_audit_row(signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read flow.write")
    flow_id = new_flow(token)
    McpAuditEvent.objects.all().delete()

    ok(call(token, "update_flow", {"flow_id": flow_id, "ops": SIMPLE_OPS}))

    [event] = McpAuditEvent.objects.all()
    assert (event.tool, event.result_code, event.token_sub) == ("update_flow", "ok", MEMBER_SUB)


# ── S9 ────────────────────────────────────────────────────────────────────────


def test_s9_expired_token_is_401_pointing_at_mcp_metadata(signer: Signer, clock: FixedClock) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read", exp=int(clock.now().timestamp()) + 60)
    clock.advance(60 + 31)

    response = post(rpc("tools/list"), token)

    assert response.status_code == 401
    assert response["WWW-Authenticate"] == MCP_METADATA + ', error="invalid_token"'


# ── S11 · S12 · S13 ───────────────────────────────────────────────────────────


def test_s11_deactivated_admin_has_no_membership_at_once(signer: Signer) -> None:  # noqa: F811
    tenant = make_tenant("acme")
    membership = member_of(tenant, Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read")
    assert ok(call(token, "list_flows"))  # 되는 상태
    membership.is_active = False
    membership.save(update_fields=["is_active"])

    assert error_code(call(token, "list_flows")) == "no_membership"  # 토큰은 그대로 유효하다


def test_s12_two_memberships_need_a_tenant_and_reject_others(signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    member_of(make_tenant("beta"), Membership.ROLE_MEMBER)
    make_tenant("stranger")  # 멤버십 없음
    token = mcp_token(signer, scope="flow.read")

    assert error_code(call(token, "list_flows")) == "tenant_required"
    assert error_code(call(token, "list_flows", {"tenant": "stranger"})) == "tenant_not_found"
    assert ok(call(token, "list_flows", {"tenant": "beta"}))["flows"] == []


def test_s13_valid_idp_token_without_flow_user_sees_everything_empty(signer: Signer) -> None:  # noqa: F811
    """flow `User`가 없는 처음 연결: 200 전 도구 목록 / 빈 `list_tenants` / `no_membership`. 사용자 행은 안 생긴다."""
    make_tenant("acme")
    token = mcp_token(signer, scope="flow.read flow.write")
    assert not User.objects.exists()

    listed = post(rpc("tools/list"), token)
    tenants = ok(call(token, "list_tenants"))
    tenant_tool = call(token, "list_flows")

    assert listed.status_code == 200
    names = [t["name"] for t in listed.json()["result"]["tools"]]
    assert names == sorted(t.name for t in registry.all_tools())  # D6: 이름 순
    assert tenants == {"tenants": []}
    assert error_code(tenant_tool) == "no_membership"
    assert not User.objects.exists()


# ── 실토큰 모양 · aud·issuer 불변 ────────────────────────────────────────────────


async def _flow_mcp_token(token: str) -> AccessToken:
    request = RequestFactory().post("/mcp", data="{}", content_type="application/json", headers={"Authorization": f"Bearer {token}"})
    result = await views._authenticate(request)
    assert not isinstance(result, HttpResponse), result.content
    assert request.flow_mcp_token is result  # type: ignore[attr-defined]
    return result


async def test_real_token_shapes_are_accepted(signer: Signer) -> None:  # noqa: F811
    """sandcorp-auth 실토큰 모양(헤더 `typ: JWT`·EdDSA·`kid`, `scope` 문자열, `acct`/`amr`)을 받는다."""
    tokens = {
        "owner": signer.token(aud=MCP, scope="flow.read flow.write flow.deploy flow.admin"),
        "owner_social": signer.token(aud=MCP, scope="flow.read flow.write", amr=["fed"]),
        "member": mcp_token(signer, scope="flow.read flow.write"),
    }
    for raw in tokens.values():
        header = jwt.get_unverified_header(raw)
        assert (header["typ"], header["alg"], header["kid"]) == ("JWT", "EdDSA", signer.jwks.key.kid)

    seen = {name: await _flow_mcp_token(raw) for name, raw in tokens.items()}

    assert seen["owner"].acct is None and seen["owner"].via_social is False
    assert seen["owner_social"].via_social is True
    assert seen["member"].acct == "member"


def test_aud_issuer_unchanged(signer: Signer, settings) -> None:  # noqa: F811
    """MCP 리소스(`aud`)와 issuer는 그대로다 — 다른 리소스(API) 토큰·다른 issuer 토큰은 401."""
    assert settings.AUTH_ISSUER == ISSUER == "https://auth.sandcorp.co.kr"
    assert settings.AUTH_MCP_RESOURCE == MCP == "https://flow.sandcorp.co.kr/mcp"
    invalid = MCP_METADATA + ', error="invalid_token"'

    for token in (
        signer.member_token(aud=API, scope="flow.read"),  # API 토큰은 /mcp에서 거부
        mcp_token(signer, iss="https://auth.example.com"),
        signer.member_token(aud=[MCP], scope="flow.read"),  # `aud` 목록은 거부(정확히 같은 문자열만)
        signer.member_token(aud=MCP + "/", scope="flow.read"),
    ):
        response = post(rpc("tools/list"), token)
        assert response.status_code == 401
        assert response["WWW-Authenticate"] == invalid

    assert post(rpc("tools/list"), mcp_token(signer, scope="flow.read")).status_code == 200


# ═══════════════════════════════════════════════════════════════════════════════
# 단계 B(F09) — S7·S7b·S8, D3–D16
# ═══════════════════════════════════════════════════════════════════════════════

ALL_SCOPES = "flow.read flow.write flow.deploy flow.admin"


def _admin_token(signer: Signer, **extra: object) -> str:
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    return mcp_token(signer, scope=ALL_SCOPES, **extra)


def _kit_security_rows():
    from sandcorp_kit.audit.models import AuditEvent

    return list(AuditEvent.objects.filter(kind=AuditEvent.Kind.SECURITY))


def test_s7_audit_write_failure_stops_the_write(signer: Signer) -> None:  # noqa: F811
    """S7 — 감사 행을 못 쓰면(칸 길이를 넘는 `client_id`) 도구를 실행하지 않고 HTTP 200 `error.code=-32603`. """
    from apps.flows.models import Flow

    token = _admin_token(signer, client_id="c" * 300)

    response = _tool_call(token, "create_flow", {"name": "nope"})

    assert response.status_code == 200
    assert response.json()["error"]["code"] == -32603
    assert not Flow.objects.exists() and not McpAuditEvent.objects.exists()


def test_s7b_read_only_token_on_write_tool_is_403_and_one_audit_row(signer: Signer) -> None:  # noqa: F811
    """S7b — 토큰이 `flow.read`뿐인 Admin의 쓰기 도구: 403 step-up + `McpAuditEvent` 한 줄(`insufficient_scope`, 멤버십 기록).
    키트 보안 행(SECURITY)도 정확히 1(D10)."""
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_ADMIN)

    response = _tool_call(mcp_token(signer, scope="flow.read"), "create_flow", {"name": "nope"})

    assert response.status_code == 403
    assert_step_up(response, "flow.write")
    [event] = McpAuditEvent.objects.all()
    assert (event.tool, event.result_code, event.tenant_id) == ("create_flow", "insufficient_scope", tenant.id)
    assert len(_kit_security_rows()) == 1


def test_s8_two_step_tool_preview_run_and_single_use(signer: Signer) -> None:  # noqa: F811
    """S8 — 2단계 도구: 토큰 없이 → 미리보기+`confirm_token`(300초) → 실행 → 같은 토큰 다시는 `confirm_token_used`. 감사에 단계가 남는다."""
    from tests.shared.test_mcp_deploy_decisions import setup as deploy_setup

    tenant, flow, req = deploy_setup()
    token = mcp_token(signer, scope=ALL_SCOPES)
    args = {"request_id": str(req.id), "note": "좋아요"}

    first = ok(call(token, "approve_deploy_request", args))
    done = ok(call(token, "approve_deploy_request", {**args, "confirm_token": first["confirm_token"]}))
    again = call(token, "approve_deploy_request", {**args, "confirm_token": first["confirm_token"]})

    assert first["expires_in"] == 300 and "preview" in first
    assert done["approved"] is True
    assert error_code(again) == "confirm_token_used"
    assert [(e.confirm_stage, e.result_code) for e in McpAuditEvent.objects.order_by("id")] == [
        ("preview", "ok"),
        ("confirm", "ok"),
        ("confirm", "confirm_token_used"),
    ]


# ── §4.2 의도된 차이 — 키트 엔진의 동작 ───────────────────────────────────────────


def test_d3_batch_without_header_or_2025_03_26_is_answered_per_request(signer: Signer) -> None:  # noqa: F811
    token = _admin_token(signer)

    plain = post([rpc("ping", id=1), rpc("ping", id=2)], token)
    pinned = post([rpc("ping", id=1)], token, headers={"MCP-Protocol-Version": "2025-03-26"})
    with_init = post([rpc("initialize", id=1), rpc("ping", id=2)], token)

    assert plain.status_code == 200 and [m["id"] for m in plain.json()] == [1, 2]
    assert pinned.status_code == 200
    assert with_init.status_code == 400  # `initialize` 포함 배치는 거절


def test_d4_d5_invalid_arguments_and_unknown_keys_are_invalid_args(signer: Signer) -> None:  # noqa: F811
    token = _admin_token(signer)

    wrong_type = call(token, "get_flow", {"flow_id": "x", "version": "abc"})
    unknown_key = call(token, "list_flows", {"surprise": 1})

    assert wrong_type["error"] == {
        "code": -32602,
        "message": "invalid_args",
        "data": {"error": "invalid_args", "fields": {"version": ["invalid_args"]}},
    }
    assert unknown_key["error"]["code"] == -32602
    assert unknown_key["error"]["data"]["fields"] == {"surprise": ["invalid_args"]}


def test_d6_tools_list_is_name_sorted_with_closed_schemas(signer: Signer) -> None:  # noqa: F811
    tools = post(rpc("tools/list"), _admin_token(signer)).json()["result"]["tools"]

    assert [t["name"] for t in tools] == sorted(t["name"] for t in tools)
    assert len(tools) == len(registry.all_tools())
    assert all(t["inputSchema"].get("additionalProperties") is False for t in tools)
    assert all(t["annotations"]["openWorldHint"] is False for t in tools)


def test_d7_d8_tool_error_and_unknown_tool_shapes(signer: Signer) -> None:  # noqa: F811
    token = _admin_token(signer)

    failed = call(token, "get_flow", {"flow_id": str(uuid.uuid4())})["result"]
    unknown = call(token, "no_such_tool")

    code = failed["structuredContent"]["error"]
    assert failed["isError"] is True and not failed["content"][0]["text"].startswith(f"{code}:")  # 코드 접두 없는 한국어 글(#594)
    assert failed["structuredContent"] == {"error": code, "message": failed["content"][0]["text"], "fields": {}}
    assert unknown["error"] == {"code": -32602, "message": "Unknown tool: no_such_tool", "data": {"error": "unknown_tool"}}


def test_d9_server_info_is_unchanged(signer: Signer) -> None:  # noqa: F811
    result = post(rpc("initialize", {"protocolVersion": "2025-06-18"}), _admin_token(signer)).json()["result"]

    assert result["serverInfo"] == {"name": "sandcorp-flow", "version": "0.1.0"}


def test_d10_d14_scope_denied_leaves_one_security_row_and_a_step_up_header(signer: Signer) -> None:  # noqa: F811
    """D10 — 키트 SECURITY 1행(action=도구 스코프·meta 고정), CHANGE 0행. D14 — `resource_metadata` 값은 flow `metadata_url(AUTH_MCP_RESOURCE)`와 같다."""
    from sandcorp_kit.audit.models import AuditEvent

    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)

    response = _tool_call(mcp_token(signer, scope="flow.read flow.write"), "deploy_version", {"flow_id": str(uuid.uuid4()), "version": 1})

    assert response.status_code == 403
    assert_step_up(response, "flow.deploy")
    [row] = _kit_security_rows()
    assert (row.action, row.result) == ("flow.deploy", AuditEvent.Result.DENIED)
    assert row.meta == {"tool": "deploy_version", "via": "mcp", "outcome": "denied", "reason": "scope"}
    assert AuditEvent.objects.filter(kind=AuditEvent.Kind.CHANGE).count() == 0


def test_d11_to_d13_transport_errors(signer: Signer) -> None:  # noqa: F811
    token = _admin_token(signer)
    padding = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping", "params": {"pad": "x" * (1024 * 1024)}}).encode()

    big = post(None, token, raw=padding)
    broken = post(None, token, raw=b"{not json")
    version = post(rpc("ping"), token, headers={"MCP-Protocol-Version": "1999-01-01"})

    assert (big.status_code, big.content) == (413, b"")  # D11
    assert broken.status_code == 400 and broken.json()["error"] == {"code": -32700, "message": "Parse error"}  # D12
    assert version.status_code == 400  # D13
    assert version.json()["error"] == {"code": -32600, "message": "Unsupported MCP-Protocol-Version"}


def test_d15_handler_exception_is_a_hidden_internal_error_result(signer: Signer, settings) -> None:  # noqa: F811
    from mcp_helpers import enable_kit_testing, temp_tool
    from apps.mcp.access import TenantArgs

    class _NoArgs(TenantArgs):
        pass

    async def boom(ctx, args):
        raise RuntimeError("secret-internal-detail")

    enable_kit_testing(settings)
    token = _admin_token(signer)
    with temp_tool("test_d15_boom", "시험용.", _NoArgs, boom, scope="flow.read", permission=None):
        response = post(rpc("tools/call", {"name": "test_d15_boom", "arguments": {}}), token)

    result = response.json()["result"]
    assert response.status_code == 200 and result["isError"] is True
    assert result["structuredContent"] == {"error": "internal_error", "message": "도구 실행 중 오류가 났다", "fields": {}}
    assert "secret-internal-detail" not in response.content.decode()


def test_d16_malformed_requests_and_unknown_methods(signer: Signer) -> None:  # noqa: F811
    token = _admin_token(signer)
    invalid = {"code": -32600, "message": "Invalid Request"}

    for body in ("just a string", {"jsonrpc": "1.0", "id": 1, "method": "ping"}, {"jsonrpc": "2.0", "id": 1, "method": 5}):
        response = post(body, token)
        assert response.status_code == 400 and response.json()["error"] == invalid, body
    assert post({"jsonrpc": "2.0", "id": 1, "result": {}}, token).status_code == 202  # 응답 객체
    unknown = post(rpc("no/such_method"), token).json()
    assert unknown["error"] == {"code": -32601, "message": "Method not found: no/such_method"}
