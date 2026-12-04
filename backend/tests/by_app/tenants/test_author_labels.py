"""이름·이메일 없는 회원이 만든 버전·배포 요청도 팀원 화면과 같은 라벨로 보인다(#460)."""
from __future__ import annotations

import json

import pytest

from tests.shared.test_flow_services import SIMPLE, make_flow
from tests.utils import make_membership, member_token


def test_member_label_rule_matches_team_screen():
    from apps.tenants.members import member_label
    from apps.tenants.models import Membership, Tenant, User

    named = User(iss="i", sub="m_ABCDEF123456", name="김하나", email="a@example.com")
    mail_only = User(iss="i", sub="m_ABCDEF123456", name=None, email="a@example.com")
    bare = User(iss="i", sub="m_ABCDEF123456", name=None, email=None)
    admin, member = Membership(user=User(), role="admin"), Membership(user=User(), role="member")

    assert member_label(named, member) == "김하나"
    assert member_label(mail_only, admin) == member_label(mail_only, Tenant()) == "a@example.com"
    # 팀원 관리 권한이 없는 사람·보는 사람이 없는 응답에는 이메일 대신 계정 꼬리표(#626)
    assert member_label(mail_only, member) == member_label(mail_only, None) == "계정 …123456"
    assert member_label(bare, admin) == "계정 …123456"  # sub 끝 6자리 — admin/src/components/AgentsTab.tsx 와 같은 규칙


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


@pytest.mark.django_db
def test_member_never_sees_a_nameless_authors_email(client, tenant_with_key):
    """이름 없는 작성자의 이메일은 팀원에게 계정 꼬리표로 — 버전 목록·상세·흐름 상세 어디서도. 관리자는 이메일을 본다(#626)."""
    from apps.flows import services

    tenant, _ = tenant_with_key
    author = make_membership(tenant, "admin", name=None, email="author@acme.test", sub="m_NAMELESS0AB1234")
    viewer = make_membership(tenant, "member")
    admin = make_membership(tenant, "admin")
    flow = make_flow(tenant, SIMPLE, name="상담")
    number = services.save_version(tenant.id, flow.id, created_by_id=author.user_id).version.number
    base = f"/api/tenant/flows/{flow.id}/"

    for path in (f"{base}versions/", f"{base}versions/{number}/", base):
        seen = client.get(path, HTTP_AUTHORIZATION=f"Bearer {member_token(viewer)}")
        assert seen.status_code == 200, path
        assert "author@acme.test" not in seen.content.decode(), path
        assert "계정 …AB1234" in json.dumps(seen.json(), ensure_ascii=False), path
        full = client.get(path, HTTP_AUTHORIZATION=f"Bearer {member_token(admin)}")
        assert "author@acme.test" in full.content.decode(), path


@pytest.mark.django_db
def test_member_sees_their_own_email_as_author_label(client, tenant_with_key):
    from apps.flows import services

    tenant, _ = tenant_with_key
    me = make_membership(tenant, "member", name=None, email="me@acme.test")
    flow = make_flow(tenant, SIMPLE, name="상담")
    services.save_version(tenant.id, flow.id, created_by_id=me.user_id)

    versions = client.get(f"/api/tenant/flows/{flow.id}/versions/", HTTP_AUTHORIZATION=f"Bearer {member_token(me)}").json()

    assert versions[0]["created_by_name"] == "me@acme.test"
