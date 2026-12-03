"""다시 붙은 방문자의 history 에 상담 사건(요청·입장·끝)이 일어난 시각 자리에 실린다(#670).

위젯은 순서를 짐작하지 않고 ``role: system`` 항목의 ``kind`` 로 안내를 그린다. 상담원 말·수락·넘겨받음·AI에게 넘기기는
실제 API, AI 넘김은 실제 노드 함수로 만든다.
"""
from __future__ import annotations

import json

import pytest
from asgiref.sync import sync_to_async
from utils import aopen_stream, aread_first_chunk

from tests.utils import make_membership, member_token

WELCOME = "어서 오세요"
WAITING = {"role": "system", "kind": "hitl_waiting"}
JOINED = {"role": "system", "kind": "hitl_joined"}
ENDED = {"role": "system", "kind": "hitl_ended"}


def user(content: str) -> dict:
    return {"role": "user", "content": content}


def agent(content: str) -> dict:
    return {"role": "human_agent", "content": content}


class Conversation:
    """한 방문자의 상담 한 줄기 — 부르는 순서가 곧 일어난 순서다."""

    def __init__(self, client, tenant, visitor: str):
        from apps.chat.models import ChatSession
        from apps.tenants.models import TenantConfig

        TenantConfig.objects.update_or_create(tenant_id=tenant.id, defaults={"welcome_message": WELCOME})
        self.client = client
        self.tenant = tenant
        self.session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id=visitor)
        member = make_membership(tenant, "member", name="상담원")
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {member_token(member)}"}

    def _post(self, path: str, body: dict | None = None):
        res = self.client.post(f"/api/tenant/{path}", data=json.dumps(body or {}), content_type="application/json", **self.auth)
        assert res.status_code == 200, res.content
        return res.json()

    def says(self, content: str):
        from apps.chat.models import ChatMessage

        ChatMessage.objects.create(session=self.session, role=ChatMessage.ROLE_USER, content=content)

    def ai_hands_over(self):
        from apps.agent.nodes import _create_escalation_sync
        from apps.escalation.models import Escalation

        _create_escalation_sync({"session_id": str(self.session.id), "tenant_id": str(self.tenant.id), "user_message": "-"})
        return str(Escalation.objects.filter(session=self.session).latest("created_at").id)

    def claim(self, escalation_id: str):
        self._post(f"escalations/{escalation_id}/claim")

    def take_over(self) -> str:
        return self._post(f"sessions/{self.session.id}/takeover")["escalation_id"]

    def agent_says(self, escalation_id: str, content: str):
        self._post(f"escalations/{escalation_id}/message", {"content": content})

    def hand_back_to_ai(self, escalation_id: str):
        self._post(f"escalations/{escalation_id}/resolve")


async def _reconnect(tenant, visitor: str) -> dict:
    first = await aread_first_chunk(await aopen_stream(tenant, visitor))
    assert "event: connected" in first
    return json.loads(first.split("data: ", 1)[1])


async def _history_after(client, tenant, visitor: str, script) -> dict:
    await sync_to_async(lambda: script(Conversation(client, tenant, visitor)))()
    return await _reconnect(tenant, visitor)


GREETING = {"role": "assistant", "content": WELCOME}


@pytest.mark.django_db(transaction=True)
async def test_finished_handover_keeps_waiting_joined_and_ended_in_time_order(client, tenant_with_key):
    """입장 뒤 손님이 먼저 말해도 「입장 → 손님 말」이고, AI에게 넘긴 뒤에도 안내 셋이 남는다."""
    def script(c):
        c.says("상담원 연결해 주세요")
        esc = c.ai_hands_over()
        c.claim(esc)
        c.says("계세요?")
        c.agent_says(esc, "네, 상담원입니다")
        c.hand_back_to_ai(esc)
        c.says("고마워요")

    payload = await _history_after(client, tenant_with_key[0], "v-670-full", script)

    assert "is_hitl" not in payload
    assert payload["history"] == [
        GREETING, user("상담원 연결해 주세요"), WAITING, JOINED, user("계세요?"), agent("네, 상담원입니다"), ENDED,
        user("고마워요"),
    ]


@pytest.mark.django_db(transaction=True)
async def test_agent_takeover_has_no_waiting_notice(client, tenant_with_key):
    """직원이 먼저 넘겨받은 상담은 손님이 기다린 적이 없다."""
    def script(c):
        c.says("안녕")
        esc = c.take_over()
        c.agent_says(esc, "도와드릴게요")

    payload = await _history_after(client, tenant_with_key[0], "v-670-takeover", script)

    assert payload["is_hitl"] is True
    assert payload["history"] == [GREETING, user("안녕"), JOINED, agent("도와드릴게요")]


@pytest.mark.django_db(transaction=True)
async def test_taking_over_a_waiting_handover_keeps_the_waiting_notice(client, tenant_with_key):
    def script(c):
        c.says("상담원 연결해 주세요")
        c.ai_hands_over()
        c.says("급해요")
        c.take_over()

    payload = await _history_after(client, tenant_with_key[0], "v-670-pending-takeover", script)

    assert payload["history"] == [GREETING, user("상담원 연결해 주세요"), WAITING, user("급해요"), JOINED]


@pytest.mark.django_db(transaction=True)
async def test_second_handover_without_an_ai_answer_keeps_each_notice_in_its_place(client, tenant_with_key):
    def script(c):
        c.says("상담원 연결해 주세요")
        first = c.ai_hands_over()
        c.claim(first)
        c.agent_says(first, "첫 답")
        c.hand_back_to_ai(first)
        c.says("다시 연결해 주세요")
        c.ai_hands_over()

    payload = await _history_after(client, tenant_with_key[0], "v-670-twice", script)

    assert payload["is_hitl"] is True and "agent_joined" not in payload
    assert payload["history"] == [
        GREETING, user("상담원 연결해 주세요"), WAITING, JOINED, agent("첫 답"), ENDED,
        user("다시 연결해 주세요"), WAITING,
    ]


@pytest.mark.django_db(transaction=True)
async def test_handover_before_any_message_is_restored_after_it_ended(client, tenant_with_key):
    """말이 한 마디도 없던 상담도 끝난 뒤 다시 붙으면 환영 인사만 새로 받는 대신 겪은 안내가 남는다."""
    def script(c):
        c.hand_back_to_ai(c.take_over())

    payload = await _history_after(client, tenant_with_key[0], "v-670-silent", script)

    assert payload["history"] == [GREETING, JOINED, ENDED]
    assert "welcome_message" not in payload
