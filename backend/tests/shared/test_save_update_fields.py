"""통째 ``save()`` 가 다른 경로의 변경을 되돌리지 않는다(#456).

한 요청이 읽어 둔 객체를 느린 단계(Provider 검증 등) 뒤에 저장하는 사이 다른 경로가 같은 행의 다른 칸을
바꾼다. 실제 스레드로 그 창을 겹쳐 — 요청이 건드린 칸만 쓰는지 본다.
"""
from __future__ import annotations

import json

import pytest
from django.test import Client

from tests.race_helpers import Checkpoint, Worker
from tests.utils import make_membership, member_token


def _patch_config(token: str, body: dict):
    return Client(raise_request_exception=False).patch(
        "/api/tenant/config/", data=json.dumps(body), content_type="application/json",
        HTTP_AUTHORIZATION=f"Bearer {token}",
    )


@pytest.mark.django_db(transaction=True)
def test_config_save_keeps_fields_changed_during_provider_validation(tenant_with_key, monkeypatch):
    """설정 저장이 Provider 검증으로 느린 사이 MCP 가 바꾼 배포 승인·공개 보기·임베드 출처가 남는다."""
    from apps.tenants import api as tenants_api
    from apps.tenants.models import TenantConfig

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="관리자"))
    in_validation = Checkpoint()
    real = tenants_api._validate_changed_provider

    def slow_validation(config, body, kind):
        if kind == "llm":
            in_validation.reach()  # 검증 호출(몇 초) 한가운데
        return real(config, body, kind)

    monkeypatch.setattr(tenants_api, "_validate_changed_provider", slow_validation)

    saving = Worker(lambda: _patch_config(token, {"system_prompt": "새 프롬프트", "brand_name": "새 이름"})).start()
    in_validation.wait_reached()
    TenantConfig.objects.filter(tenant=tenant).update(
        deploy_requires_approval=True, public_flow_view=True, embed_origins=["https://shop.example.com"],
    )
    in_validation.release()

    assert saving.join().status_code == 200
    config = TenantConfig.objects.get(tenant=tenant)
    assert config.system_prompt == "새 프롬프트" and config.brand_name == "새 이름"  # 이 요청이 바꾼 칸
    assert config.deploy_requires_approval is True  # 그 사이 다른 경로가 바꾼 칸
    assert config.public_flow_view is True
    assert config.embed_origins == ["https://shop.example.com"]


@pytest.mark.django_db(transaction=True)
def test_quick_setup_keeps_fields_changed_during_key_validation(tenant_with_key, monkeypatch):
    """빠른 설정이 키 검증으로 느린 사이 바뀐 칸(Provider 와 무관한 것)을 되돌리지 않는다."""
    from apps.tenants.models import TenantConfig

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="관리자"))
    in_validation = Checkpoint()

    def slow_validate(kind, ptype, base_url, api_key, model):
        in_validation.reach()

    monkeypatch.setattr("apps.agent.provider_models.validate_provider", slow_validate)

    def quick_setup():
        return Client(raise_request_exception=False).post(
            "/api/tenant/providers/quick-setup", data=json.dumps({"api_key": "sk-quick"}),
            content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}",
        )

    saving = Worker(quick_setup).start()
    in_validation.wait_reached()
    TenantConfig.objects.filter(tenant=tenant).update(deploy_requires_approval=True, welcome_message="바뀐 환영")
    in_validation.release()

    assert saving.join().status_code == 200
    config = TenantConfig.objects.get(tenant=tenant)
    assert config.llm_provider_type == "openai" and config.embed_provider_type == "openai"
    assert config.deploy_requires_approval is True
    assert config.welcome_message == "바뀐 환영"


@pytest.mark.django_db(transaction=True)
def test_suspend_writes_only_is_active(tenant_with_key, operator_token, monkeypatch):
    """정지가 Tenant 모든 칸을 쓰지 않는다 — 읽은 뒤 바뀐 체험 턴·slug·키 해시가 남는다."""
    from apps.tenants import api as tenants_api
    from apps.tenants.models import Tenant

    tenant, _ = tenant_with_key
    Tenant.objects.filter(pk=tenant.pk).update(slug="before", trial_turns_remaining=20)
    loaded = Checkpoint()
    real = tenants_api._operator_tenant_or_404

    def load_then_wait(tenant_id):
        row = real(tenant_id)
        loaded.reach()  # 정지가 행을 읽은 직후
        return row

    monkeypatch.setattr(tenants_api, "_operator_tenant_or_404", load_then_wait)

    def suspend():
        return Client(raise_request_exception=False).patch(
            f"/api/operator/tenants/{tenant.id}/suspend", HTTP_AUTHORIZATION=f"Bearer {operator_token}",
        )

    suspending = Worker(suspend).start()
    loaded.wait_reached()
    Tenant.objects.filter(pk=tenant.pk).update(slug="after", trial_turns_remaining=7, tenant_key_hash="h" * 64)
    loaded.release()

    assert suspending.join().status_code == 200
    row = Tenant.objects.get(pk=tenant.pk)
    assert row.is_active is False
    assert (row.slug, row.trial_turns_remaining, row.tenant_key_hash) == ("after", 7, "h" * 64)


@pytest.mark.django_db(transaction=True)
def test_patch_deleted_memory_is_404_and_stays_deleted(tenant_with_key, monkeypatch):
    """PATCH 가 행을 읽은 뒤 그 Memory 가 지워지면 404 이고 UPDATE 0행 뒤 INSERT 로 되살아나지 않는다."""
    from apps.memory import api as memory_api
    from apps.memory.manager import delete_memory, upsert_memory
    from apps.memory.models import VisitorMemory

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="관리자"))
    memory = upsert_memory(str(tenant.id), "v-1", "취향", "커피")
    loaded = Checkpoint()
    real = memory_api.get_object_or_404

    def load_then_wait(*args, **kwargs):
        row = real(*args, **kwargs)
        loaded.reach()
        return row

    monkeypatch.setattr(memory_api, "get_object_or_404", load_then_wait)

    def patch():
        return Client(raise_request_exception=False).patch(
            f"/api/tenant/visitors/v-1/memory/{memory.id}", data=json.dumps({"key": "취향", "value": "차"}),
            content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}",
        )

    patching = Worker(patch).start()
    loaded.wait_reached()
    assert delete_memory(str(tenant.id), "v-1", str(memory.id))
    loaded.release()

    assert patching.join().status_code == 404
    assert not VisitorMemory.objects.filter(pk=memory.pk).exists()


@pytest.mark.django_db(transaction=True)
def test_sandcorp_seed_keeps_fields_changed_during_seed(settings, monkeypatch):
    """예시 시드가 config 를 통째 저장하지 않는다 — 시드가 읽은 뒤 바뀐 칸이 남는다."""
    from apps.flows import example_seed
    from apps.tenants.models import TenantConfig

    settings.PLATFORM_OPENAI_API_KEY = "sk-platform"
    real = example_seed.apply_platform_providers

    def apply_then_other_path_writes(config):
        applied = real(config)
        TenantConfig.objects.filter(tenant_id=config.tenant_id).update(welcome_message="그 사이 바뀐 환영")
        return applied

    monkeypatch.setattr(example_seed, "apply_platform_providers", apply_then_other_path_writes)

    seeded = example_seed.seed_sandcorp_tenant()

    config = TenantConfig.objects.get(tenant_id=seeded.tenant_id)
    assert config.public_flow_view is True and config.llm_provider_type == "openai"  # 시드가 쓴 칸
    assert config.welcome_message == "그 사이 바뀐 환영"  # 시드가 읽은 뒤 다른 경로가 바꾼 칸
