"""잠금·넘김 경쟁(#457) — 스레드를 장벽·DB 락 사건으로 실제로 겹친다(순차 호출은 고치기 전에도 통과한다).

① 두 Admin 이 동시에 서로를 비활성화·강등해도 활성 Admin 이 0 이 되지 않는다.
② 배포 승인(요청→흐름)과 새 요청·보관(흐름→요청)이 겹쳐도 교착·500 이 없다.
③ takeover → 「AI에게 넘기기」 뒤에 도착한 늦은 AI 턴이 넘김을 다시 열지 않는다.
"""
from __future__ import annotations

import json

import pytest
from django.db.models.signals import pre_save
from django.test import Client

from tests.race_helpers import Checkpoint, Rendezvous, Worker, run_together, wait_for_lock_waiters
from tests.utils import make_membership, member_token


# ── ① 마지막 Admin ──────────────────────────────────────────────────────────


def _admins_hit_each_other(tenant, call) -> list[int]:
    """Admin 둘이 서로를 겨냥해 ``call(client, token, target_id)`` 를 동시에 부른다 — 검사와 쓰기 사이에서 만나게 한다."""
    from apps.tenants.models import Membership

    a = make_membership(tenant, "admin", name="가")
    b = make_membership(tenant, "admin", name="나")
    meet = Rendezvous(2)
    pre_save.connect(lambda sender, instance, **kw: meet.arrive(), sender=Membership, dispatch_uid="race-457-admin", weak=False)
    try:
        def go(actor, target):
            return lambda: call(Client(raise_request_exception=False), member_token(actor), target.id).status_code

        workers = run_together(go(a, b), go(b, a))
    finally:
        pre_save.disconnect(sender=Membership, dispatch_uid="race-457-admin")
    for w in workers:
        assert w.error is None, w.error
    return sorted(w.result for w in workers)


def _deactivate(client, token, member_id):
    return client.patch(f"/api/tenant/members/{member_id}/deactivate", HTTP_AUTHORIZATION=f"Bearer {token}")


def _demote(client, token, member_id):
    return client.patch(
        f"/api/tenant/members/{member_id}/role", data=json.dumps({"role": "member"}),
        content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}",
    )


@pytest.mark.parametrize("call", [_deactivate, _demote], ids=["deactivate", "demote"])
@pytest.mark.django_db(transaction=True)
def test_two_admins_cannot_remove_each_other_at_once(tenant_with_key, call):
    from apps.tenants.models import Membership

    tenant, _ = tenant_with_key

    codes = _admins_hit_each_other(tenant, call)

    assert codes == [200, 409]
    assert Membership.objects.filter(tenant=tenant, role="admin", is_active=True).count() == 1


# ── ② 배포 승인 ↔ 새 요청·보관 잠금 순서 ──────────────────────────────────────


def _pending_request(tenant):
    from apps.flows import services
    from apps.tenants.models import TenantConfig
    from tests.shared.test_flow_services import SIMPLE, make_flow

    flow = make_flow(tenant, SIMPLE, name="상담")
    services.save_version(tenant.id, flow.id)
    TenantConfig.objects.filter(tenant=tenant).update(deploy_requires_approval=True)
    request = services.submit_deploy(tenant.id, flow.id, 1).request
    assert request is not None
    return flow, request


@pytest.mark.parametrize("other", ["new_request", "archive"])
@pytest.mark.django_db(transaction=True)
def test_approval_overlapping_new_request_or_archive_does_not_deadlock(tenant_with_key, monkeypatch, other):
    from apps.flows import services
    from apps.flows.models import DeployRequest, Flow

    tenant, _ = tenant_with_key
    flow, request = _pending_request(tenant)
    deploying = Checkpoint()
    real = services._apply_deploy

    def hold_while_deploying(*args, **kwargs):
        deploying.reach()  # 승인이 잠금을 쥔 채 배포로 들어가는 순간
        return real(*args, **kwargs)

    monkeypatch.setattr(services, "_apply_deploy", hold_while_deploying)
    second = {
        "new_request": lambda: services.submit_deploy(tenant.id, flow.id, 1),
        "archive": lambda: services.archive_flow(tenant.id, flow.id),
    }[other]

    approving = Worker(lambda: services.approve_deploy_request(tenant.id, request.id)).start()
    deploying.wait_reached()
    competing = Worker(second).start()
    wait_for_lock_waiters(1)  # 둘째가 승인의 잠금에 막힐 때까지
    deploying.release()

    approving.join()  # 교착이면 한쪽이 DeadlockDetected 로 여기서 올라온다
    competing.join()
    flow = Flow.objects.get(pk=flow.pk)
    assert flow.deployed_version.number == 1
    assert DeployRequest.objects.get(pk=request.pk).status == DeployRequest.APPROVED
    if other == "archive":
        assert flow.archived_at is not None
    else:
        assert DeployRequest.objects.filter(flow=flow, status=DeployRequest.PENDING).count() == 1


# ── ③ 늦은 AI 턴 ──────────────────────────────────────────────────────────────


def _late_turn_state(session, tenant):
    """턴이 시작될 때(실제 입력 적재 경로)의 state 에 모델 판단(넘김)을 얹은 것."""
    from apps.agent.graph import _load_chat_inputs

    state, _, _ = _load_chat_inputs(session, "사람 불러줘")
    return {**state, "assistant_response": "", "needs_hitl": True, "hitl_reason": "요청"}


def _takeover_and_hand_back(client, token, session) -> None:
    auth = {"HTTP_AUTHORIZATION": f"Bearer {token}"}
    esc_id = client.post(f"/api/tenant/sessions/{session.id}/takeover", **auth).json()["escalation_id"]
    resolved = client.post(f"/api/tenant/escalations/{esc_id}/resolve", **auth)
    assert resolved.status_code == 200, resolved.content


@pytest.mark.django_db
def test_late_ai_turn_does_not_reopen_handoff_after_takeover_and_hand_back(client, tenant_with_key):
    """턴 시작 → 상담원 takeover → 「AI에게 넘기기」 → 늦게 끝난 AI 턴: 활성 넘김이 새로 생기지 않는다."""
    from apps.agent.nodes import _create_escalation_sync
    from apps.chat.models import ChatMessage, ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="상담원"))
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-457")
    state = _late_turn_state(session, tenant)  # 턴 시작 시점의 전이 표지를 담는다

    _takeover_and_hand_back(client, token, session)
    _create_escalation_sync({**state, "assistant_response": "도와드릴게요"})

    assert not Escalation.objects.filter(session=session, status__in=["pending", "claimed"]).exists()
    assert Escalation.objects.filter(session=session).count() == 1  # takeover 가 만든 것 하나(resolved)
    session.refresh_from_db()
    assert session.is_hitl is False
    assert ChatMessage.objects.filter(session=session, role="assistant", content="도와드릴게요").exists()  # 답은 남는다


@pytest.mark.django_db
def test_ai_turn_without_a_transition_in_between_still_hands_off(tenant_with_key):
    from apps.agent.nodes import _create_escalation_sync
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-457b")
    state = _late_turn_state(session, tenant)

    _create_escalation_sync(state)

    assert Escalation.objects.get(session=session).status == Escalation.STATUS_PENDING
    session.refresh_from_db()
    assert session.is_hitl is True
