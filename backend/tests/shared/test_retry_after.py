"""429 응답은 기다릴 시간을 알려 준다(#460) — ``Retry-After`` 헤더(초)와 본문 「N초 뒤에 다시…」."""
from __future__ import annotations

import re
import uuid

import pytest
from django.test import Client

from apps.core.retry import format_wait, format_wait_approx, retry_message
from tests.by_app.tenants.test_onboarding import _client_for, _create, _member, clear_onboarding_rate_limit  # noqa: F401 — 픽스처
from tests.by_app.flows.test_public_flow import _get, planted  # noqa: F401 — 픽스처
from tests.shared.test_try_session_api import _session, _start
from tests.usage_rows import set_limit


def test_wait_wording_uses_seconds_minutes_hours():
    assert format_wait(1) == "1초" and format_wait(45) == "45초"
    assert format_wait(60) == "1분" and format_wait(61) == "2분" and format_wait(3599) == "60분"
    assert format_wait(3600) == "1시간" and format_wait(7201) == "3시간"
    assert format_wait(0) == "1초"  # 0 이하는 1초로 올린다
    assert retry_message(30) == "30초 뒤에 다시 시도해 주세요."
    assert retry_message(30, "너무 빠릅니다.") == "너무 빠릅니다. 30초 뒤에 다시 시도해 주세요."


def test_approx_wait_wording_for_long_waits():
    assert format_wait_approx(30) == "약 1분" and format_wait_approx(61) == "약 2분"
    assert format_wait_approx(45 * 60) == "약 45분"
    assert format_wait_approx(3600) == "약 1시간" and format_wait_approx(5 * 3600 + 12 * 60) == "약 5시간 12분"
    assert format_wait_approx(5 * 3600 + 12 * 60 + 1) == "약 5시간 13분"  # 올림


def _retry_header(response) -> int:
    value = response["Retry-After"]
    assert re.fullmatch(r"[1-9]\d*", value), value
    return int(value)


@pytest.mark.django_db
def test_chat_message_429_tells_how_long(client, tenant_with_key, settings):
    from apps.chat.models import ChatSession

    set_limit(settings, "chat.visitor", 1)
    tenant, _ = tenant_with_key
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id=f"v-{uuid.uuid4().hex[:8]}")
    payload = {"session_id": str(session.id), "content": "x"}

    assert client.post("/api/chat/message", payload, content_type="application/json").status_code == 202
    resp = client.post("/api/chat/message", payload, content_type="application/json")

    assert resp.status_code == 429
    wait = _retry_header(resp)
    assert 1 <= wait <= 60
    assert resp.json()["detail"] == retry_message(wait, "메시지를 너무 빨리 보내고 있어요.")


@pytest.mark.django_db
def test_onboarding_429_tells_how_long(settings):
    settings.ONBOARDING_RATE_LIMIT_PER_HOUR = 1
    settings.TRUSTED_PROXY_COUNT = 1
    c = _client_for(_member("m_RETRY460"))
    ip = {"HTTP_X_FORWARDED_FOR": "198.51.100.77"}
    assert _create(c, name="", slug="x", **ip).status_code == 400  # 실패한 시도도 센다

    resp = _create(c, name="이름", slug="ok", **ip)

    assert resp.status_code == 429
    wait = _retry_header(resp)
    assert 1 <= wait <= 3600
    assert resp.json()["detail"] == retry_message(wait, "지금은 조직을 만들 수 없어요(이 연결에서 만든 조직이 많아요).")
    assert re.search(r"(분|시간) 뒤에 다시", resp.json()["detail"])  # 한 시간 창이라 초가 아니라 분·시간으로 읽힌다


@pytest.mark.django_db
def test_public_flow_429_tells_how_long(client, planted, settings):
    from apps.chat.sse import get_redis_client

    get_redis_client().delete(*get_redis_client().keys("ratelimit:public_flow:*") or ["_"])
    settings.PUBLIC_FLOW_RATE_LIMIT_PER_MINUTE = 1
    assert _get(client, "leakcorp", REMOTE_ADDR="203.0.113.50").status_code == 200

    resp = _get(client, "leakcorp", REMOTE_ADDR="203.0.113.50")

    assert resp.status_code == 429
    wait = _retry_header(resp)
    assert 1 <= wait <= 60
    assert resp.json()["detail"] == retry_message(wait, "요청이 너무 많습니다.")
    assert resp["Cache-Control"] == "no-store"


@pytest.mark.django_db
def test_try_ip_limit_429_carries_seconds_until_tomorrow():
    for _ in range(3):
        _session(ip="192.0.2.99")

    resp = _start(Client(), ip="192.0.2.99")

    assert resp.status_code == 429 and resp.json()["code"] == "try_ip_limit"
    wait = _retry_header(resp)
    assert 1 <= wait <= 24 * 3600
    # 본문에도 수치 대기 시간이 있다(#491) — 「내일」 같은 어림말이 아니라 「약 N시간 M분 뒤」
    assert resp.json()["detail"] == (
        f"오늘 이 네트워크에서 만들 수 있는 체험을 모두 만들었어요. {format_wait_approx(wait)} 뒤에 다시 시도해 주세요."
    )


def test_seconds_until_next_quota_day_counts_to_local_midnight(settings):
    import datetime as dt
    from zoneinfo import ZoneInfo

    from apps.tenants.try_session import seconds_until_next_quota_day

    settings.TRY_QUOTA_TIMEZONE = "Asia/Seoul"
    now = dt.datetime(2026, 12, 2, 23, 0, 0, tzinfo=ZoneInfo("Asia/Seoul"))

    assert seconds_until_next_quota_day(now) == 3600
