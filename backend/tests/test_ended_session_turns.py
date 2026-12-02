"""끝낸 상담을 늦게 시작한 AI 작업이 다시 열지 않는다(#488).

① close 가 먼저·큐 작업이 나중 — 넘김이 새로 생기지 않고 ``is_hitl`` 은 False.
② close 와 AI 답 저장이 겹침 — 장벽(세션 잠금 대기)으로 겹쳐 close 뒤 AI 말이 저장·발행되지 않는다.
"""
from __future__ import annotations

import pytest
from asgiref.sync import sync_to_async

from tests.race_helpers import Worker, wait_blocked_or_done
from tests.utils import make_membership, member_token


def _closed_session(client, tenant):
    """방문자 세션을 상담원이 넘겨받아 「대화 끝내기」로 닫은 상태로 만든다."""
    from apps.chat.models import ChatSession

    member = make_membership(tenant, "member", name="상담원")
    auth = {"HTTP_AUTHORIZATION": f"Bearer {member_token(member)}"}
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-488")
    esc_id = client.post(f"/api/tenant/sessions/{session.id}/takeover", **auth).json()["escalation_id"]
    assert client.post(f"/api/tenant/escalations/{esc_id}/close", **auth).status_code == 200
    session.refresh_from_db()
    assert session.ended_at is not None and session.is_hitl is False
    return session


@pytest.mark.django_db(transaction=True)
async def test_late_queue_job_after_close_creates_no_escalation(client, tenant_with_key, fake_chat_llm):
    from apps.agent.nodes import HITLResponse
    from apps.chat.chat_task import chat_task
    from apps.chat.models import ChatMessage, ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    session = await sync_to_async(_closed_session)(client, tenant)
    before = await sync_to_async(Escalation.objects.filter(session=session).count)()
    fake_chat_llm.override = lambda m: HITLResponse(response="늦은 AI 답", needs_hitl=True, hitl_reason="요청")

    sent = await chat_task.kiq(str(session.id), "안녕하세요")
    await sent.wait_result(timeout=10)

    def _state():
        s = ChatSession.objects.get(id=session.id)
        return (
            s.is_hitl,
            Escalation.objects.filter(session=s).count(),
            Escalation.objects.filter(session=s, status__in=["pending", "claimed"]).count(),
            ChatMessage.objects.filter(session=s, role="assistant").count(),
        )

    is_hitl, total, active, assistant_messages = await sync_to_async(_state)()
    assert is_hitl is False
    assert total == before and active == 0
    assert assistant_messages == 0


@pytest.mark.django_db(transaction=True)
async def test_late_queue_job_during_human_takeover_is_dropped(client, tenant_with_key, fake_chat_llm):
    """사람이 넘겨받아 상담 중(is_hitl)이면 늦게 시작한 AI 턴은 돌지 않는다."""
    from apps.agent.nodes import HITLResponse
    from apps.chat.chat_task import chat_task
    from apps.chat.models import ChatMessage, ChatSession

    tenant, _ = tenant_with_key

    def _taken_over():
        member = make_membership(tenant, "member", name="상담원2")
        session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-488-hitl")
        res = client.post(
            f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {member_token(member)}"
        )
        assert res.status_code == 200
        return session

    session = await sync_to_async(_taken_over)()
    fake_chat_llm.override = lambda m: HITLResponse(response="끼어든 AI 답", needs_hitl=False)

    sent = await chat_task.kiq(str(session.id), "안녕하세요")
    await sent.wait_result(timeout=10)

    count = await sync_to_async(ChatMessage.objects.filter(session=session, role="assistant").count)()
    assert count == 0


def _hold_close_open(session_id, release):
    """close 와 같은 순서(세션 잠금 → ended_at 쓰기)로 잠근 채 커밋을 미룬다 — ``release()`` 가 부르면 커밋된다."""
    from django.db import transaction

    from apps.chat.models import ChatSession
    from apps.escalation.locks import lock_session
    from django.utils import timezone

    with transaction.atomic():
        session = lock_session(session_id)
        assert session is not None
        session.ended_at = timezone.now()
        session.save(update_fields=["ended_at"])
        release()


@pytest.mark.django_db(transaction=True)
def test_ai_answer_save_overlapping_close_is_not_stored(tenant_with_key):
    from apps.agent.nodes import _save_messages_sync
    from apps.chat.models import ChatMessage, ChatSession

    tenant, _ = tenant_with_key
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-488-save")
    state = {
        "session_id": str(session.id), "tenant_id": str(tenant.id),
        "user_message": "질문", "assistant_response": "AI 답",
    }

    saver: list[Worker] = []

    def release():
        w = Worker(lambda: _save_messages_sync(state)).start()
        saver.append(w)
        wait_blocked_or_done(w)  # 잠금이 있으면 close 커밋을 기다리며 막힌다

    _hold_close_open(session.id, release)
    saver[0].join()

    assert not ChatMessage.objects.filter(session=session, role="assistant").exists()


@pytest.mark.django_db(transaction=True)
def test_ai_handoff_overlapping_close_creates_nothing(tenant_with_key):
    from apps.agent.nodes import _create_escalation_sync
    from apps.chat.models import ChatMessage, ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-488-handoff")
    state = {
        "session_id": str(session.id), "tenant_id": str(tenant.id), "user_message": "상담원 연결",
        "assistant_response": "연결해 드릴게요.", "hitl_reason": "요청",
    }

    handoff: list[Worker] = []

    def release():
        w = Worker(lambda: _create_escalation_sync(state)).start()
        handoff.append(w)
        wait_blocked_or_done(w)

    _hold_close_open(session.id, release)
    handoff[0].join()

    session.refresh_from_db()
    assert session.is_hitl is False
    assert not Escalation.objects.filter(session=session).exists()
    assert not ChatMessage.objects.filter(session=session, role="assistant").exists()


@pytest.mark.django_db(transaction=True)
async def test_publish_answer_skips_ended_session(tenant_with_key, redis_subscribe):
    """끝난 상담에는 모아 둔 답도 방문자 스트림에 내지 않는다."""
    from django.utils import timezone

    from apps.agent.nodes import publish_answer
    from apps.chat.models import ChatSession
    from apps.chat.sse import publish_token
    from tests.utils import get_redis_message

    tenant, _ = tenant_with_key
    session = await sync_to_async(ChatSession.objects.create)(
        tenant_id=tenant.id, visitor_id="v-488-pub", ended_at=timezone.now()
    )
    sid = str(session.id)
    pubsub = redis_subscribe(f"session:{sid}")

    await publish_answer(sid, "늦은 답")
    await sync_to_async(publish_token)(sid, "표지")  # 같은 채널은 순서대로 오므로 표지가 첫 메시지면 앞에 아무것도 안 나간 것
    assert get_redis_message(pubsub) == {"type": "token", "content": "표지"}

    await sync_to_async(ChatSession.objects.filter(id=session.id).update)(ended_at=None)
    await publish_answer(sid, "정상 답")
    assert get_redis_message(pubsub) == {"type": "token", "content": "정상 답"}
    assert get_redis_message(pubsub) == {"type": "done"}
