"""F01(#429) — sandcorp-kit 설치·설정 뼈대. 단계 A는 flow 요청 동작 변화가 0이다.

키트 앱(`kit_core`·`kit_audit`·`kit_auth`·`kit_mcp`)이 뜨고, 시스템 검사가 깨끗하고, 마이그레이션이 적용되고, flow 요청이
키트 표에 행을 만들지 않는 것을 본다. 내부 모듈은 mock 하지 않는다 — 실제 설정·DB·마이그레이션·뷰.
"""

from __future__ import annotations

import importlib
from types import SimpleNamespace

import pytest
from django.apps import apps
from django.conf import settings
from django.core import mail
from django.core.checks import run_checks
from django.core.management import call_command
from django.db import connection, migrations
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, override_settings

import config.settings.base as base_settings
from apps.tenants.members import owner_operator
from apps.tenants.models import Operator
from authkit_fakes import (
    AUTHORIZE_URL,
    CLIENT_ID,
    CLIENT_SECRET,
    FLOW,
    OWNER,
    REDIRECT_URI,
    TOKEN_URL,
    flow_auth_server,
)
from mcp_helpers import clock, flow_validator, mcp_token, owner_token, post, rpc, signer  # noqa: F401 — 픽스처
from sandcorp_kit.audit.models import AuditEvent
from sandcorp_kit.auth import tokens as kit_tokens
from sandcorp_kit.core.mail import GUARDED_BACKEND, GuardedBackend, inner_backend_path
from sandcorp_kit.core.models import OpsSettings
from sandcorp_kit.mcp import conf as mcp_conf

ALLOWED_WARNINGS = {"kit_auth.W001", "kit_auth.W002", "kit_auth.W003", "kit_auth.W004", "kit_auth.W005"}


def _kit_models() -> list[type]:
    return [model for config in apps.get_app_configs() if config.label.startswith("kit_") for model in config.get_models()]


def _snapshot() -> dict[str, object]:
    counts = {model._meta.label: model._base_manager.count() for model in _kit_models()}
    ops = sorted((row.scope_key, row.values, row.version) for row in OpsSettings._base_manager.all())
    return {"counts": counts, "ops": ops}


@pytest.fixture
def module_mailers():
    """Django 6.1 `setup_test_environment`는 시험 동안 `MAILERS`를 locmem으로 바꾼다 — 설정 모듈의 값으로 되돌려 놓는다."""
    with override_settings(MAILERS=base_settings.MAILERS):
        yield


def test_kit_apps_ready(module_mailers) -> None:
    labels = {config.label for config in apps.get_app_configs()}
    assert {"kit_core", "kit_audit", "kit_perm", "kit_auth", "kit_mcp", "kit_usage"} <= labels

    found = run_checks()

    assert [m for m in found if m.is_serious()] == []
    assert not any(m.id == "kit_core.E141" for m in found)
    assert {m.id for m in found if m.id and m.id.startswith("kit_")} <= ALLOWED_WARNINGS


def test_mail_guard_configured(module_mailers) -> None:
    assert settings.MAILERS["default"]["BACKEND"] == GUARDED_BACKEND
    assert inner_backend_path() != GUARDED_BACKEND
    assert inner_backend_path() == "django.core.mail.backends.smtp.EmailBackend"

    kit = {**settings.SANDCORP_KIT, "EMAIL_BACKEND": "django.core.mail.backends.locmem.EmailBackend"}
    with override_settings(SANDCORP_KIT=kit):
        assert isinstance(mail.mailers.create_connection("default"), GuardedBackend)
        mail.send_mail("제목", "본문", "from@example.com", ["to@example.com"])

    assert [m.subject for m in mail.outbox] == ["제목"]


@pytest.mark.django_db
def test_kit_apps_migrate() -> None:
    executor = MigrationExecutor(connection)
    targets = [key for key in executor.loader.graph.leaf_nodes() if key[0].startswith("kit_")]
    assert {app for app, _ in targets} >= {"kit_core", "kit_audit", "kit_perm", "kit_auth", "kit_mcp", "kit_usage"}
    assert executor.migration_plan(targets) == []  # 전부 적용됨

    call_command("makemigrations", "--check", "--dry-run", verbosity=0)  # 모델과 마이그레이션이 같다


def test_trusted_issuer_config_reads() -> None:
    issuers = kit_tokens.trusted_issuers()

    assert len(issuers) == 1
    [issuer] = issuers
    assert issuer.iss == settings.AUTH_ISSUER
    assert issuer.jwks_uri == settings.AUTH_JWKS_URL
    assert issuer.audience == settings.AUTH_MCP_RESOURCE
    assert issuer.algorithms == ("EdDSA",)
    assert issuer.typ == ("jwt",)


