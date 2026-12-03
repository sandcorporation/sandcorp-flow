"""무료 AI 대화(``TRIAL_TURNS``)는 계정마다 처음 한 번 — 그 계정이 처음 만든 조직만 받는다(#570)."""
from __future__ import annotations

import importlib

import pytest
from django.apps import apps as django_apps
from django.conf import settings
from django.db import transaction

from apps.tenants import onboarding
from apps.tenants.members import issue_member_ticket, member_user
from tests.race_helpers import Rendezvous, run_together

ISS = "https://auth.sandcorp.co.kr"


def _turns(tenant_id) -> int:
    from apps.tenants.models import Tenant

    return Tenant.objects.get(pk=tenant_id).trial_turns_remaining


@pytest.fixture(autouse=True)
def clear_onboarding_rate_limit():
    from apps.chat.sse import get_redis_client

    r = get_redis_client()
    for key in r.scan_iter("ratelimit:onboarding:*"):
        r.delete(key)
    yield


@pytest.mark.django_db
def test_only_the_first_organization_of_an_account_shows_free_turns(client):
    user = member_user(ISS, "m_TRIAL_ONCE")
    shown = []
    for slug in ("first-shop", "second-shop"):
        client.cookies["member_ticket"] = issue_member_ticket(user)
        made = client.post("/api/auth/member/tenants", {"name": slug, "slug": slug}, content_type="application/json")
        assert made.status_code == 201, made.content
        trial = client.get("/api/tenant/trial/", HTTP_AUTHORIZATION=f"Bearer {made.json()['access_token']}").json()
        shown.append(trial["remaining"])

    assert shown == [settings.TRIAL_TURNS, 0]


@pytest.mark.django_db
def test_second_organization_state_is_not_granted_not_exhausted(client, settings):
    settings.PLATFORM_OPENAI_API_KEY = "sk-test"
    settings.PLATFORM_DEFAULT_PROVIDERS_ENABLED = False
    user = member_user(ISS, "m_TRIAL_STATE")
    states = []
    for slug in ("state-first", "state-second"):
        client.cookies["member_ticket"] = issue_member_ticket(user)
        made = client.post("/api/auth/member/tenants", {"name": slug, "slug": slug}, content_type="application/json")
        assert made.status_code == 201, made.content
        states.append(client.get("/api/tenant/trial/", HTTP_AUTHORIZATION=f"Bearer {made.json()['access_token']}").json()["state"])

    assert states == ["trial", "not_granted"]


@pytest.mark.django_db
def test_an_organization_built_from_a_try_flow_follows_the_same_rule():
    user = member_user(ISS, "m_TRIAL_CLAIM")
    first = onboarding.create_tenant_for(user, "하나", "claim-one", seed_default_flow=False)
    second = onboarding.create_tenant_for(user, "둘", "claim-two", seed_default_flow=False)

    assert [_turns(first.tenant_id), _turns(second.tenant_id)] == [settings.TRIAL_TURNS, 0]


@pytest.mark.django_db
def test_a_creation_that_is_rolled_back_does_not_use_up_the_grant():
    user = member_user(ISS, "m_TRIAL_ROLLBACK")
    with pytest.raises(RuntimeError), transaction.atomic():
        onboarding.create_tenant_for(user, "되돌림", "rolled-back")
        raise RuntimeError("뒤 단계 실패")

    made = onboarding.create_tenant_for(user, "다시", "made-again")

    assert _turns(made.tenant_id) == settings.TRIAL_TURNS


@pytest.mark.django_db(transaction=True)
def test_two_organizations_created_at_once_get_the_free_turns_only_once(monkeypatch):
    user = member_user(ISS, "m_TRIAL_RACE")
    both = Rendezvous(2)
    create = onboarding.create_organization

    def create_then_meet(*args, **kwargs):  # 둘 다 조직을 만든 뒤(커밋 전) 지급으로 넘어간다
        tenant = create(*args, **kwargs)
        both.arrive()
        return tenant

    monkeypatch.setattr(onboarding, "create_organization", create_then_meet)

    workers = run_together(
        lambda: onboarding.create_tenant_for(user, "가", "race-a"),
        lambda: onboarding.create_tenant_for(user, "나", "race-b"),
    )

    assert [w.error for w in workers] == [None, None]
    assert sorted(_turns(w.result.tenant_id) for w in workers) == [0, settings.TRIAL_TURNS]


@pytest.mark.django_db
def test_an_operator_made_organization_keeps_the_default_turns():
    tenant = onboarding.create_organization("운영자 생성")

    assert _turns(tenant.id) == settings.TRIAL_TURNS


@pytest.mark.django_db
def test_merging_accounts_carries_the_grant_history_over():
    from apps.tenants.merge import merge_auth_user

    source = member_user(ISS, "m_TRIAL_FROM")
    member_user(ISS, "m_TRIAL_TO")
    onboarding.create_tenant_for(source, "옛 계정 조직", "from-shop")

    merge_auth_user(ISS, "m_TRIAL_FROM", "m_TRIAL_TO")
    made = onboarding.create_tenant_for(member_user(ISS, "m_TRIAL_TO"), "합친 뒤", "to-shop")

    assert _turns(made.tenant_id) == 0


@pytest.mark.django_db
def test_migration_counts_accounts_that_already_made_an_organization_as_granted():
    from apps.tenants.models import Tenant

    had, new = member_user(ISS, "m_TRIAL_HAD"), member_user(ISS, "m_TRIAL_NEW")
    old = onboarding.create_organization("예전에 만든 조직", slug="had-one", created_by=had)
    Tenant.objects.filter(pk=old.id).update(trial_turns_remaining=3)

    importlib.import_module("apps.tenants.migrations.0018_user_trial_granted_at").mark_granted(django_apps, None)

    had.refresh_from_db()
    new.refresh_from_db()
    assert had.trial_granted_at is not None and new.trial_granted_at is None
    assert _turns(old.id) == 3  # 이미 가진 몫은 건드리지 않는다
