"""방문자 스트림이 알리는 상태(#529) — 다시 붙어도 수락 상태가 이어지고, 넘겨받음엔 기다림 안내가 먼저 가지 않으며,
신원 확인 여부를 resolve 가 알린다. 공개 오류 문구는 한국어다.
"""
from __future__ import annotations

import json

import pytest
from asgiref.sync import sync_to_async
from utils import aopen_stream, aread_first_chunk

from tests.utils import make_membership, member_token


def _hitl_session(tenant, visitor: str, status: str | None):
    """활성 넘김이 ``status``(pending·claimed)인 사람 상담 세션. None 이면 넘김 없는 사람 상담."""
    from apps.chat.models import ChatMessage, ChatSession
    from apps.escalation.models import Escalation

    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id=visitor, is_hitl=True)
    ChatMessage.objects.create(session=session, role=ChatMessage.ROLE_USER, content="상담원 연결해 주세요")
    if status:
        Escalation.objects.create(session=session, trigger_type=Escalation.TRIGGER_VISITOR, status=status)
    return session


async def _connected(tenant, visitor: str) -> dict:
    first = await aread_first_chunk(await aopen_stream(tenant, visitor))
    assert "event: connected" in first
    return json.loads(first.split("data: ", 1)[1])


@pytest.mark.django_db(transaction=True)
async def test_reconnect_after_claim_says_the_agent_joined(tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    await sync_to_async(_hitl_session)(tenant, "v-529-claimed", Escalation.STATUS_CLAIMED)

    payload = await _connected(tenant, "v-529-claimed")

    assert payload["is_hitl"] is True and payload["agent_joined"] is True


@pytest.mark.django_db(transaction=True)
async def test_reconnect_while_waiting_does_not_claim_an_agent_joined(tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    await sync_to_async(_hitl_session)(tenant, "v-529-pending", Escalation.STATUS_PENDING)

    payload = await _connected(tenant, "v-529-pending")

    assert payload["is_hitl"] is True and "agent_joined" not in payload


@pytest.mark.django_db(transaction=True)
async def test_reconnect_after_agent_takeover_says_the_agent_joined(client, tenant_with_key):
    """상담원이 먼저 넘겨받은 세션(넘김이 claimed 로 만들어진다)도 다시 붙으면 합류 상태다."""
    from apps.chat.models import ChatMessage, ChatSession

    tenant, _ = tenant_with_key

    def _taken_over():
        member = make_membership(tenant, "member", name="상담원")
        session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-529-takeover")
        ChatMessage.objects.create(session=session, role=ChatMessage.ROLE_USER, content="안녕")
        res = client.post(
            f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {member_token(member)}"
        )
        assert res.status_code == 200

    await sync_to_async(_taken_over)()

    assert (await _connected(tenant, "v-529-takeover"))["agent_joined"] is True


@pytest.mark.django_db(transaction=True)
async def test_reconnect_to_a_session_taken_over_before_any_message_says_it_is_hitl(client, tenant_with_key):
    """방문자가 아무 말도 하기 전에 상담원이 넘겨받은 세션 — 기록이 없어도 사람 상담 상태를 싣는다(#585)."""
    from apps.chat.models import ChatSession
    from apps.tenants.models import TenantConfig

    tenant, _ = tenant_with_key
    await sync_to_async(TenantConfig.objects.update_or_create)(
        tenant_id=tenant.id, defaults={"welcome_message": "어서 오세요"})
    first = await _connected(tenant, "v-585")
    assert first["welcome_message"] == "어서 오세요" and "is_hitl" not in first

    def _take_over():
        member = make_membership(tenant, "member", name="상담원")
        session = ChatSession.objects.get(tenant_id=tenant.id, visitor_id="v-585")
        res = client.post(
            f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {member_token(member)}"
        )
        assert res.status_code == 200, res.content

    await sync_to_async(_take_over)()
    again = await _connected(tenant, "v-585")

    assert again["session_id"] == first["session_id"]
    assert again["is_hitl"] is True and again["agent_joined"] is True
    # 위젯은 history 가 있는 connected 에서 상담 상태를 읽는다. 처음 보였던 환영 인사는 그 맨 앞에 남는다(#612).
    assert again["history"] == [{"role": "assistant", "content": "어서 오세요"}, {"role": "system", "kind": "hitl_joined"}]
    assert "welcome_message" not in again


def _event(pubsub, kind: str) -> dict:
    from tests.utils import get_redis_message

    for _ in range(5):
        data = get_redis_message(pubsub)
        if data is None:
            break
        if data.get("type") == kind:
            return data
    raise AssertionError(f"{kind} 이벤트가 오지 않았다")


@pytest.mark.django_db
def test_takeover_hitl_start_carries_agent_joined_but_escalation_does_not(redis_subscribe):
    import uuid

    from apps.events.handlers.visitor_bridge import handle
    from apps.events.types import SESSION_ESCALATED, SESSION_TAKEN_OVER

    def run(event_type: str) -> dict:
        sid = f"s-{uuid.uuid4().hex}"
        pubsub = redis_subscribe(f"session:{sid}")
        handle({"aggregate_id": sid, "type": event_type, "payload": {}})
        return _event(pubsub, "hitl_start")

    assert run(SESSION_TAKEN_OVER)["agent_joined"] is True
    assert "agent_joined" not in run(SESSION_ESCALATED)


@pytest.mark.django_db
@pytest.mark.parametrize("required", [True, False])
def test_resolve_tells_whether_identity_is_required(client, tenant_with_key, required):
    tenant, _ = tenant_with_key
    tenant.slug = "idshop"
    tenant.save(update_fields=["slug"])
    tenant.config.require_identity_verification = required
    tenant.config.save(update_fields=["require_identity_verification"])

    body = client.get("/api/chat/resolve?slug=idshop").json()

    assert body["identity_required"] is required


@pytest.mark.django_db
def test_takeover_of_an_ended_session_says_so_in_korean(client, tenant_with_key):
    from django.utils import timezone

    from apps.chat.models import ChatSession

    tenant, _ = tenant_with_key
    member = make_membership(tenant, "member", name="상담원")
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-529-ended", ended_at=timezone.now())

    res = client.post(
        f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {member_token(member)}"
    )

    assert res.status_code == 410
    assert res.json()["detail"] == "이미 끝난 대화입니다."
