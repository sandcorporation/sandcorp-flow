"""F02(#430) — MCP `Origin` 허용 목록(D1). `FLOW_MCP_TOKEN`·엔진 스위치와 무관하게 늘 켜져 있다.

허용 목록은 `FLOW_MCP_ALLOWED_ORIGINS`(기본 `https://claude.ai`)이고 scheme 포함 정확한 값만 맞는다. `Origin`이 없는 요청(서버 커넥터)은 통과한다.
외부 경계(JWKS·시계)만 대역이고 검증기·뷰는 실제 객체다.
"""

from __future__ import annotations

import pytest
from django.test import override_settings

import config.settings.base as base_settings
from mcp_helpers import clock, flow_validator, mcp_token, post, rpc, signer  # noqa: F401 — 픽스처

ALLOWED = "https://claude.ai"


def _list(token: str | None, origin: str | None):
    headers = {"Origin": origin} if origin is not None else None
    return post(rpc("tools/list"), token, headers=headers)


@pytest.mark.django_db
def test_disallowed_origin_403(signer) -> None:  # noqa: F811
    response = _list(mcp_token(signer), "https://evil.example")

    assert response.status_code == 403
    body = response.json()
    assert body["error"] == "origin_forbidden"
    assert isinstance(body["message"], str) and body["message"]
    assert body["fields"] == {}


@pytest.mark.django_db
def test_origin_absent_passes(signer) -> None:  # noqa: F811
    response = _list(mcp_token(signer), None)

    assert response.status_code == 200
    assert response.json()["result"]["tools"]


@pytest.mark.django_db
def test_allowed_origin_exact_passes(signer) -> None:  # noqa: F811
    response = _list(mcp_token(signer), ALLOWED)

    assert response.status_code == 200
    assert response.json()["result"]["tools"]


@pytest.mark.django_db
@pytest.mark.parametrize("origin", ["http://claude.ai", "https://claude.ai/", "https://claude.ai:443", "https://CLAUDE.AI", "null", ""])
def test_scheme_mismatch_rejected(signer, origin: str) -> None:  # noqa: F811
    """정확한 문자열만 맞는다 — scheme·끝 `/`·포트·대소문자·`null`·빈 값은 모두 거절."""
    response = _list(mcp_token(signer), origin)

    assert response.status_code == 403
    assert response.json()["error"] == "origin_forbidden"


@pytest.mark.django_db
def test_origin_checked_before_auth() -> None:
    """토큰이 없어도 허용 밖 Origin이면 401이 아니라 403이 먼저다."""
    assert _list(None, "https://evil.example").status_code == 403
    assert _list(None, ALLOWED).status_code == 401  # 허용 Origin이면 인증 단계로 간다


@pytest.mark.django_db
def test_non_post_still_405_before_origin() -> None:
    """메서드 검사가 Origin 검사보다 앞이다."""
    from django.test import Client

    assert Client().get("/mcp", headers={"Origin": "https://evil.example"}).status_code == 405


@pytest.mark.django_db
def test_origin_list_follows_setting(signer) -> None:  # noqa: F811
    """허용 목록은 설정 `FLOW_MCP_ALLOWED_ORIGINS`에서 오고(키트 `SANDCORP_KIT["MCP"]["ALLOWED_ORIGINS"]`), 여러 개도 된다."""
    kit = {**base_settings.SANDCORP_KIT, "MCP": {**base_settings.SANDCORP_KIT["MCP"], "ALLOWED_ORIGINS": [ALLOWED, "https://app.example.com"]}}
    with override_settings(SANDCORP_KIT=kit):
        assert _list(mcp_token(signer), "https://app.example.com").status_code == 200
        assert _list(mcp_token(signer), "https://other.example.com").status_code == 403


def test_env_list_parsed(monkeypatch: pytest.MonkeyPatch) -> None:
    name = "FLOW_TEST_ORIGINS"
    monkeypatch.delenv(name, raising=False)
    assert base_settings.env_list(name, [ALLOWED]) == [ALLOWED]  # 없으면 기본값

    monkeypatch.setenv(name, " https://a.example , https://b.example,,")
    assert base_settings.env_list(name, [ALLOWED]) == ["https://a.example", "https://b.example"]

    monkeypatch.setenv(name, "")
    assert base_settings.env_list(name, [ALLOWED]) == []  # 빈 값은 「아무것도 허용 안 함」 — 기본값으로 되돌리지 않는다


def test_default_allowed_origins_is_claude_ai() -> None:
    assert base_settings.FLOW_MCP_ALLOWED_ORIGINS == [ALLOWED]
