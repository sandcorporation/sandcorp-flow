"""설정 권한(#162, ADR-0025): Provider 키·base_url·종류·모델과 웹훅 주소는 Admin 전용. 설정 화면 전체는 팀원 메뉴에 없어 Member 는 읽기·쓰기 모두 403(#611).

「값이 바뀔 때만」 검사한다 — 화면이 설정 전체를 되돌려 보내므로 같은 값(키는 가림 값 ********, 비어 있던 키의 빈 값)은 통과.
"""
from __future__ import annotations

import json

import pytest

MASK = "********"


def _get(client, token):
    return client.get("/api/tenant/config/", HTTP_AUTHORIZATION=f"Bearer {token}").json()


def _patch(client, token, body):
    return client.patch("/api/tenant/config/", data=json.dumps(body), content_type="application/json",
                        HTTP_AUTHORIZATION=f"Bearer {token}")


@pytest.fixture
def seeded(client, tenant_admin_token):
    """Admin이 키·웹훅을 심은 테넌트(type은 플랫폼 기본이라 외부 검증 호출 없음)."""
    res = _patch(client, tenant_admin_token, {
        "llm_api_key": "sk-seed-llm", "embed_api_key": "sk-seed-embed", "ocr_api_key": "sk-seed-ocr",
        "webhook_url": "https://hooks.example.com/a", "webhook_type": "slack",
    })
    assert res.status_code == 200, res.content


CHANGES = [
    ("llm_api_key", "sk-new"), ("embed_api_key", "sk-new"), ("ocr_api_key", "sk-new"),
    ("llm_base_url", "https://api.example.com/v1"), ("embed_base_url", "https://api.example.com/v1"),
    ("ocr_base_url", "https://api.example.com/v1"),
    ("llm_provider_type", "openai"), ("embed_provider_type", "openai"), ("ocr_provider_type", "openai"),
    ("model_id", "other-model"), ("extraction_model", "other-model"), ("embed_model", "other-embed"),
    ("embed_dim", 123), ("ocr_model", "other-ocr"),
    ("webhook_url", "https://hooks.example.com/b"), ("webhook_type", "generic"),
]


@pytest.mark.django_db
@pytest.mark.parametrize("field,value", CHANGES)
def test_member_cannot_change_provider_or_webhook_field(client, seeded, tenant_member_token, field, value):
    res = _patch(client, tenant_member_token, {field: value})
    assert res.status_code == 403, (field, res.content)


@pytest.mark.django_db
def test_member_cannot_read_or_save_the_settings_screen_at_all(client, seeded, tenant_member_token):
    """설정 화면은 팀원 메뉴에 없다 — 주소로 열어도 서버가 읽기·쓰기를 모두 403 으로 막는다(#611). 일반 설정은 MCP update_settings 로 한다."""
    assert client.get("/api/tenant/config/", HTTP_AUTHORIZATION=f"Bearer {tenant_member_token}").status_code == 403
    assert _patch(client, tenant_member_token, {"system_prompt": "p"}).status_code == 403
    assert _patch(client, tenant_member_token, {}).status_code == 403


@pytest.mark.django_db
def test_member_cannot_clear_stored_key_with_empty_string(client, seeded, tenant_member_token):
    assert _patch(client, tenant_member_token, {"llm_api_key": ""}).status_code == 403


@pytest.mark.django_db
def test_admin_edits_prompt_and_texts(client, seeded, tenant_admin_token):
    res = _patch(client, tenant_admin_token, {"system_prompt": "p", "welcome_message": "w", "agent_display_name": "a",
                                              "scope_description": "범위", "scope_refusal_message": "거절"})
    assert res.status_code == 200, res.content


@pytest.mark.django_db
def test_admin_changes_all(client, seeded, tenant_admin_token):
    res = _patch(client, tenant_admin_token, {
        "llm_api_key": "sk-new", "webhook_url": "https://hooks.example.com/b", "webhook_type": "generic",
        "model_id": "m2", "embed_dim": 321, "system_prompt": "x",
    })
    assert res.status_code == 200, res.content


@pytest.mark.django_db
def test_member_cannot_quick_setup_or_load_models(client, seeded, tenant_member_token):
    h = {"HTTP_AUTHORIZATION": f"Bearer {tenant_member_token}"}
    res = client.post("/api/tenant/providers/quick-setup", data=json.dumps({"api_key": "sk-x"}),
                      content_type="application/json", **h)
    assert res.status_code == 403
    # 가림 키로 저장된 키를 임의 base_url에 보내 보는 길(키 유출)도 막는다.
    res = client.post("/api/tenant/providers/models",
                      data=json.dumps({"kind": "llm", "type": "custom", "base_url": "https://evil.example.com/v1", "api_key": MASK}),
                      content_type="application/json", **h)
    assert res.status_code == 403
