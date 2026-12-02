"""F06(#434) — 읽기 도구 실행. 읽기 도구 전부가 키트 엔진에서 성공·거절·테넌트 판정·비밀 가림·감사 없음 규칙대로 돈다.

외부 경계는 JWKS·시계만 대역이다. DB·그래프 저장소는 실제 객체다.
"""

from __future__ import annotations

import json
import re
import secrets as pysecrets
import uuid
from datetime import date

import pytest

from apps.chat.models import ChatMessage, ChatSession
from apps.flows.models import DecisionTrace
from apps.mcp import registry
from apps.mcp.models import McpAuditEvent
from apps.memory.models import VisitorMemory
from apps.rag.graph_store import GraphStore
from apps.rag.models import Document
from apps.tenants import tenant_secrets
from apps.tenants.members import create_invite
from apps.tenants.models import Membership, Tenant
from apps.usage.models import TokenUsage
from authkit_fakes import Signer
from mcp_helpers import (  # noqa: F401 — clock·signer·flow_validator는 픽스처
    error_code,
    call,
    clock,
    flow_validator,
    make_tenant,
    mcp_token,
    member_of,
    signer,
    tool_text,
)
from sandcorp_kit.audit.models import AuditEvent
from tests.utils import make_membership

pytestmark = pytest.mark.django_db

OPS = [
    {"op": "upsert_node", "id": "start", "kind": "start", "code": "N-01"},
    {"op": "upsert_node", "id": "answer", "kind": "ai_answer", "code": "N-02"},
    {"op": "connect", "from": "start", "to": "answer"},
]

# 심어 두는 값 — 어느 엔진의 어느 읽기 도구 응답에도 나오면 안 된다.
LLM_KEY = "sk-LEAK-llm-key-0001"
LLM_BASE = "https://llm-leak.internal.example/v1"
WEBHOOK = "https://hooks.leak.example/services/T000/B000/XXXXLEAK"
SECRET_VALUE = "super-secret-value-LEAK-0004"
TENANT_KEY = "tenant-key-LEAK-" + pysecrets.token_hex(8)


class World:
    """읽기 도구가 보여 줄 데이터가 다 있는 테넌트 하나(+ 보이면 안 되는 남의 테넌트)."""

    def __init__(self, signer: Signer) -> None:
        self.tenant = Tenant.objects.create_with_key(name="acme corp", raw_key=TENANT_KEY)
        self.tenant.slug = "acme"
        self.tenant.save(update_fields=["slug"])
        member_of(self.tenant, Membership.ROLE_ADMIN)
        self.token = mcp_token(signer, scope="flow.read flow.write flow.deploy flow.admin")
        self.read_token = mcp_token(signer, scope="flow.read")
        tenant = self.tenant

        config = tenant.config
        config.llm_provider_type, config.llm_base_url, config.llm_api_key = "openai", LLM_BASE, LLM_KEY
        config.webhook_url, config.webhook_type = WEBHOOK, "slack"
        config.deploy_requires_approval = True
        config.save()
        tenant_secrets.set_secret(tenant.id, "CRM_TOKEN", SECRET_VALUE)
        tenant_secrets.add_domain(tenant.id, "api.crm.example.com")
        _, self.raw_invite = create_invite(tenant, Membership.ROLE_MEMBER)
        make_membership(tenant, Membership.ROLE_MEMBER, name="김멤버", email="kim@example.com")

        self.flow_id = self.ok(call(self.token, "create_flow", {"name": "상담"}))["id"]
        self.ok(call(self.token, "update_flow", {"flow_id": self.flow_id, "ops": OPS}))
        self.ok(call(self.token, "save_version", {"flow_id": self.flow_id}))
        from apps.flows import services

        services.submit_deploy(tenant.id, self.flow_id, 1)

        Document.objects.create(tenant_id=tenant.id, name="환불 규정.pdf", mime_type="application/pdf", status="ready")
        Document.objects.create(tenant_id=tenant.id, name="깨진.pdf", mime_type="application/pdf", status="failed", error_message="추출 실패")
        graph = GraphStore(str(tenant.id))
        graph.upsert_mention("m1", "환불정책", "policy", "구매 후 7일 이내 환불 가능")
        graph.upsert_mention("m2", "배송", "topic", "영업일 기준 2일")
        graph.upsert_mention_relation("m1", "m2", "환불 시 배송비는 고객 부담")

        self.session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="alice")
        ChatMessage.objects.create(session=self.session, role="user", content="환불 되나요?")
        ChatMessage.objects.create(session=self.session, role="assistant", content="7일 이내면 됩니다.")
        DecisionTrace.objects.create(
            tenant_id=tenant.id, session=self.session, entries=[{"node_id": "answer", "kind": "ai_answer"}], input_tokens=3
        )
        VisitorMemory.objects.create(tenant_id=tenant.id, visitor_id="alice", key="이름", value="앨리스")
        TokenUsage.objects.create(
            tenant_id=tenant.id, call_type="chat", model="gpt-x", date=date.today(), input_tokens=10, output_tokens=5, total_tokens=15, request_count=1
        )
        McpAuditEvent.objects.create(tenant=tenant, tool="create_flow", token_sub="x", client_id="c", jti="j", result_code="ok")

        other = make_tenant("other")
        Document.objects.create(tenant_id=other.id, name="남의 문서", mime_type="text/plain")
        ChatSession.objects.create(tenant_id=other.id, visitor_id="eve")

    @staticmethod
    def ok(body: dict) -> dict:
        result = body["result"]
        assert not result.get("isError"), tool_text(body)
        return result["structuredContent"]

    def planted(self) -> list[str]:
        return [LLM_KEY, LLM_BASE, WEBHOOK, SECRET_VALUE, TENANT_KEY, self.raw_invite, self.tenant.tenant_key_hash, "llm-leak.internal", "hooks.leak.example"]

    def args(self) -> dict[str, dict[str, object]]:
        """읽기 도구마다 부를 인자 — 도구가 늘면 `test_every_read_tool_is_covered`가 여기 칸을 요구한다."""
        return {
            "list_tenants": {},
            "list_flows": {},
            "get_flow": {"flow_id": self.flow_id},
            "get_flow_schema": {},
            "list_documents": {},
            "search_knowledge": {"query": "환불정책"},
            "list_sessions": {},
            "get_session": {"session_id": str(self.session.id)},
            "get_session_trace": {"session_id": str(self.session.id)},
            "get_settings": {},
            "list_members": {},
            "list_invites": {},
            "list_secrets": {},
            "list_allowed_domains": {},
            "get_usage": {"days": 7},
            "list_deploy_requests": {},
            "list_visitors": {},
            "get_visitor_memory": {"visitor_id": "alice"},
            "list_audit_events": {},
        }


