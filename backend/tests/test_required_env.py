"""인증·계정 주소 설정은 기본값이 없고, 운영 부팅은 빠진 필수 변수를 이름으로 알리며 멈춘다(#465)."""
from __future__ import annotations

import importlib
import runpy
import sys
from pathlib import Path

import pytest
from django.core.exceptions import ImproperlyConfigured

from config.settings.required import REQUIRED_ENV, check_required_env, missing_required_env

BASE = Path(__file__).resolve().parent.parent / "config" / "settings" / "base.py"
SECRET = "https://secret-value.invalid/should-not-leak"


def test_required_names_are_the_four_auth_addresses():
    assert REQUIRED_ENV == ("AUTH_ISSUER", "AUTH_RESOURCE", "AUTH_MCP_RESOURCE", "AUTH_REDIRECT_URI")


def test_missing_names_include_unset_blank_and_whitespace_values():
    env = {"AUTH_ISSUER": SECRET, "AUTH_RESOURCE": "", "AUTH_MCP_RESOURCE": "   "}

    assert missing_required_env(env) == ["AUTH_RESOURCE", "AUTH_MCP_RESOURCE", "AUTH_REDIRECT_URI"]
    assert missing_required_env({n: "https://x.invalid" for n in REQUIRED_ENV}) == []


def test_check_raises_naming_every_missing_variable_but_no_value():
    with pytest.raises(ImproperlyConfigured) as raised:
        check_required_env({"AUTH_ISSUER": SECRET})

    message = str(raised.value)
    assert all(name in message for name in ("AUTH_RESOURCE", "AUTH_MCP_RESOURCE", "AUTH_REDIRECT_URI"))
    assert "AUTH_ISSUER" not in message  # 있는 것은 적지 않는다
    assert SECRET not in message  # 값은 로그에 찍지 않는다


def test_base_settings_have_no_built_in_auth_addresses(monkeypatch):
    """환경 변수가 없으면 비어 있다 — 어느 환경의 주소도 몰래 쓰지 않는다."""
    for name in (*REQUIRED_ENV, "AUTH_JWKS_URL", "AUTH_AUTHORIZE_URL", "AUTH_TOKEN_URL"):
        monkeypatch.delenv(name, raising=False)

    values = runpy.run_path(str(BASE))

    assert [values[name] for name in REQUIRED_ENV] == ["", "", "", ""]


@pytest.fixture
def fresh_prod_import():
    """base·prod 설정을 처음 읽는 것처럼 불러 본다(끝나면 원래 모듈을 되돌린다)."""
    names = ("config.settings.base", "config.settings.prod")
    saved = {name: sys.modules.get(name) for name in names}

    def load():
        for name in names:
            sys.modules.pop(name, None)
        return importlib.import_module("config.settings.prod")

    yield load
    for name, module in saved.items():
        sys.modules.pop(name, None)
        if module is not None:
            sys.modules[name] = module


def test_prod_boot_stops_when_a_required_variable_is_missing(monkeypatch, fresh_prod_import):
    monkeypatch.delenv("AUTH_MCP_RESOURCE", raising=False)
    monkeypatch.setenv("AUTH_REDIRECT_URI", "")

    with pytest.raises(ImproperlyConfigured, match="AUTH_MCP_RESOURCE.*AUTH_REDIRECT_URI"):
        fresh_prod_import()


def test_prod_boots_when_every_required_variable_is_set(monkeypatch, fresh_prod_import):
    for name in REQUIRED_ENV:
        monkeypatch.setenv(name, f"https://{name.lower().replace('_', '-')}.invalid")

    prod = fresh_prod_import()

    assert prod.AUTH_ISSUER == "https://auth-issuer.invalid"
    assert prod.AUTH_JWKS_URL == "https://auth-issuer.invalid/.well-known/jwks.json"  # 발급자에서 나온다
    assert prod.AUTH_REDIRECT_URI == "https://auth-redirect-uri.invalid"


def test_dev_settings_fill_the_values_the_test_doubles_sign_with():
    """개발·시험은 환경 변수 없이도 뜬다 — 시험 대역(sandcorp_authkit.testing)이 서명하는 고정 값."""
    from django.conf import settings

    assert settings.AUTH_ISSUER and settings.AUTH_RESOURCE and settings.AUTH_MCP_RESOURCE and settings.AUTH_REDIRECT_URI
