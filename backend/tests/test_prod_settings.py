"""prod 설정: HTTPS 강제는 NPM 몫이라 앱은 리디렉션하지 않는다(#254)."""
import importlib

from django.conf import settings


def test_prod_설정을_불러와도_오류가_없고_ssl_리디렉션이_없다():
    prod = importlib.import_module("config.settings.prod")

    assert not getattr(prod, "SECURE_SSL_REDIRECT", False)
    assert not hasattr(prod, "SECURE_REDIRECT_EXEMPT")
    assert prod.SECURE_PROXY_SSL_HEADER == ("HTTP_X_FORWARDED_PROTO", "https")
    assert "127.0.0.1" in prod.ALLOWED_HOSTS


def test_SecurityMiddleware를_켜지_않는다():
    assert "django.middleware.security.SecurityMiddleware" not in settings.MIDDLEWARE


# ── #696: DB statement_timeout — 운영 웹·워커 쿼리는 걸고, 관리 명령(migrate)은 건다 풀어 둔다 ──

def _load_prod(monkeypatch, **env):
    import sys

    for k in ("DB_STATEMENT_TIMEOUT_MS",):
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    sys.modules.pop("config.settings.prod", None)
    return importlib.import_module("config.settings.prod")


def test_prod_DB는_기본_30초_statement_timeout을_건다(monkeypatch):
    prod = _load_prod(monkeypatch)

    assert prod.DATABASES["default"]["OPTIONS"]["options"] == "-c statement_timeout=30000"


def test_statement_timeout은_환경변수로_바꾸고_0이면_끈다(monkeypatch):
    assert _load_prod(monkeypatch, DB_STATEMENT_TIMEOUT_MS="5000").DATABASES["default"]["OPTIONS"]["options"] == "-c statement_timeout=5000"
    assert "options" not in _load_prod(monkeypatch, DB_STATEMENT_TIMEOUT_MS="0").DATABASES["default"].get("OPTIONS", {})


def test_prod_설정이_공용_base_DATABASES를_바꾸지_않는다(monkeypatch):
    from config.settings import base

    _load_prod(monkeypatch)

    assert "options" not in base.DATABASES["default"].get("OPTIONS", {})


def test_manage_py는_statement_timeout을_끈다(monkeypatch):
    """migrate·긴 관리 명령은 이 값에 걸리지 않는다 — manage.py 가 기본을 0 으로 둔다(운영자가 환경변수로 덮을 수 있다)."""
    import runpy
    from pathlib import Path

    monkeypatch.delenv("DB_STATEMENT_TIMEOUT_MS", raising=False)
    monkeypatch.setattr("django.core.management.execute_from_command_line", lambda argv: None)
    import os

    runpy.run_path(str(Path(__file__).resolve().parent.parent / "manage.py"), run_name="__main__")
    assert os.environ["DB_STATEMENT_TIMEOUT_MS"] == "0"
    monkeypatch.delenv("DB_STATEMENT_TIMEOUT_MS", raising=False)
