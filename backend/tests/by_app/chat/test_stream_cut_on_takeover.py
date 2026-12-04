"""상담원이 넘겨받거나 끝낸 뒤에는 이미 돌고 있는 AI 턴이 토큰을 내지 않는다(#568).

넘겨받기·끝내기·AI에게 넘기기는 실제 API 를 부르고, 발행은 실제 Redis 로 받는다. 모델만 Fake 다.
"""
from __future__ import annotations

import asyncio
import json
import threading

import pytest
from asgiref.sync import sync_to_async

from tests.race_helpers import SAFETY_TIMEOUT, Worker
from tests.utils import make_membership, member_token


def _agent(tenant) -> dict:
    return {"HTTP_AUTHORIZATION": f"Bearer {member_token(make_membership(tenant, 'admin', name='상담원'))}"}


def _session(tenant, visitor: str):
    from apps.chat.models import ChatSession

    return ChatSession.objects.create(tenant_id=tenant.id, visitor_id=visitor)


def _takeover(client, auth, session) -> str:
    resp = client.post(f"/api/tenant/sessions/{session.id}/takeover", **auth)
    assert resp.status_code == 200, resp.content
    return resp.json()["escalation_id"]


def _close(client, auth, session) -> None:
    esc_id = _takeover(client, auth, session)
    assert client.post(f"/api/tenant/escalations/{esc_id}/close", **auth).status_code == 200


def _takeover_and_hand_back(client, auth, session) -> None:
    esc_id = _takeover(client, auth, session)
    assert client.post(f"/api/tenant/escalations/{esc_id}/resolve", **auth).status_code == 200


def _ai_events(pubsub, sid: str) -> list[dict]:
    """채널에 지금까지 쌓인 AI 발행(token·done). 같은 채널은 순서대로 오므로 표지까지 읽으면 빠짐이 없다."""
    from apps.chat.sse import get_redis_client

    get_redis_client().publish(f"session:{sid}", json.dumps({"type": "marker"}))
    seen: list[dict] = []
    for _ in range(100):
        message = pubsub.get_message(timeout=1.0)
        if message is None or message["type"] != "message":
            continue
        data = json.loads(message["data"])
        if data["type"] == "marker":
            return seen
        if data["type"] in ("token", "done"):
            seen.append(data)
    raise AssertionError("표지가 오지 않았다")


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("act", [_takeover, _close, _takeover_and_hand_back], ids=["takeover", "close", "hand_back"])
async def test_no_token_follows_a_takeover_between_two_chunks(
    client, tenant_with_key, fake_chat_llm, redis_subscribe, monkeypatch, act
):
    """첫 조각이 나간 직후(상태 조회 직후) 넘어가면 다음 조각도 done 도 나가지 않는다 — 곧바로 AI 에게 돌려줘도 그 턴은 조용하다."""
    from apps.chat.chat_task import chat_task

    tenant, _ = tenant_with_key
    auth = await sync_to_async(_agent)(tenant)
    session = await sync_to_async(_session)(tenant, "v-568-chunks")
    sid = str(session.id)
    first_sent, go = asyncio.Event(), asyncio.Event()

    async def two_chunks(provider, messages, schema):
        control = {"context_sufficient": True, "in_scope": True, "needs_hitl": False, "hitl_reason": ""}
        yield {**control, "response": "앞 조각"}
        first_sent.set()
        await asyncio.wait_for(go.wait(), SAFETY_TIMEOUT)
        yield {**control, "response": "앞 조각 뒤 조각"}

    monkeypatch.setattr("apps.agent.llm.astream_structured", two_chunks)  # 외부 모델 경계
    pubsub = redis_subscribe(f"session:{sid}")

    turn = asyncio.create_task(chat_task.kiq(sid, "안녕하세요"))
    await asyncio.wait_for(first_sent.wait(), SAFETY_TIMEOUT)
    assert _ai_events(pubsub, sid) == [{"type": "token", "content": "앞 조각"}]
    await sync_to_async(act)(client, auth, session)
    go.set()
    await (await asyncio.wait_for(turn, SAFETY_TIMEOUT)).wait_result(timeout=SAFETY_TIMEOUT)

    assert _ai_events(pubsub, sid) == []


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("held", [False, True], ids=["streamed", "held_by_guardrail"])
async def test_takeover_after_the_state_check_and_before_the_publish_sends_nothing(
    client, tenant_with_key, redis_subscribe, monkeypatch, held
):
    """상태를 조회한 뒤 발행하기 전에 넘어가면 토큰은 0 이다. 보류한 답(``publish_answer``)도 같은 규약이다."""
    from apps.agent import nodes

    tenant, _ = tenant_with_key
    auth = await sync_to_async(_agent)(tenant)
    session = await sync_to_async(_session)(tenant, "v-568-gap")
    sid = str(session.id)
    pubsub = redis_subscribe(f"session:{sid}")
    checked, go = asyncio.Event(), asyncio.Event()
    publish = nodes.apublish_if_current

    async def publish_after_the_takeover(*args):  # 조회와 발행 사이에 멈춰 세우고 진짜 발행을 부른다
        checked.set()
        await asyncio.wait_for(go.wait(), SAFETY_TIMEOUT)
        return await publish(*args)

    monkeypatch.setattr(nodes, "apublish_if_current", publish_after_the_takeover)
    sending = asyncio.create_task(
        nodes.publish_answer(sid, "보류한 답") if held else nodes._emit({}, sid, "흘리는 답"))
    await asyncio.wait_for(checked.wait(), SAFETY_TIMEOUT)
    await sync_to_async(_takeover)(client, auth, session)
    go.set()
    await asyncio.wait_for(sending, SAFETY_TIMEOUT)

    assert _ai_events(pubsub, sid) == []


