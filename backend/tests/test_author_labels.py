"""이름·이메일 없는 회원이 만든 버전·배포 요청도 팀원 화면과 같은 라벨로 보인다(#460)."""
from __future__ import annotations

import pytest

from tests.test_flow_services import SIMPLE, make_flow
from tests.utils import make_membership, member_token


def test_member_label_rule_matches_team_screen():
    from apps.tenants.members import member_label
    from apps.tenants.models import User

    named = User(iss="i", sub="m_ABCDEF123456", name="김하나", email="a@example.com")
    mail_only = User(iss="i", sub="m_ABCDEF123456", name=None, email="a@example.com")
    bare = User(iss="i", sub="m_ABCDEF123456", name=None, email=None)

    assert member_label(named) == "김하나"
    assert member_label(mail_only) == "a@example.com"
    assert member_label(bare) == "계정 …123456"  # sub 끝 6자리 — admin/src/components/AgentsTab.tsx 와 같은 규칙


@pytest.mark.django_db
def test_version_and_deploy_request_show_label_for_nameless_author(client, tenant_with_key):
    from apps.flows import services
    from apps.tenants.models import TenantConfig

    tenant, _ = tenant_with_key
    TenantConfig.objects.filter(tenant=tenant).update(deploy_requires_approval=True)
    nameless = make_membership(tenant, "admin", name=None, email=None, sub="m_NAMELESS0ZZ9876")
    token = member_token(nameless)
    flow = make_flow(tenant, SIMPLE, name="상담")
    version = services.save_version(tenant.id, flow.id, created_by_id=nameless.user_id).version
    request = services.submit_deploy(tenant.id, flow.id, version.number, requested_by_id=nameless.user_id).request
    auth = {"HTTP_AUTHORIZATION": f"Bearer {token}"}

    versions = client.get(f"/api/tenant/flows/{flow.id}/versions/", **auth).json()
    requests = client.get("/api/tenant/deploy-requests/", **auth).json()

    assert versions[0]["created_by_name"] == "계정 …ZZ9876"
    assert [r["requested_by_name"] for r in requests if r["id"] == str(request.id)] == ["계정 …ZZ9876"]
