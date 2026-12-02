"""F05(#433) — 키트 MCP 엔진 관통: 주체·목록·`list_tenants`(스펙 #428 §3·§4).

`FLOW_MCP_ENGINE`(legacy|kit) 두 값에서 같은 요청을 보내 응답이 같은지(S 행) 또는 §4.2의 D 행으로만 다른지를 본다.
인증은 뷰가 한 번만 한다(`FLOW_MCP_TOKEN`) — 엔진은 그 결과(`request.flow_mcp_token`)만 받는다. 외부 경계(JWKS·시계)만 대역이다.
골든(`mcp_golden/legacy.json`·`kit.json`)은 상태·`WWW-Authenticate`·본문 JSON 구조를 담는다.
`mcp_golden/.record` 파일이 있으면 현재 응답을 골든에 쓴다(검토한 뒤 파일을 지우고 커밋).
"""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path

import pytest
from asgiref.testing import ApplicationCommunicator
from django.conf import settings as django_settings
from django.core.asgi import get_asgi_application
from django.db import connection, connections
from django.http import HttpResponse
from django.test import RequestFactory

from apps.mcp import registry
from apps.mcp.kit_bridge import FlowCallAudit, resolve_principal
from apps.mcp.models import McpAuditEvent
from apps.tenants.models import Membership, User
from authkit_fakes import MEMBER_SUB, FixedClock, Signer
from kit_fakes import engine, mode  # noqa: F401 — engine·mode 는 픽스처
from mcp_helpers import (  # noqa: F401 — clock·signer·flow_validator·툴 픽스처
    MCP,
    MCP_METADATA,
    admin_read_tool,
    boom_tool,
    call,
    clock,
    flow_validator,
    kit_testing,
    make_tenant,
    mcp_token,
    member_of,
    post,
    rpc,
    signer,
    temp_tool,
    tool_text,
    write_tool,
)
from pydantic import BaseModel
from sandcorp_authkit.resource import metadata_url
from sandcorp_kit.audit.models import AuditEvent
from sandcorp_kit.core.principal import Principal
from sandcorp_kit.mcp import conf as kit_mcp_conf
from sandcorp_kit.mcp.registry import all_tools as kit_all_tools

pytestmark = pytest.mark.django_db

GOLDEN = Path(__file__).parent / "mcp_golden"
RECORD = (GOLDEN / ".record").exists()
TOOL_COUNT = 43
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def snap(response: HttpResponse) -> dict[str, object]:
    """응답 → 골든 모양(상태·`WWW-Authenticate`·본문 JSON). 테넌트 id 같은 매번 다른 값은 가린다."""
    raw = response.content.decode()
    body: object = ""
    if raw:
        body = json.loads(_UUID.sub("<uuid>", raw))
    return {"status": response.status_code, "www_authenticate": response.headers.get("WWW-Authenticate", ""), "body": body}


def member_setup(signer: Signer, scope: str = "flow.read flow.write") -> str:
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    return mcp_token(signer, scope=scope)


# ── 골든: 프로토콜 한 메시지의 응답 ──────────────────────────────────────────────


def _padding_body() -> bytes:
    return json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping", "params": {"pad": "x" * (1024 * 1024)}}).encode()


# (이름, 본문 만드는 값, 머리) — 본문은 dict(JSON으로)·bytes(그대로)
CASES: dict[str, tuple[object, dict[str, str]]] = {
    "initialize": (rpc("initialize", {"protocolVersion": "2025-06-18"}), {}),
    "ping": (rpc("ping"), {}),
    "list_tenants": (rpc("tools/call", {"name": "list_tenants", "arguments": {}}), {}),
    "unknown_tool": (rpc("tools/call", {"name": "no_such_tool", "arguments": {}}), {}),
    "notification": ({"jsonrpc": "2.0", "method": "notifications/initialized"}, {}),
    "batch": ([rpc("ping", id=1), rpc("ping", id=2)], {}),
    "body_over_1mib": (_padding_body(), {}),
    "bad_json": (b"{not json", {}),
    "unsupported_version": (rpc("ping"), {"MCP-Protocol-Version": "1999-01-01"}),
    "non_object": ("just a string", {}),
    "jsonrpc_wrong": ({"jsonrpc": "1.0", "id": 1, "method": "ping"}, {}),
    "method_not_string": ({"jsonrpc": "2.0", "id": 1, "method": 5}, {}),
    "id_bool": ({"jsonrpc": "2.0", "id": True, "method": "ping"}, {}),
    "unknown_method": (rpc("no/such_method"), {}),
    "response_object": ({"jsonrpc": "2.0", "id": 1, "result": {}}, {}),
    "invalid_arguments": (rpc("tools/call", {"name": "get_flow", "arguments": {"flow_id": "x", "version": "abc"}}), {}),
    "unknown_argument_key": (rpc("tools/call", {"name": "list_flows", "arguments": {"surprise": 1}}), {}),
    "handler_exception": (rpc("tools/call", {"name": "test_boom_read", "arguments": {}}), {}),
    "scope_denied": (rpc("tools/call", {"name": "test_admin_read", "arguments": {}}), {}),
}