def test_mcp_resource_config_reads() -> None:
    assert mcp_conf.resource() == settings.AUTH_MCP_RESOURCE
    assert mcp_conf.server_info() == {"name": "sandcorp-flow", "version": "0.1.0"}


@pytest.mark.django_db
def test_operator_save_unaffected() -> None:
    before = _snapshot()

    operator = owner_operator("https://auth.sandcorp.co.kr", "owner-sub")
    operator.set_unusable_password()
    operator.save()

    assert not operator.has_usable_password()
    assert _snapshot() == before


@pytest.mark.django_db
def test_kit_tables_unchanged_by_flow_smoke(signer, clock, settings, monkeypatch) -> None:  # noqa: F811
    """실제 로그인(시작 → 가짜 IdP 승인 → 콜백)부터 refresh·Operator API·MCP 호출(거부·스코프 부족 포함)까지 키트 표가 그대로다."""
    settings.AUTH_CLIENT_ID = CLIENT_ID
    settings.AUTH_CLIENT_SECRET = CLIENT_SECRET
    settings.AUTH_REDIRECT_URI = REDIRECT_URI
    settings.AUTH_AUTHORIZE_URL = AUTHORIZE_URL
    settings.AUTH_TOKEN_URL = TOKEN_URL
    settings.AUTH_RESOURCE = FLOW
    server = flow_auth_server(monkeypatch, signer.jwks, clock)
    before = _snapshot()

    # 소유자 로그인: 첫 로그인 콜백이 flow User·Operator·세션을 만든다
    client = Client()
    started = client.get("/api/auth/authorize")
    assert started.status_code == 302
    callback = client.get("/api/auth/callback", server.approve(started["Location"]))
    assert callback.status_code == 302 and "login_error" not in callback["Location"]
    assert callback.cookies["op_refresh"].value
    assert Operator.objects.filter(user__sub=OWNER).exists()

    refreshed = client.post("/api/operator/auth/refresh")
    assert refreshed.status_code == 200
    access = refreshed.json()["access_token"]
    assert Client().get("/api/operator/tenants/", HTTP_AUTHORIZATION=f"Bearer {access}").status_code == 200

    # MCP: 정상 호출·토큰 거부·스코프 부족
    assert post(rpc("tools/list"), mcp_token(signer)).status_code == 200
    assert post(rpc("tools/list"), "not-a-token").status_code == 401
    assert post(rpc("tools/list"), None).status_code == 401
    assert post(rpc("tools/list"), owner_token(signer, scope="flow.write")).status_code == 403  # flow.read 없음
    denied = post(rpc("tools/call", {"name": "deploy_version", "arguments": {}}), mcp_token(signer, scope="flow.read"))
    assert denied.status_code == 403

    # 도구 스코프 거부는 키트 보안 행(SECURITY) 1건만 남긴다(D10). 다른 키트 표는 그대로다.
    after = _snapshot()
    assert after["counts"].pop("kit_audit.AuditEvent") == before["counts"].pop("kit_audit.AuditEvent") + 1  # type: ignore[union-attr]
    assert AuditEvent.objects.filter(kind=AuditEvent.Kind.SECURITY, result=AuditEvent.Result.DENIED, action="flow.deploy").count() == 1
    assert after == before


def _ops_migration():
    return importlib.import_module("sandcorp_kit.core.migrations.0003_ops_settings")


@pytest.mark.django_db
def test_kit_core_migration_creates_global_ops_row() -> None:
    # 0003 이 만드는 전역 ops 행(`scope_key="*"`)을 그 RunPython 함수로 직접 확인한다. 0002 로 되돌렸다 다시 올리면 마이그레이션 8건이
    # 각자 모델 상태를 다시 그려 CPU 가 한도(1.0초, 로컬 0.3초·CI 약 3.3배)에 붙는다. 전체 적용은 시험 DB 생성과 PR 검사의 migrate 잡이 본다.
    migration = _ops_migration()
    schema_editor = SimpleNamespace(connection=connection)
    OpsSettings.objects.filter(scope_key="*").delete()
    migration.create_global_row(apps, schema_editor)
    migration.create_global_row(apps, schema_editor)  # 멱등: 두 번 불러도 한 행
    assert list(OpsSettings.objects.values_list("scope_key", "values", "version")) == [("*", {}, 0)]


def test_kit_core_migration_runs_the_global_row_function() -> None:
    # 마이그레이션이 위 함수를 실제로 부른다(RunPython 연결) — 함수만 따로 시험해도 연결이 끊기면 여기서 잡힌다
    migration = _ops_migration()
    codes = [op.code for op in migration.Migration.operations if isinstance(op, migrations.RunPython)]
    assert codes == [migration.create_global_row]
