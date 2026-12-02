"""AI 스트림 세대는 「넘겨받음·끝남」 전이에서만 오른다(#597) — 다른 칸을 저장할 때마다 Redis 를 치지 않는다. 실제 Redis, 실제 모델."""
from __future__ import annotations

import pytest
from django.utils import timezone

from apps.chat.models import ChatSession
from apps.chat.sse import _ai_epoch_key, get_redis_client


def _epoch(session) -> int:
    return int(get_redis_client().get(_ai_epoch_key(str(session.id))) or 0)


def _open_session(tenant) -> ChatSession:
    return ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-epoch")


@pytest.mark.django_db(transaction=True)
def test_a_takeover_raises_the_epoch_once_and_later_saves_leave_it(tenant_with_key):
    tenant, _ = tenant_with_key
    session = ChatSession.objects.get(pk=_open_session(tenant).pk)

    session.is_hitl = True
    session.save(update_fields=["is_hitl"])
    after_takeover = _epoch(session)
    session.save(update_fields=["is_hitl"])  # 이미 넘겨받은 상태를 또 저장
    session.save()

    assert after_takeover >= 1 and _epoch(session) == after_takeover


@pytest.mark.django_db(transaction=True)
def test_saving_another_field_does_not_touch_redis(tenant_with_key):
    tenant, _ = tenant_with_key
    session = ChatSession.objects.get(pk=_open_session(tenant).pk)
    session.is_hitl = True
    session.save(update_fields=["is_hitl"])
    before = _epoch(session)

    session.opened_by_key = True
    session.save(update_fields=["opened_by_key"])
    reloaded = ChatSession.objects.get(pk=session.pk)  # 이미 넘겨받은 세션을 불러와 다른 칸을 저장
    reloaded.opened_by_key = False
    reloaded.save()

    assert _epoch(session) == before


@pytest.mark.django_db(transaction=True)
def test_ending_a_session_is_a_transition_too(tenant_with_key):
    tenant, _ = tenant_with_key
    session = ChatSession.objects.get(pk=_open_session(tenant).pk)
    assert _epoch(session) == 0

    session.ended_at = timezone.now()
    session.save(update_fields=["ended_at"])

    assert _epoch(session) >= 1


@pytest.mark.django_db(transaction=True)
def test_handing_back_to_ai_does_not_cut_but_a_second_takeover_does(tenant_with_key):
    tenant, _ = tenant_with_key
    session = ChatSession.objects.get(pk=_open_session(tenant).pk)
    session.is_hitl = True
    session.save(update_fields=["is_hitl"])
    first = _epoch(session)

    session.is_hitl = False
    session.save(update_fields=["is_hitl"])
    assert _epoch(session) == first  # 되돌림은 전이가 아니다(끊을 AI 턴이 없다)

    session.is_hitl = True
    session.save(update_fields=["is_hitl"])
    assert _epoch(session) > first
