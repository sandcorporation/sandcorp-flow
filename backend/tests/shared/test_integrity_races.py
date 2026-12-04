"""IntegrityError·ProtectedError 500 닫기(#459) — 두 스레드를 장벽으로 겹쳐 실제 제약 위반을 일으킨다.

모든 시험은 「겹치기 전에 검사를 지난 둘」이 DB 유일 제약에서 만나게 ``pre_save`` 에서 맞춘다
(순차 호출은 앞 검사에 걸려 고치기 전에도 통과한다).
"""
from __future__ import annotations

import json
import uuid
from contextlib import contextmanager

import pytest
from django.db import IntegrityError
from django.db.models.signals import pre_save
from django.test import Client

from tests.race_helpers import Checkpoint, Rendezvous, Worker, run_together
from tests.utils import make_membership, member_token


@contextmanager
def meeting_before_save(model, n: int = 2):
    """``model`` 저장 직전에 ``n`` 개 스레드가 만난다(한쪽이 DB 락에 막히면 기다리지 않는다)."""
    meet = Rendezvous(n)
    uid = f"race-459-{model.__name__}"
    pre_save.connect(lambda sender, instance, **kw: meet.arrive(), sender=model, dispatch_uid=uid, weak=False)
    try:
        yield
    finally:
        pre_save.disconnect(sender=model, dispatch_uid=uid)


# ── slug 동시 저장 ───────────────────────────────────────────────────────────


@pytest.mark.django_db(transaction=True)
def test_concurrent_slug_save_is_taken_not_500(tenant_with_key):
    from apps.tenants.models import Tenant

    tenant_a, _ = tenant_with_key
    tenant_b = Tenant.objects.create_with_key(name="두번째", raw_key="k" * 40)
    tokens = [member_token(make_membership(t, "admin", name="관리자")) for t in (tenant_a, tenant_b)]

    def save_slug(token):
        return lambda: Client(raise_request_exception=False).patch(
            "/api/tenant/slug/", data=json.dumps({"slug": "same-shop"}), content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )

    with meeting_before_save(Tenant):
        workers = run_together(*(save_slug(t) for t in tokens))

    assert all(w.error is None for w in workers), [w.error for w in workers]
    results = sorted((w.result.status_code, w.result.json().get("detail", "")) for w in workers)
    assert results[0][0] == 200
    assert results[1] == (409, "이미 사용 중인 주소입니다.")  # 앞 검사가 걸렀을 때와 같은 응답(#464: 가입과 같은 409)
    assert Tenant.objects.filter(slug="same-shop").count() == 1


# ── 같은 이름 비밀 동시 PUT ──────────────────────────────────────────────────


@pytest.mark.django_db(transaction=True)
def test_concurrent_secret_put_with_same_name_is_not_500(tenant_with_key):
    from apps.tenants.models import TenantSecret

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="관리자"))

    def put(value):
        return lambda: Client(raise_request_exception=False).put(
            "/api/tenant/secrets/API_KEY", data=json.dumps({"value": value}), content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )

    with meeting_before_save(TenantSecret):
        workers = run_together(put("value-one-1234"), put("value-two-5678"))

    assert all(w.error is None for w in workers), [w.error for w in workers]
    assert [w.result.status_code for w in workers] == [200, 200]
    assert TenantSecret.objects.filter(tenant=tenant, name="API_KEY").count() == 1


# ── 같은 사람의 초대 둘 동시 수락 ─────────────────────────────────────────────


@pytest.mark.django_db(transaction=True)
def test_two_invites_accepted_at_once_by_one_person_make_one_membership(tenant_with_key):
    from apps.tenants.members import accept_invite, create_invite
    from apps.tenants.models import Membership, User

    tenant, _ = tenant_with_key
    user = User.objects.create(iss="https://auth.sandcorp.co.kr", sub="m_RACE459", acct=User.Acct.MEMBER)
    raws = [create_invite(tenant, Membership.ROLE_MEMBER)[1] for _ in range(2)]

    with meeting_before_save(Membership):
        workers = run_together(*(lambda raw=raw: accept_invite(user, raw) for raw in raws))

    assert all(w.error is None for w in workers), [w.error for w in workers]
    assert Membership.objects.filter(user=user, tenant=tenant).count() == 1


