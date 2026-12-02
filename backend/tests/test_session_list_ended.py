"""세션 목록의 끝난 시각·첫 말(#576) — 다른 상담원이 끝낸 대화를 목록이 알고, 같은 손님의 줄이 가려진다."""
from __future__ import annotations

import pytest
from django.utils import timezone

from apps.chat.models import ChatMessage, ChatSession
from mcp_helpers import clock, make_tenant, member_of, mcp_token, signer  # noqa: F401


def _auth(token: str) -> dict[str, str]:
    return {"HTTP_AUTHORIZATION": f"Bearer {token}"}


@pytest.mark.django_db
def test_list_carries_ended_at_and_first_message(client, tenant_admin_token, tenant_with_key):
    tenant, _ = tenant_with_key
    live = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="same")
    done = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="same", ended_at=timezone.now())
    ChatMessage.objects.create(session=live, role=ChatMessage.ROLE_ASSISTANT, content="안내 먼저")
    ChatMessage.objects.create(session=live, role=ChatMessage.ROLE_USER, content="배송   언제 와요?\n급해요")
    ChatMessage.objects.create(session=live, role=ChatMessage.ROLE_USER, content="두 번째 말")
    ChatMessage.objects.create(session=done, role=ChatMessage.ROLE_USER, content="환불" + "하" * 80)

    rows = {r["session_id"]: r for r in client.get("/api/tenant/sessions/", **_auth(tenant_admin_token)).json()}

    assert rows[str(live.id)]["ended_at"] is None
    assert rows[str(live.id)]["first_message"] == "배송 언제 와요? 급해요"  # 첫 손님 말, 줄바꿈·공백은 한 칸
    assert rows[str(done.id)]["ended_at"] is not None
    assert len(rows[str(done.id)]["first_message"]) == 40
    assert rows[str(done.id)]["first_message"].startswith("환불")


@pytest.mark.django_db
def test_session_without_user_message_has_empty_first_message(client, tenant_admin_token, tenant_with_key):
    tenant, _ = tenant_with_key
    s = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="silent")
    ChatMessage.objects.create(session=s, role=ChatMessage.ROLE_ASSISTANT, content="안녕하세요")

    rows = client.get("/api/tenant/sessions/", **_auth(tenant_admin_token)).json()

    assert rows[0]["first_message"] == ""
