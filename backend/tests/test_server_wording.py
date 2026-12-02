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
def test_flow_not_ready_is_korean_and_carries_a_code(tenant_with_key):
    """위젯은 code 로 「준비 중」을 가르고(#529), detail 은 한국어다."""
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
    assert resp.json() == {"detail": "아직 준비 중인 상담입니다.", "code": "flow_not_ready"}


@pytest.mark.django_db
def test_new_tenant_default_instruction_is_korean():
    import secrets

    from apps.tenants.models import Tenant, TenantConfig

    tenant = Tenant.objects.create_with_key(name="새 가게", raw_key=secrets.token_urlsafe(16))
    config = TenantConfig.objects.get(tenant=tenant)

    assert HANGUL.search(config.system_prompt)
    assert "You are" not in config.system_prompt


# ── #594: 관리자에게 보이는 서버 문구 ─────────────────────────────────────────────────


def test_admin_visible_server_messages_do_not_say_provider():
    from apps.rag.ocr import OCR_NOT_CONFIGURED_MESSAGE

    assert "Provider" not in OCR_NOT_CONFIGURED_MESSAGE
    assert "이미지 읽기 공급자" in OCR_NOT_CONFIGURED_MESSAGE


def test_unset_ai_model_supplier_is_reported_in_korean_without_provider(settings):
    from types import SimpleNamespace

    from apps.agent.providers import _provider_from_config

    settings.PLATFORM_DEFAULT_PROVIDERS_ENABLED = False
    with pytest.raises(ValueError) as caught:
        _provider_from_config(SimpleNamespace(llm_provider_type=""), "model-x")

    assert "Provider" not in str(caught.value) and "AI 모델 공급자" in str(caught.value)


def test_allowed_domain_and_slug_messages_share_one_polite_register():
    from apps.core.safe_http import normalize_allow_pattern
    from apps.tenants.onboarding import REJECT_MESSAGES

    with pytest.raises(ValueError) as caught:
        normalize_allow_pattern("https://not a host")
    assert str(caught.value).startswith("허용 도메인 형식이 아닙니다")
    assert REJECT_MESSAGES["slug_taken"] == "이미 사용 중인 주소입니다."
    for message in REJECT_MESSAGES.values():
        assert not message.rstrip(".").endswith(("예요", "어요", "아요", "해요")), message