# ── 흐름 만들기·온보딩은 알맞은 제약일 때만 「중복」으로 답한다 ──────────────────


@pytest.mark.django_db(transaction=True)
def test_create_flow_reports_duplicate_name_only_for_the_name_constraint(tenant_with_key):
    from apps.flows import services

    tenant, _ = tenant_with_key
    services.create_flow(tenant.id, "상담")

    with pytest.raises(services.FlowServiceError) as dup:
        services.create_flow(tenant.id, "상담")
    assert dup.value.code == "duplicate_name"

    with pytest.raises(IntegrityError):  # 없는 조직 — 이름 중복이 아닌 제약(FK) 위반은 그대로 올라온다
        services.create_flow(uuid.uuid4(), "다른 이름")


@pytest.mark.django_db(transaction=True)
def test_onboarding_reports_slug_taken_only_for_the_slug_constraint(monkeypatch):
    from apps.flows import defaults
    from apps.tenants.models import Membership, User
    from apps.tenants.onboarding import OnboardingRejected, create_tenant_for

    user = User.objects.create(iss="https://auth.sandcorp.co.kr", sub="m_ONB459", acct=User.Acct.MEMBER)
    real = defaults.ensure_default_flow

    def clash_on_membership(tenant_id):
        real(tenant_id)
        Membership.objects.create(user=user, tenant_id=tenant_id, role="admin")  # 곧 만들 멤버십과 겹친다

    monkeypatch.setattr(defaults, "ensure_default_flow", clash_on_membership)

    with pytest.raises(IntegrityError):  # slug 가 아닌 제약 위반을 「이미 쓰는 주소」로 덮지 않는다
        create_tenant_for(user, "내 가게", "my-shop")


@pytest.mark.django_db(transaction=True)
def test_concurrent_onboarding_with_same_slug_rejects_one_as_slug_taken():
    from apps.tenants.models import Membership, Tenant, User
    from apps.tenants.onboarding import OnboardingRejected, create_tenant_for

    users = [User.objects.create(iss="https://auth.sandcorp.co.kr", sub=f"m_ONC459{i}", acct=User.Acct.MEMBER) for i in range(2)]

    with meeting_before_save(Tenant):
        workers = run_together(*(lambda u=u: create_tenant_for(u, "내 가게", "same-onb") for u in users))

    errors = [w.error for w in workers if w.error is not None]
    assert len(errors) == 1 and isinstance(errors[0], OnboardingRejected) and errors[0].reason == "slug_taken"
    assert Tenant.objects.filter(slug="same-onb").count() == 1
    assert Membership.objects.filter(tenant__slug="same-onb").count() == 1


# ── 조직 삭제 중 새 세션 ────────────────────────────────────────────────────


@pytest.mark.django_db(transaction=True)
def test_purge_survives_a_session_committed_while_deleting(tenant_with_key, monkeypatch):
    from apps.chat.models import ChatSession
    from apps.flows import services
    from apps.rag.graph_store import GraphStore
    from apps.tenants.models import Tenant
    from apps.tenants.purge import purge_tenant
    from tests.shared.test_flow_services import SIMPLE, make_flow

    tenant, _ = tenant_with_key
    flow = make_flow(tenant, SIMPLE, name="상담")
    version = services.save_version(tenant.id, flow.id).version
    sessions_gone = Checkpoint()
    real = GraphStore.delete_tenant

    def after_sessions_deleted(self):
        sessions_gone.reach()  # 삭제가 세션을 지운 뒤, 조직 행을 지우기 전
        return real(self)

    monkeypatch.setattr(GraphStore, "delete_tenant", after_sessions_deleted)

    purging = Worker(lambda: purge_tenant(tenant.id)).start()
    sessions_gone.wait_reached()
    ChatSession.objects.create(tenant_id=tenant.id, visitor_id="늦은 방문자", flow=flow, flow_version=version)
    sessions_gone.release()

    purging.join()  # ProtectedError 가 올라오면 여기서 실패한다
    assert not Tenant.objects.filter(pk=tenant.pk).exists()
    assert not ChatSession.objects.filter(tenant_id=tenant.id).exists()
