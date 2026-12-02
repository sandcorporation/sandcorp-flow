"""서버가 사용자에게 내보내는 문구(#491) — 공개 위젯 API 오류는 한국어, 새 조직 기본 지시문도 한국어, MCP 설명은 필요 스코프를 알린다.

429 대기 시간은 ``test_retry_after.py``, 빠른 시작 연결 실패 502 는 ``test_provider_models.py``, MCP 설명은 ``test_mcp_tool_descriptions.py``.
"""
from __future__ import annotations

import re
import uuid

import pytest

HANGUL = re.compile(r"[가-힣]")


@pytest.mark.django_db
def test_public_chat_session_not_found_is_korean_with_code(client):
    resp = client.post(
        "/api/chat/message", {"session_id": str(uuid.uuid4()), "content": "안녕"}, content_type="application/json"
    )

    assert resp.status_code == 404
    body = resp.json()
    assert HANGUL.search(body["detail"]) and body["code"] == "session_not_found"


@pytest.mark.django_db
def test_public_chat_malformed_session_id_is_the_same_korean_answer(client):
    resp = client.post("/api/chat/message", {"session_id": "nope", "content": "안녕"}, content_type="application/json")

    assert resp.status_code == 404 and HANGUL.search(resp.json()["detail"])


@pytest.mark.django_db
def test_public_widget_resolve_404_is_korean(client):
    resp = client.get("/api/chat/resolve", {"slug": "no-such-shop-slug"})

    assert resp.status_code == 404
    assert HANGUL.search(resp.json()["detail"]) and resp.json()["code"] == "widget_not_found"


@pytest.mark.django_db
def test_flow_not_ready_keeps_the_contract_string_and_adds_a_code(tenant_with_key):
    """위젯이 이 글자로 「준비 중」을 가른다 — 한국어로 바꾸기 전에 코드가 먼저 실린다."""
    from django.test import Client

    from apps.chat.models import ChatSession
    from apps.flows import services
    from apps.flows.models import Flow

    tenant, _ = tenant_with_key
    flow = Flow.default_for(tenant.id)
    if flow is None:
        flow = services.create_flow(tenant.id, "상담")
    flow.deployed_version = None
    flow.save(update_fields=["deployed_version"])
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-491", flow_id=flow.id)

    resp = Client().post(
        "/api/chat/message", {"session_id": str(session.id), "content": "안녕"}, content_type="application/json"
    )

    assert resp.status_code == 403
    assert resp.json() == {"detail": "Flow not ready", "code": "flow_not_ready"}


@pytest.mark.django_db
def test_new_tenant_default_instruction_is_korean():
    import secrets

    from apps.tenants.models import Tenant, TenantConfig

    tenant = Tenant.objects.create_with_key(name="새 가게", raw_key=secrets.token_urlsafe(16))
    config = TenantConfig.objects.get(tenant=tenant)

    assert HANGUL.search(config.system_prompt)
    assert "You are" not in config.system_prompt