def _send(name: str, token: str):
    body, headers = CASES[name]
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    return post(None, token, raw=raw, headers=headers)


def _golden(engine_name: str) -> dict[str, object]:
    path = GOLDEN / f"{engine_name}.json"
    return json.loads(path.read_text()) if path.exists() else {}


def _check_golden(engine_name: str, case: str, actual: dict[str, object]) -> None:
    path = GOLDEN / f"{engine_name}.json"
    if RECORD:
        data = _golden(engine_name)
        data[case] = actual
        GOLDEN.mkdir(exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
        return
    assert actual == _golden(engine_name)[case]


def test_golden_initialize(engine: str, signer: Signer, boom_tool: str, admin_read_tool: str) -> None:  # noqa: F811
    """D9: `serverInfo`·`instructions`는 두 엔진이 같다(키트 `MCP.SERVER_*`·`INSTRUCTIONS`로 맞춘다)."""
    token = member_setup(signer)

    actual = snap(_send("initialize", token))

    _check_golden(engine, "initialize", actual)
    result = actual["body"]["result"]  # type: ignore[index]
    assert result["serverInfo"] == {"name": "sandcorp-flow", "version": "0.1.0"}
    assert result["protocolVersion"] == "2025-06-18"


@pytest.mark.parametrize("case", [name for name in CASES if name != "initialize"])
def test_error_responses(case: str, engine: str, signer: Signer, boom_tool: str, admin_read_tool: str) -> None:  # noqa: F811
    """D3–D8·D11–D16 — 요청 하나의 상태·머리·본문 구조가 엔진별 골든과 같다(다른 곳은 D 번호로만)."""
    token = member_setup(signer)

    _check_golden(engine, case, snap(_send(case, token)))


# ── tools/list ──────────────────────────────────────────────────────────────────


def _listed(token: str) -> list[dict]:
    response = post(rpc("tools/list"), token)
    assert response.status_code == 200
    return response.json()["result"]["tools"]


def _normalized(tool: dict) -> dict:
    """D6(정렬·`additionalProperties`·`openWorldHint`)와 확인 토큰 칸의 모양 차이를 지운 목록 항목."""
    schema = json.loads(json.dumps(tool["inputSchema"]))
    schema.pop("additionalProperties", None)
    schema.get("properties", {}).pop("confirm_token", None)  # 있는지는 따로 본다
    annotations = {k: v for k, v in tool["annotations"].items() if k != "openWorldHint"}
    return {"name": tool["name"], "description": tool["description"], "inputSchema": schema, "annotations": annotations}


def test_tools_list_same_set_and_metadata(settings, signer: Signer) -> None:  # noqa: F811
    """이름·설명·스키마·주석이 두 엔진에서 같다. 스코프는 등록부끼리 견준다. 순서(D6)는 정규화로 지운다."""
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "legacy"
    legacy = _listed(token)
    settings.FLOW_MCP_ENGINE = "kit"
    kit = _listed(token)

    assert len(legacy) == len(kit) == TOOL_COUNT
    assert sorted(map(_normalized_key, kit)) == sorted(map(_normalized_key, legacy))
    assert [t["name"] for t in kit] == sorted(t["name"] for t in kit)  # D6: 이름 순
    by_name = {t["name"]: t for t in kit}
    assert all(t["inputSchema"]["additionalProperties"] is False for t in kit)
    assert all(t["annotations"]["openWorldHint"] is False for t in kit)
    kit_scopes = {t.name: t.scope for t in kit_all_tools()}
    assert {t.name: t.scope for t in registry.all_tools() if t.name in by_name} == {name: kit_scopes[name] for name in by_name}


def _normalized_key(tool: dict) -> str:
    return json.dumps(_normalized(tool), sort_keys=True, ensure_ascii=False)


def test_tools_list_without_write_scope_shows_all(settings, signer: Signer) -> None:  # noqa: F811
    """A09: `flow.read`만 가진 토큰에게도 43개 전부(쓰기 도구도) 보인다 — 호출 때 막는다."""
    member_setup(signer)
    settings.FLOW_MCP_ENGINE = "kit"

    listed = _listed(mcp_token(signer, scope="flow.read"))

    assert len(listed) == TOOL_COUNT
    assert "deploy_version" in {t["name"] for t in listed}


def test_two_step_tool_schema_has_confirm_token(engine: str, signer: Signer) -> None:  # noqa: F811
    token = member_setup(signer)

    tool = next(t for t in _listed(token) if t["name"] == "delete_document")

    assert "confirm_token" in tool["inputSchema"]["properties"]
    assert "confirm_token" not in tool["inputSchema"].get("required", [])
    assert tool["description"].endswith("확인을 받은 뒤 confirm_token으로 다시 부른다.")
    assert tool["annotations"]["destructiveHint"] is True


# ── S3c · S13 ────────────────────────────────────────────────────────────────────


def test_list_tenants_member_user_without_operator(engine: str, signer: Signer) -> None:  # noqa: F811
    """S3c: 일반 멤버(`acct: member`, `User`만 있고 `Operator` 없음)는 자기 멤버십 목록을 본다."""
    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)
    member_of(make_tenant("other"), Membership.ROLE_ADMIN, sub="m_01JB2Z3Y4X5W6V7T8S9R0Q1P2P")

    listed = json.loads(tool_text(call(mcp_token(signer, scope="flow.read"), "list_tenants")))

    assert [t["slug"] for t in listed["tenants"]] == ["acme"]
    assert listed["tenants"][0]["role"] == "member" and listed["tenants"][0]["can_edit"] is False