@pytest.fixture
def world(signer: Signer) -> World:  # noqa: F811
    return World(signer)


def new_sub() -> str:
    """멤버 sub 모양(`m_` + ULID 26자 — 첫 글자는 0~7)."""
    return "m_0" + uuid.uuid4().hex[:25].upper()


def read_tool_names() -> list[str]:
    return sorted(t.name for t in registry.all_tools() if not t.writes and not t.name.startswith("test_"))


def assert_tool_error(body: dict, what: str) -> str:
    """도구 오류 — `content`의 `코드: 문구`와 `structuredContent`(키트 `tool_result`)가 같은 코드를 말한다. 코드를 돌려준다."""
    result = body["result"]
    assert result["isError"] is True, what
    text = result["content"][0]["text"]
    code = result["structuredContent"]["error"]
    # 사람이 읽는 글에는 코드 접두가 없다 — 코드는 structuredContent.error 에만(#594)
    assert result["structuredContent"] == {"error": code, "message": text, "fields": {}}, what
    assert not text.startswith(f"{code}:") and re.search(r"[가-힣]", text), what
    return code


# ── 읽기 도구 전부 ────────────────────────────────────────────────────────────


def test_every_read_tool_is_covered(world: World) -> None:
    assert sorted(world.args()) == read_tool_names()


@pytest.mark.parametrize("tool", read_tool_names())
def test_read_tool_succeeds_with_data(tool: str, world: World) -> None:
    """성공 응답이고 `content`는 `structuredContent`의 JSON 이다. 목록 도구는 심은 행이 하나 이상 있다(빈 응답끼리 통과하지 않게)."""
    body = call(world.token, tool, world.args()[tool])

    assert not body["result"].get("isError"), tool_text(body)
    structured = world.ok(body)
    assert json.loads(body["result"]["content"][0]["text"]) == structured, tool
    assert structured, tool
    empty_ok = {"get_flow_schema"}  # 스키마 도구는 목록이 아니다
    if tool not in empty_ok and tool != "get_flow":
        assert any(value not in (None, [], {}, "", 0) for value in structured.values()), (tool, structured)


# ── 테넌트 인자·멤버십(S11·S12) ────────────────────────────────────────────────


def test_tenant_arg_resolution(world: World) -> None:
    """S12 — 멤버십이 둘이면 `tenant`가 필요하고, 남의 테넌트는 거절, 고르면 그 테넌트의 데이터가 나온다."""
    member_of(make_tenant("beta"), Membership.ROLE_MEMBER)
    make_tenant("stranger")  # 멤버십 없음
    token = world.read_token

    assert error_code(call(token, "list_flows")) == "tenant_required"
    assert error_code(call(token, "list_flows", {"tenant": "stranger"})) == "tenant_not_found"
    assert error_code(call(token, "list_flows", {"tenant": "nope"})) == "tenant_not_found"
    assert world.ok(call(token, "list_flows", {"tenant": "beta"}))["flows"] == []
    assert [f["name"] for f in world.ok(call(token, "list_flows", {"tenant": "acme"}))["flows"]] == ["상담"]
    assert world.ok(call(token, "list_documents", {"tenant": "acme"}))
    assert world.ok(call(token, "list_sessions", {"tenant": "beta"})) is not None