@pytest.mark.django_db(transaction=True)
async def test_held_answer_is_not_sent_to_a_taken_over_session(client, tenant_with_key, redis_subscribe):
    from apps.agent.nodes import publish_answer

    tenant, _ = tenant_with_key
    auth = await sync_to_async(_agent)(tenant)
    session = await sync_to_async(_session)(tenant, "v-568-held")
    sid = str(session.id)
    pubsub = redis_subscribe(f"session:{sid}")
    await sync_to_async(_takeover)(client, auth, session)

    await publish_answer(sid, "보류한 답")

    assert _ai_events(pubsub, sid) == []


@pytest.mark.django_db(transaction=True)
async def test_a_turn_that_checked_while_the_takeover_was_uncommitted_is_cut_at_commit(tenant_with_key, redis_subscribe):
    """넘겨받는 트랜잭션이 아직 커밋 전일 때(다른 스레드) 조회한 턴은 옛 상태를 본다 — 커밋 뒤 조각은 나가지 않는다."""
    from django.db import transaction

    from apps.agent.nodes import _emit
    from apps.escalation.locks import lock_session

    tenant, _ = tenant_with_key
    session = await sync_to_async(_session)(tenant, "v-568-uncommitted")
    sid = str(session.id)
    pubsub = redis_subscribe(f"session:{sid}")
    written, commit = threading.Event(), threading.Event()

    def take_over_slowly() -> None:  # takeover 와 같은 순서: 세션 잠금 → is_hitl 저장 → 커밋
        with transaction.atomic():
            locked = lock_session(sid)
            assert locked is not None
            locked.is_hitl = True
            locked.save(update_fields=["is_hitl"])
            written.set()
            assert commit.wait(SAFETY_TIMEOUT)

    takeover = Worker(take_over_slowly).start()
    assert await asyncio.to_thread(written.wait, SAFETY_TIMEOUT)
    turn: dict = {}
    await _emit(turn, sid, "커밋 전 조각")
    commit.set()
    await asyncio.to_thread(takeover.join)
    await _emit(turn, sid, "커밋 뒤 조각")

    assert [e["content"] for e in _ai_events(pubsub, sid)] == ["커밋 전 조각"]
