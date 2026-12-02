"""F08(#436) — 감사 조회·보존 연속성. kit 엔진이 쓴 감사 행도 legacy 엔진이 쓴 행과 같은 길로 읽히고, 같은 보존 규칙으로 지워진다.

- MCP `list_audit_events`: 두 엔진이 같은 호출 순서로 남긴 행을 같은 모양·같은 차례(최신순·커서)로 돌려준다.
- `prune_mcp_audit`: 보존 기간(180일)이 지난 행만 지운다 — 어느 엔진이 쓴 행이든, 엔진 설정과 무관하게.
- 테넌트 HTTP `GET /api/tenant/audit-events/`: 같은 행을 같은 모양으로 읽는다(Admin만, 내 테넌트만).
외부 경계는 JWKS·시계만 대역이다. DB·감사 행·명령은 실제 객체다.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import timedelta

import pytest
from django.core.management import call_command
from django.test import Client
from django.utils import timezone

from apps.mcp.access import TenantArgs
from apps.mcp.models import McpAuditEvent
from apps.mcp.registry import JSONObject, ToolContext
from apps.tenants import permissions as P
from apps.tenants.models import Membership
from authkit_fakes import Signer
from kit_fakes import ENGINES, engine  # noqa: F401 — 픽스처
from mcp_helpers import (  # noqa: F401 — clock·signer·flow_validator는 픽스처
    call,
    clock,
    enable_kit_testing,
    flow_validator,
    make_tenant,
    mcp_token,
    member_of,
    signer,
    temp_tool,
)
from tests.utils import make_membership, member_token

pytestmark = pytest.mark.django_db

URL = "/api/tenant/audit-events/"
SCOPES = "flow.read flow.write"


class _Args(TenantArgs):
    text: str = ""


@pytest.fixture
def write_tool(settings) -> Iterator[str]:
    """두 엔진에서 모두 부를 수 있는 시험용 쓰기 도구."""
    enable_kit_testing(settings)

    async def run(ctx: ToolContext, args: _Args) -> JSONObject:
        return {"text": args.text}

    with temp_tool("test_audit_read_write", "시험용 쓰기.", _Args, run, scope="flow.write", permission=P.FLOW_EDIT, writes=True):
        yield "test_audit_read_write"


def h(token: str) -> dict[str, str]:
    return {"HTTP_AUTHORIZATION": f"Bearer {token}"}


def old_row(tenant, jti: str, days: int) -> McpAuditEvent:
    event = McpAuditEvent.objects.create(tenant=tenant, tool="t", token_sub="s", client_id="c", jti=jti, result_code="ok")
    McpAuditEvent.objects.filter(pk=event.pk).update(created_at=timezone.now() - timedelta(days=days))
    return event


# ── MCP list_audit_events ──────────────────────────────────────────────────────


def test_list_audit_events_same_rows(engine: str, signer: Signer, write_tool: str) -> None:  # noqa: F811
    acme = make_tenant("acme")
    member_of(acme, Membership.ROLE_ADMIN)
    McpAuditEvent.objects.create(tenant=make_tenant("other"), tool="create_flow", token_sub="x", client_id="c", jti="j", result_code="ok")
    token = mcp_token(signer, scope=SCOPES)
    for text in ("one", "two", "three"):
        assert "error" not in call(token, write_tool, {"text": text})

    first = call(token, "list_audit_events", {"limit": 2})["result"]["structuredContent"]
    second = call(token, "list_audit_events", {"limit": 2, "cursor": first["next_cursor"]})["result"]["structuredContent"]

    assert [e["arguments"]["text"] for e in first["events"]] == ["three", "two"]
    assert [e["arguments"]["text"] for e in second["events"]] == ["one"]
    assert second["next_cursor"] is None
    event = first["events"][0]
    assert set(event) >= {"id", "created_at", "tool", "user_sub", "client_id", "jti", "arguments", "result_code", "confirm_stage"}
    assert event["tool"] == write_tool and event["result_code"] == "ok" and event["confirm_stage"] is None
    assert {e["tool"] for e in first["events"] + second["events"]} == {write_tool}  # 다른 테넌트의 행은 보이지 않는다


def test_list_audit_events_reads_rows_written_by_either_engine(engine: str, signer: Signer, write_tool: str, settings) -> None:  # noqa: F811
    """한 엔진이 쓴 행을 다른 엔진으로 읽는다 — 보존 기간 안에서 엔진을 바꿔도 감사 조회가 끊기지 않는다."""
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope=SCOPES)
    call(token, write_tool, {"text": "mine"})
    other = next(name for name in ENGINES if name != engine)
    settings.FLOW_MCP_ENGINE = other

    events = call(token, "list_audit_events")["result"]["structuredContent"]["events"]

    assert [(e["tool"], e["arguments"], e["result_code"]) for e in events] == [(write_tool, {"text": "mine"}, "ok")]


def test_list_audit_events_refuses_member(engine: str, signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)
    member_body = call(mcp_token(signer, scope=SCOPES), "list_audit_events")
    assert member_body["result"]["isError"] is True
    assert "admin_required" in member_body["result"]["content"][0]["text"]


# ── 보존 ─────────────────────────────────────────────────────────────────────


def test_prune_command_deletes_after_180_days(engine: str, signer: Signer, write_tool: str, settings) -> None:  # noqa: F811
    settings.MCP_AUDIT_RETENTION_DAYS = 180
    acme = make_tenant("acme")
    member_of(acme, Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope=SCOPES)
    call(token, write_tool, {"text": "recent"})  # 이 엔진이 쓴 행
    mine = McpAuditEvent.objects.get(tool=write_tool)
    old_mine = McpAuditEvent.objects.create(
        tenant=acme, tool=write_tool, token_sub=mine.token_sub, client_id=mine.client_id, jti="old-mine", result_code="ok"
    )
    McpAuditEvent.objects.filter(pk=old_mine.pk).update(created_at=timezone.now() - timedelta(days=181))
    old_row(acme, "old", 181)
    old_row(acme, "edge", 179)

    call_command("prune_mcp_audit")

    assert sorted(e.jti for e in McpAuditEvent.objects.all()) == sorted([mine.jti, "edge"])


def test_prune_command_follows_retention_setting(engine: str, settings) -> None:  # noqa: F811
    acme = make_tenant("acme")
    old_row(acme, "ten", 10)
    old_row(acme, "twenty", 20)
    settings.MCP_AUDIT_RETENTION_DAYS = 15

    call_command("prune_mcp_audit")

    assert [e.jti for e in McpAuditEvent.objects.all()] == ["ten"]


# ── 테넌트 HTTP ──────────────────────────────────────────────────────────────


def test_audit_http_api_same(engine: str, signer: Signer, write_tool: str) -> None:  # noqa: F811
    """MCP 쓰기가 남긴 행을 테넌트 HTTP가 같은 모양으로 읽는다 — 인증은 flow 쪽이라 엔진과 무관하다."""
    acme = make_tenant("acme")
    admin = member_of(acme, Membership.ROLE_ADMIN)
    call(mcp_token(signer, scope=SCOPES), write_tool, {"text": "via-mcp"})
    other = make_tenant("other")
    McpAuditEvent.objects.create(tenant=other, tool="update_flow", token_sub="x", client_id="c", jti="o", result_code="ok")
    client = Client()

    response = client.get(URL, **h(member_token(admin)))

    assert response.status_code == 200, response.content
    page = response.json()
    assert page["next_cursor"] is None
    assert [(e["tool"], e["arguments"], e["result_code"]) for e in page["items"]] == [(write_tool, {"text": "via-mcp"}, "ok")]
    assert page["items"][0]["user_sub"] == admin.user.sub


def test_audit_http_api_cursor_member_and_bad_cursor(engine: str) -> None:  # noqa: F811
    acme = make_tenant("acme")
    admin = make_membership(acme, "admin")
    for i in range(3):
        McpAuditEvent.objects.create(
            tenant=acme, user=admin.user, tool="update_flow", token_sub=admin.user.sub, client_id="c", jti=f"j{i}",
            arguments={"i": i}, result_code="ok",
        )
    member = make_membership(acme, "member")
    client = Client()

    first = client.get(URL, {"limit": 2}, **h(member_token(admin))).json()
    second = client.get(URL, {"limit": 2, "cursor": first["next_cursor"]}, **h(member_token(admin))).json()

    assert [e["jti"] for e in first["items"]] == ["j2", "j1"]
    assert [e["jti"] for e in second["items"]] == ["j0"]
    assert second["next_cursor"] is None
    assert client.get(URL, **h(member_token(member))).status_code == 403
    assert client.get(URL, {"cursor": "garbage"}, **h(member_token(admin))).status_code == 400