def test_no_membership(world: World, signer: Signer) -> None:  # noqa: F811
    """S11 — 멤버십이 없거나 꺼진 호출자는 모든 테넌트 도구에서 `no_membership`. 토큰은 그대로 유효하다."""
    stranger = mcp_token(signer, sub=new_sub(), scope="flow.read")
    tenant_tools = {t.name for t in registry.all_tools() if "tenant" in t.args_model.model_fields}
    for tool, arguments in world.args().items():
        if tool not in tenant_tools:
            continue
        body = call(stranger, tool, arguments)
        assert assert_tool_error(body, tool) == "no_membership", tool

    Membership.objects.filter(tenant=world.tenant).update(is_active=False)
    for tool in ("list_flows", "get_settings", "list_members"):
        assert assert_tool_error(call(world.read_token, tool, world.args()[tool]), tool) == "no_membership", tool

    assert world.ok(call(stranger, "list_tenants")) == {"tenants": []}


def test_permission_refusals(world: World, signer: Signer) -> None:  # noqa: F811
    """일반 멤버가 관리자 읽기 도구(`list_invites`·`list_deploy_requests`·`list_audit_events`)를 부르면 `admin_required`."""
    plain_sub = new_sub()
    member_token = mcp_token(signer, sub=plain_sub, scope="flow.read")
    member_of(world.tenant, Membership.ROLE_MEMBER, sub=plain_sub)
    refused = [t.name for t in registry.all_tools() if not t.writes and t.permission is not None]
    assert refused, "권한 도구가 없다"

    for tool in refused:
        arguments = {**world.args()[tool], "tenant": "acme"}
        assert assert_tool_error(call(member_token, tool, arguments), tool) == "admin_required", tool


def test_tool_error_shape(world: World) -> None:
    """도구 오류(없는 흐름·세션·잘못된 커서)는 `isError` 결과이고 구조가 같다."""
    for tool, arguments in [
        ("get_flow", {"flow_id": "00000000-0000-0000-0000-000000000000"}),
        ("get_session", {"session_id": "nope"}),
        ("get_session_trace", {"session_id": "nope"}),
        ("list_members", {"cursor": "garbage"}),
        ("list_audit_events", {"cursor": "garbage"}),
    ]:
        assert_tool_error(call(world.token, tool, arguments), tool)


# ── 비밀·감사 ──────────────────────────────────────────────────────────────────


def test_secret_values_never_in_output(world: World) -> None:
    """심어 둔 키·주소·비밀 값·초대 토큰이 어느 읽기 도구 응답에도 없다(성공·오류 모두)."""
    for tool, arguments in world.args().items():
        body = call(world.token, tool, arguments)
        text = json.dumps(body, ensure_ascii=False)
        for value in world.planted():
            assert value not in text, (tool, value)


def test_read_tools_write_no_audit_rows(world: World) -> None:
    """읽기 도구는 성공이든 도구 오류든 flow `McpAuditEvent`도 키트 `kit_audit` 행(CHANGE `mcp.tool.called`)도 남기지 않는다."""
    flow_before = McpAuditEvent.objects.count()
    kit_before = AuditEvent.objects.count()

    for tool, arguments in world.args().items():
        assert not call(world.token, tool, arguments)["result"].get("isError"), tool
    for tool in ("get_flow", "get_session", "list_members"):
        bad = {"get_flow": {"flow_id": "nope"}, "get_session": {"session_id": "nope"}, "list_members": {"cursor": "garbage"}}[tool]
        assert call(world.token, tool, bad)["result"]["isError"] is True, tool

    assert McpAuditEvent.objects.count() == flow_before
    assert AuditEvent.objects.count() == kit_before
    assert not AuditEvent.objects.filter(kind=AuditEvent.Kind.CHANGE).exists()


def test_member_user_row_untouched_by_read(world: World) -> None:
    """읽기 호출이 flow `User`·`Membership`을 만들거나 바꾸지 않는다(멤버십은 호출마다 읽기만 한다)."""
    from apps.tenants.models import User

    before = (User.objects.count(), Membership.objects.count(), list(Membership.objects.values_list("id", "role", "is_active")))
    for tool, arguments in world.args().items():
        call(world.token, tool, arguments)

    assert (User.objects.count(), Membership.objects.count(), list(Membership.objects.values_list("id", "role", "is_active"))) == before