def test_unknown_sub(engine: str, signer: Signer) -> None:  # noqa: F811
    """S13: flow `User`가 없는 유효 토큰 — 전 도구 목록·빈 테넌트 목록·`no_membership`, 사용자 행은 안 생긴다."""
    token = mcp_token(signer, sub="m_01JB2Z3Y4X5W6V7T8S9R0Q1P2Z", scope="flow.read")

    assert len(_listed(token)) == TOOL_COUNT
    assert json.loads(tool_text(call(token, "list_tenants"))) == {"tenants": []}
    refused = call(token, "list_flows")
    assert refused["result"]["isError"] is True
    assert tool_text(refused).startswith("no_membership:")
    assert User.objects.count() == 0


# ── 전송 규칙(D3·D11) ─────────────────────────────────────────────────────────────


def test_batch_rejected_legacy(settings, signer: Signer) -> None:  # noqa: F811
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "legacy"

    response = post([rpc("ping", id=1)], token)

    assert response.status_code == 400
    assert response.json()["error"]["code"] == -32600


def test_batch_2025_03_26_kit(settings, signer: Signer) -> None:  # noqa: F811
    """D3: kit 엔진은 `2025-03-26`(헤더 없으면 이 판으로 본다) 배치를 요청별 응답 배열로 답한다. `initialize` 포함 배치는 400."""
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "kit"

    plain = post([rpc("ping", id=1), rpc("ping", id=2)], token)
    pinned = post([rpc("ping", id=1)], token, headers={"MCP-Protocol-Version": "2025-03-26"})
    newer = post([rpc("ping", id=1)], token, headers={"MCP-Protocol-Version": "2025-11-25"})
    with_init = post([rpc("initialize", id=1), rpc("ping", id=2)], token)

    assert plain.status_code == 200 and [m["id"] for m in plain.json()] == [1, 2]
    assert pinned.status_code == 200
    assert newer.status_code == 400
    assert with_init.status_code == 400


def test_body_over_1mib_413(engine: str, signer: Signer) -> None:  # noqa: F811
    """D11: 413 — legacy는 JSON-RPC 오류 본문, kit은 빈 본문."""
    token = member_setup(signer)

    response = post(None, token, raw=_padding_body())

    assert response.status_code == 413
    assert (response.content == b"") is (engine == "kit")


