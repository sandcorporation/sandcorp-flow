"""손님 목록의 첫 방문 시각·첫 말 계약(#639) — 화면이 손님을 알아볼 자료."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.chat.models import ChatMessage, ChatSession
from apps.tenants.models import Tenant
from tests.utils import make_membership, member_token

T0 = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)


def _session(tenant, visitor_id, *, at, is_test=False):
    # 끝난 대화로 만든다 — 손님·흐름마다 열린 대화는 하나뿐이다.
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id=visitor_id, is_test=is_test, ended_at=at)
    ChatSession.objects.filter(pk=session.pk).update(created_at=at)
    return session


def _say(session, content, *, at, role=ChatMessage.ROLE_USER):
    message = ChatMessage.objects.create(session=session, role=role, content=content)
    ChatMessage.objects.filter(pk=message.pk).update(created_at=at)


def _list(client, tenant, query=""):
    token = member_token(make_membership(tenant, "member"))
    response = client.get(f"/api/tenant/visitors/{query}", HTTP_AUTHORIZATION=f"Bearer {token}")
    assert response.status_code == 200
    return response.json()


@pytest.mark.django_db
def test_first_visit_and_first_words_span_all_sessions_of_a_visitor(client, tenant_with_key):
    tenant, _ = tenant_with_key
    later = _session(tenant, "v-1", at=T0 + timedelta(days=2))
    _say(later, "환불 되나요", at=T0 + timedelta(days=2))
    silent = _session(tenant, "v-1", at=T0)  # 가장 처음 왔지만 말없이 갔다
    _say(silent, "어서 오세요", at=T0, role=ChatMessage.ROLE_ASSISTANT)
    middle = _session(tenant, "v-1", at=T0 + timedelta(days=1))
    _say(middle, "  배송이\n언제 오나요 ", at=T0 + timedelta(days=1))

    assert _list(client, tenant) == [
        {"visitor_id": "v-1", "first_seen_at": T0.isoformat(), "first_message": "배송이 언제 오나요"}
    ]


@pytest.mark.django_db
def test_visitor_who_never_spoke_has_an_empty_first_message_and_a_long_one_is_cut(client, tenant_with_key):
    tenant, _ = tenant_with_key
    _session(tenant, "v-quiet", at=T0)
    long = _session(tenant, "v-long", at=T0)
    _say(long, "가" * 5000, at=T0)

    rows = {row["visitor_id"]: row for row in _list(client, tenant)}

    assert rows["v-quiet"]["first_message"] == "" and rows["v-quiet"]["first_seen_at"] == T0.isoformat()
    assert rows["v-long"]["first_message"] == "가" * 40


@pytest.mark.django_db
def test_other_tenants_and_test_sessions_do_not_leak_in(client, tenant_with_key):
    """같은 visitor_id 가 다른 조직·시험 대화에서 더 먼저 말했어도 섞이지 않는다."""
    tenant, _ = tenant_with_key
    other = Tenant.objects.create(name="다른 조직", slug="other-639")
    for foreign in (_session(other, "v-1", at=T0), _session(tenant, "v-1", at=T0, is_test=True)):
        _say(foreign, "섞이면 안 되는 말", at=T0)
    mine = _session(tenant, "v-1", at=T0 + timedelta(days=3))
    _say(mine, "내 첫 말", at=T0 + timedelta(days=3))

    assert _list(client, tenant) == [
        {"visitor_id": "v-1", "first_seen_at": (T0 + timedelta(days=3)).isoformat(), "first_message": "내 첫 말"}
    ]


@pytest.mark.django_db
def test_search_filters_and_query_count_does_not_grow_with_visitors(client, tenant_with_key):
    tenant, _ = tenant_with_key

    def add(visitor_id):
        _say(_session(tenant, visitor_id, at=T0), f"{visitor_id} 말", at=T0)

    add("kim-1")
    with CaptureQueriesContext(connection) as one:
        _list(client, tenant)
    for visitor_id in ("kim-2", "lee-1", "lee-2"):
        add(visitor_id)
    with CaptureQueriesContext(connection) as four:
        _list(client, tenant)

    assert len(four) == len(one)
    found = _list(client, tenant, "?search=KIM")
    assert [(r["visitor_id"], r["first_message"]) for r in found] == [("kim-1", "kim-1 말"), ("kim-2", "kim-2 말")]
