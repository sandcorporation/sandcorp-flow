"""slug 중복은 가입(온보딩)과 설정 어디서든 같은 응답이다 — 409 · ``code: "slug_taken"`` · 같은 문구(#464)."""
from __future__ import annotations

import json

import pytest

from tests.by_app.tenants.test_onboarding import _client_for, _create, _member, clear_onboarding_rate_limit  # noqa: F401 — 픽스처
from tests.utils import make_membership, member_token

TAKEN = {"detail": "이미 사용 중인 주소입니다.", "code": "slug_taken"}


def _tenant_with_slug(slug: str):
    import secrets

    from apps.tenants.models import Tenant

    tenant = Tenant.objects.create_with_key(name="다른 조직", raw_key=secrets.token_urlsafe(16))
    tenant.slug = slug
    tenant.save(update_fields=["slug"])
    return tenant


@pytest.mark.django_db
def test_onboarding_slug_taken_is_409_with_code():
    _tenant_with_slug("Taken")

    resp = _create(_client_for(_member("m_SLUG464")), name="내 조직", slug="taken")  # 대소문자만 다르다

    assert resp.status_code == 409
    body = resp.json()
    assert {"detail": body["detail"], "code": body["code"]} == TAKEN
    assert body["reason"] == "slug_taken"  # 옛 키도 그대로


@pytest.mark.django_db
def test_settings_slug_taken_is_the_same_409_body(client, tenant_with_key):
    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="관리자"))
    _tenant_with_slug("Taken")

    resp = client.patch(
        "/api/tenant/slug/", data=json.dumps({"slug": "taken"}), content_type="application/json",
        HTTP_AUTHORIZATION=f"Bearer {token}",
    )

    assert resp.status_code == 409 and resp.json() == TAKEN


@pytest.mark.django_db
def test_settings_slug_other_failures_and_own_slug_are_unchanged(client, tenant_with_key):
    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="관리자"))
    patch = lambda slug: client.patch(  # noqa: E731
        "/api/tenant/slug/", data=json.dumps({"slug": slug}), content_type="application/json",
        HTTP_AUTHORIZATION=f"Bearer {token}",
    )

    assert patch("my-shop").status_code == 200
    assert patch("my-shop").status_code == 200  # 자기 slug 를 다시 저장하는 것은 중복이 아니다
    assert patch("-bad-").status_code == 400  # 형식 오류는 그대로 400