# ── 처리기 예외·쓰기 거부(D15) ─────────────────────────────────────────────────────


def test_handler_exception_internal_error(engine: str, signer: Signer, boom_tool: str, caplog) -> None:  # noqa: F811
    """D15: legacy `error.code=-32603`, kit `result.isError`+`structuredContent.error=internal_error`. 둘 다 내용은 숨긴다."""
    token = member_setup(signer)

    response = post(rpc("tools/call", {"name": boom_tool, "arguments": {}}), token)

    body = response.json()
    assert response.status_code == 200
    assert "secret-internal-detail" not in response.content.decode()
    if engine == "legacy":
        assert body["error"]["code"] == -32603
    else:
        assert body["result"]["isError"] is True
        assert body["result"]["structuredContent"]["error"] == "internal_error"


def test_write_tool_refused_until_audit_bound(settings, signer: Signer, write_tool: str) -> None:  # noqa: F811
    """F07 전까지 kit 엔진의 쓰기 도구는 실행하지 않고 -32603(감사 자리가 아직 없다 — 기록 없는 쓰기를 만들지 않는다)."""
    from mcp_helpers import ECHO_CALLS

    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "kit"

    body = call(token, write_tool, {"text": "hi"})

    assert body["error"]["code"] == -32603
    assert ECHO_CALLS == []
    assert McpAuditEvent.objects.count() == 0
    # 키트는 감사 자리 begin 이 실패한 호출을 CHANGE 행 하나(call_audit=begin_failed)로 대신 남긴다 — 호출이 어디에도 안 남는 일이 없게. F07이 자리를 묶으면 사라진다.
    [fallback] = AuditEvent.objects.filter(kind=AuditEvent.Kind.CHANGE)
    assert fallback.meta["outcome"] == "audit_failed" and fallback.meta["call_audit"] == "begin_failed"


# ── 키트 감사 행(D10) ────────────────────────────────────────────────────────────


def test_scope_denied_response(engine: str, signer: Signer, admin_read_tool: str) -> None:  # noqa: F811
    """D14: 403 + `WWW-Authenticate`(`error`·`scope`, kit은 `resource_metadata`도), 본문은 legacy `{error:forbidden}` / kit JSON-RPC -32003."""
    token = member_setup(signer)

    response = post(rpc("tools/call", {"name": admin_read_tool, "arguments": {}}), token)

    header = response.headers["WWW-Authenticate"]
    assert response.status_code == 403
    assert 'error="insufficient_scope"' in header and 'scope="flow.admin"' in header
    if engine == "kit":
        assert f'resource_metadata="{metadata_url(django_settings.AUTH_MCP_RESOURCE)}"' in header
        assert response.json()["error"] == {
            "code": -32003,
            "message": "insufficient_scope",
            "data": {"error": "insufficient_scope", "scope": "flow.admin"},
        }
    else:
        assert response.json() == {"error": "forbidden"}


def test_scope_denied_leaves_one_kit_security_row(settings, signer: Signer, admin_read_tool: str) -> None:  # noqa: F811
    """D10: 읽기 도구의 스코프 부족 호출 → 키트 SECURITY 행 정확히 1, CHANGE 행 0."""
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "kit"

    post(rpc("tools/call", {"name": admin_read_tool, "arguments": {}}), token)

    rows = list(AuditEvent.objects.filter(kind=AuditEvent.Kind.SECURITY))
    assert len(rows) == 1
    assert rows[0].action == "flow.admin" and rows[0].result == AuditEvent.Result.DENIED
    assert rows[0].meta == {"tool": admin_read_tool, "via": "mcp", "outcome": "denied", "reason": "scope"}
    assert AuditEvent.objects.filter(kind=AuditEvent.Kind.CHANGE).count() == 0


def test_scope_denied_leaves_no_kit_row_in_legacy(settings, signer: Signer, admin_read_tool: str) -> None:  # noqa: F811
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "legacy"

    post(rpc("tools/call", {"name": admin_read_tool, "arguments": {}}), token)

    assert AuditEvent.objects.count() == 0


