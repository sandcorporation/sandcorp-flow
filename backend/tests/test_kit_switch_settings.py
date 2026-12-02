"""스위치 설정 검증(#428 리뷰) — `FLOW_MCP_TOKEN`·`FLOW_MCP_ENGINE`은 허용 값만 받는다.

환경변수가 아예 없으면 기본값(token `kit`, engine `legacy`), 있으면 허용 값(token `authkit`|`kit`, engine `legacy`|`kit`)만이고
빈 문자열·오타는 시작 때 `ImproperlyConfigured`다 — 조용히 옛 경로로 내려가지 않는다. `authkit` 롤백은 명시했을 때만 켜진다.
"""

from __future__ import annotations

import importlib

import pytest
from asgiref.sync import async_to_sync
from django.core.exceptions import ImproperlyConfigured
from django.test import RequestFactory

import config.settings.base as base_settings
from apps.mcp import views


@pytest.fixture
def load_settings(monkeypatch: pytest.MonkeyPatch):
    """환경변수를 주고 설정 모듈을 다시 읽는다. 끝나면 환경을 되돌려 다시 읽어 다른 시험에 새지 않게 한다."""

    def load(**env: str | None):
        for name in ("FLOW_MCP_TOKEN", "FLOW_MCP_ENGINE"):
            monkeypatch.delenv(name, raising=False)
        for name, value in env.items():
            if value is not None:
                monkeypatch.setenv(name, value)
        return importlib.reload(base_settings)

    yield load
    monkeypatch.undo()
    importlib.reload(base_settings)


def test_unset_means_defaults(load_settings) -> None:
    loaded = load_settings()

    assert (loaded.FLOW_MCP_TOKEN, loaded.FLOW_MCP_ENGINE) == ("kit", "legacy")


def test_explicit_authkit_is_the_rollback(load_settings) -> None:
    assert load_settings(FLOW_MCP_TOKEN="authkit").FLOW_MCP_TOKEN == "authkit"
    assert load_settings(FLOW_MCP_TOKEN="kit").FLOW_MCP_TOKEN == "kit"


@pytest.mark.parametrize("value", ["", " ", "Kit", "kitt", "legacy", "authkit "])
def test_token_switch_rejects_empty_and_typos(load_settings, value: str) -> None:
    with pytest.raises(ImproperlyConfigured, match="FLOW_MCP_TOKEN"):
        load_settings(FLOW_MCP_TOKEN=value)


def test_engine_switch_accepts_only_legacy_or_kit(load_settings) -> None:
    assert load_settings(FLOW_MCP_ENGINE="legacy").FLOW_MCP_ENGINE == "legacy"
    assert load_settings(FLOW_MCP_ENGINE="kit").FLOW_MCP_ENGINE == "kit"
    for value in ("", "Kit", "kitt", "authkit"):
        with pytest.raises(ImproperlyConfigured, match="FLOW_MCP_ENGINE"):
            load_settings(FLOW_MCP_ENGINE=value)


def test_view_refuses_an_unknown_token_switch(settings) -> None:
    """설정 모듈을 거치지 않고 값이 바뀌어도(시험·런타임 덮어쓰기) 뷰가 조용히 authkit 으로 내려가지 않는다."""
    settings.FLOW_MCP_TOKEN = "typo"
    request = RequestFactory().post("/mcp", data="{}", content_type="application/json")

    with pytest.raises(ImproperlyConfigured, match="FLOW_MCP_TOKEN"):
        async_to_sync(views._authenticate)(request)
