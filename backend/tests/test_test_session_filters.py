"""시험 한 턴 세션(is_test)은 공개 메시지 경로·상담 넘김 콘솔에 섞이지 않는다(#460)."""
from __future__ import annotations

import pytest

from tests.utils import make_membership, member_token


def _test_session(tenant):
    from apps.chat.models import ChatSession

    return ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-test-turn", is_test=True)


@pytest.mark.django_db
def test_public_message_to_a_test_session_is_404_like_a_missing_session(client, tenant_with_key):
    from apps.chat.models import ChatMessage

    tenant, _ = tenant_with_key
    session = _test_session(tenant)

    resp = client.post(
        "/api/chat/message", {"session_id": str(session.id), "content": "비용 우회"}, content_type="application/json"
    )

    assert resp.status_code == 404 and resp.json() == {"detail": "상담 세션을 찾을 수 없습니다. 새로고침한 뒤 다시 시도해 주세요.", "code": "session_not_found"}
    assert not ChatMessage.objects.filter(session=session).exists()  # 처리도 저장도 하지 않는다


@pytest.mark.django_db
def test_takeover_of_a_test_session_is_refused(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="상담원"))
    session = _test_session(tenant)

    resp = client.post(f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {token}")

    assert resp.status_code == 404
    assert not Escalation.objects.filter(session=session).exists()
    session.refresh_from_db()
    assert session.is_hitl is False


@pytest.mark.django_db
def test_escalation_list_leaves_out_test_sessions(client, tenant_with_key):
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="상담원"))
    real = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-real")
    test = _test_session(tenant)
    for session in (real, test):  # 이미 섞여 있던 옛 행도 목록에서 빠진다
        Escalation.objects.create(session=session, trigger_type=Escalation.TRIGGER_AI, status=Escalation.STATUS_PENDING)

    resp = client.get("/api/tenant/escalations/", HTTP_AUTHORIZATION=f"Bearer {token}")

    assert [row["session_id"] for row in resp.json()] == [str(real.id)]


@pytest.mark.django_db
def test_real_session_takeover_still_works(client, tenant_with_key):
    from apps.chat.models import ChatSession

    tenant, _ = tenant_with_key
    token = member_token(make_membership(tenant, "admin", name="상담원"))
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-real")

    resp = client.post(f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {token}")

    assert resp.status_code == 200