def test_origin_denied_leaves_no_kit_row(settings, signer: Signer) -> None:  # noqa: F811
    """flow가 Origin을 먼저 거른다 — 키트까지 가지 않아 키트 행이 없다."""
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "kit"

    response = post(rpc("ping"), token, headers={"Origin": "https://evil.example"})

    assert response.status_code == 403 and response.json()["error"] == "origin_forbidden"
    assert AuditEvent.objects.count() == 0


def test_read_call_leaves_no_kit_call_audit_row(settings, signer: Signer) -> None:  # noqa: F811
    """A11: 읽기 호출(성공·인자 거부)은 키트 CHANGE `mcp.tool.called` 행을 남기지 않는다 — `CALL_AUDIT`이 flow 자리를 가리킨다."""
    token = member_setup(signer)
    settings.FLOW_MCP_ENGINE = "kit"

    ok = post(rpc("tools/call", {"name": "list_tenants", "arguments": {}}), token)
    bad = post(rpc("tools/call", {"name": "list_flows", "arguments": {"surprise": 1}}), token)

    assert ok.json()["result"]["isError"] is False
    assert bad.json()["error"]["code"] == -32602
    assert AuditEvent.objects.filter(action="mcp.tool.called").count() == 0
    assert kit_mcp_conf.mcp_section()["CALL_AUDIT"] == "apps.mcp.kit_bridge.FlowCallAudit"
    assert isinstance(kit_mcp_conf.call_audit(), FlowCallAudit)


# ── 주체 해석기(A08) ──────────────────────────────────────────────────────────────


def test_resolver_builds_principal_from_validated_token(signer: Signer) -> None:  # noqa: F811
    """주체는 뷰가 검증한 토큰에서만 — flow `User`를 만들거나 읽지 않고, 테넌트는 비워 둔다(키트 대조를 건너뛴다)."""
    from sandcorp_authkit.tokens import AccessToken

    request = RequestFactory().post("/mcp")
    request.flow_mcp_token = AccessToken(  # type: ignore[attr-defined]
        sub=MEMBER_SUB, client_id="client-123", scopes=frozenset({"flow.read", "flow.*"}), jti="j", iat=1, exp=2, acct="member", via_social=False
    )

    principal = resolve_principal(request)

    assert principal == Principal(
        iss=django_settings.AUTH_ISSUER, sub=MEMBER_SUB, kind="user", via="mcp", client_id="client-123", scopes=frozenset({"flow.read"})
    )
    assert User.objects.count() == 0


def test_resolver_without_token_is_a_bug() -> None:
    with pytest.raises(RuntimeError):
        resolve_principal(RequestFactory().post("/mcp"))


def test_wildcard_scope_is_not_honored(engine: str, signer: Signer, admin_read_tool: str) -> None:  # noqa: F811
    """flow는 스코프를 정확히 맞춰 본다 — 키트의 `flow.*` 와일드카드 규칙을 끌어들이지 않는다."""
    token = member_setup(signer, scope="flow.read flow.*")

    response = post(rpc("tools/call", {"name": admin_read_tool, "arguments": {}}), token)

    assert response.status_code == 403


# ── 토큰 스위치 × 엔진 스위치 ───────────────────────────────────────────────────────


def test_token_engine_matrix(mode: str, engine: str, signer: Signer, clock: FixedClock, monkeypatch) -> None:  # noqa: F811
    """네 조합이 같은 응답. 엔진=kit이어도 키트 토큰 검증기는 (토큰 스위치가 kit일 때) 요청당 한 번만 불린다."""
    from sandcorp_kit.auth import tokens as kit_tokens

    calls: list[str] = []
    real = kit_tokens.validate_access_token

    def spy(raw: str, **kwargs):
        calls.append(raw)
        return real(raw, **kwargs)

    monkeypatch.setattr(kit_tokens, "validate_access_token", spy)
    member_setup(signer)

    valid = mcp_token(signer, scope="flow.read")
    assert [t["slug"] for t in json.loads(tool_text(call(valid, "list_tenants")))["tenants"]] == ["acme"]
    assert len(calls) == (1 if mode == "kit" else 0)

    stranger = mcp_token(signer, sub="m_01JB2Z3Y4X5W6V7T8S9R0Q1P2Z", scope="flow.read")
    assert json.loads(tool_text(call(stranger, "list_tenants"))) == {"tenants": []}
    assert User.objects.filter(sub="m_01JB2Z3Y4X5W6V7T8S9R0Q1P2Z").count() == 0

    wrong_aud = signer.member_token(aud="https://flow.sandcorp.co.kr/api", scope="flow.read")
    clock_token = mcp_token(signer, scope="flow.read", exp=int(clock.now().timestamp()) + 60)
    clock.advance(60 + 31)
    for bad in (wrong_aud, clock_token):
        response = post(rpc("ping"), bad)
        assert response.status_code == 401
        assert response.headers["WWW-Authenticate"] == f'{MCP_METADATA}, error="invalid_token"'
        assert response.json() == {"error": "unauthorized"}


