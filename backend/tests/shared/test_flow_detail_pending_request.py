"""흐름 상세의 배포 요청(``pending_request``)은 승인 권한이 있는 사람만 본다(#462).

요청 목록 API 는 ``flow.approve`` 가 필요하다(#371) — 상세도 같다. Member 는 요청자·버전·시각 대신
``flow.has_pending_request`` 배지만 받는다.
"""
from __future__ import annotations

import pytest

from apps.flows import services
from apps.tenants.models import TenantConfig
from tests.shared.test_flow_services import SIMPLE, make_flow
from tests.utils import make_membership, member_token


def _flow_with_pending_request(tenant):
    TenantConfig.objects.filter(tenant=tenant).update(deploy_requires_approval=True)
    requester = make_membership(tenant, "admin", name="요청한 관리자")
    flow = make_flow(tenant, SIMPLE, name="상담")
    services.save_version(tenant.id, flow.id)
    services.submit_deploy(tenant.id, flow.id, 1, requested_by_id=requester.user_id)
    return flow


def _detail(client, token, flow):
    return client.get(f"/api/tenant/flows/{flow.id}/", HTTP_AUTHORIZATION=f"Bearer {token}").json()


@pytest.mark.django_db
def test_admin_sees_the_pending_request_details(client, tenant_with_key):
    tenant, _ = tenant_with_key
    flow = _flow_with_pending_request(tenant)
    admin_token = member_token(make_membership(tenant, "admin", name="승인할 관리자"))

    body = _detail(client, admin_token, flow)

    assert body["flow"]["has_pending_request"] is True
    assert body["pending_request"]["version"] == 1
    assert body["pending_request"]["requested_by_name"] == "요청한 관리자"
    assert body["pending_request"]["created_at"]


@pytest.mark.django_db
def test_member_gets_only_the_has_pending_request_badge(client, tenant_with_key):
    tenant, _ = tenant_with_key
    flow = _flow_with_pending_request(tenant)
    member_tok = member_token(make_membership(tenant, "member", name="팀원"))

    body = _detail(client, member_tok, flow)

    assert body["flow"]["has_pending_request"] is True  # 「승인 대기」 배지는 그대로
    assert body["pending_request"] is None  # 요청자·버전·시각은 비운다
    assert "요청한 관리자" not in str(body)  # 다른 칸으로도 새지 않는다
    # 목록 API 와 권한이 같아졌다.
    assert member_tok and client.get("/api/tenant/deploy-requests/", HTTP_AUTHORIZATION=f"Bearer {member_tok}").status_code == 403


@pytest.mark.django_db
def test_without_a_pending_request_both_roles_get_null(client, tenant_with_key):
    tenant, _ = tenant_with_key
    flow = make_flow(tenant, SIMPLE, name="상담")
    for role in ("admin", "member"):
        body = _detail(client, member_token(make_membership(tenant, role, name=role)), flow)
        assert body["pending_request"] is None and body["flow"]["has_pending_request"] is False