# ── 동시성·연결(ASGI 직접 구동 — 요청마다 자기 스레드 문맥) ───────────────────────────────


async def _asgi_post(app, body: dict, token: str) -> tuple[int, dict]:
    raw = json.dumps(body).encode()
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "https",
        "path": "/mcp",
        "raw_path": b"/mcp",
        "query_string": b"",
        "headers": [
            (b"host", b"flow.sandcorp.co.kr"),
            (b"content-type", b"application/json"),
            (b"content-length", str(len(raw)).encode()),
            (b"authorization", f"Bearer {token}".encode()),
        ],
        "client": ("127.0.0.1", 1234),
        "server": ("flow.sandcorp.co.kr", 443),
    }
    comm = ApplicationCommunicator(app, scope)
    await comm.send_input({"type": "http.request", "body": raw, "more_body": False})
    start = await comm.receive_output(10)
    assert start["type"] == "http.response.start"
    chunk = await comm.receive_output(10)
    await comm.wait(10)
    return start["status"], json.loads(chunk["body"])


class _NoArgs(BaseModel):
    pass


@pytest.mark.django_db(transaction=True)
async def test_concurrent_calls_do_not_serialize(settings, signer: Signer, kit_testing: None) -> None:  # noqa: F811
    """느린 처리기 두 호출이 서로를 기다린다 — 직렬이면 한쪽이 영영 못 끝나 시간 초과. 이벤트로만 기다린다(고정 대기 없음)."""
    settings.FLOW_MCP_ENGINE = "kit"
    token = await _in_thread(member_setup, signer)
    both_arrived = asyncio.Event()
    arrived: list[int] = []

    async def meet(ctx, args: _NoArgs):
        arrived.append(1)
        if len(arrived) == 2:
            both_arrived.set()
        await asyncio.wait_for(both_arrived.wait(), 5)
        return {"met": len(arrived)}

    app = get_asgi_application()
    with temp_tool("test_meet_read", "시험용: 둘이 만난다.", _NoArgs, meet, scope="flow.read", permission=None):
        message = rpc("tools/call", {"name": "test_meet_read", "arguments": {}})
        first, second = await asyncio.gather(_asgi_post(app, message, token), _asgi_post(app, message, token))

    for status, body in (first, second):
        assert status == 200
        assert body["result"]["isError"] is False
        assert body["result"]["structuredContent"] == {"met": 2}


def _backends() -> int:
    with connection.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()")
        return cursor.fetchone()[0]


async def _in_thread(fn, *args):
    """시험 준비·조회를 시험 스레드 밖에서 하되 그 스레드의 DB 연결은 바로 닫는다(요청 연결 수를 세는 시험이 이 연결에 속지 않게)."""
    from asgiref.sync import sync_to_async

    def run():
        try:
            return fn(*args)
        finally:
            connections.close_all()

    return await sync_to_async(run)()


@pytest.mark.django_db(transaction=True)
async def test_db_connections_closed_after_call(settings, signer: Signer) -> None:  # noqa: F811
    """키트가 부른 요청 스레드의 DB 연결이 요청이 끝나면 닫힌다 — 호출이 쌓여도 연결이 늘지 않는다."""
    settings.FLOW_MCP_ENGINE = "kit"
    token = await _in_thread(member_setup, signer)
    app = get_asgi_application()
    message = rpc("tools/call", {"name": "list_tenants", "arguments": {}})
    before = await _in_thread(_backends)

    for _ in range(3):
        status, body = await _asgi_post(app, message, token)
        assert status == 200 and body["result"]["isError"] is False

    assert await _in_thread(_backends) == before
