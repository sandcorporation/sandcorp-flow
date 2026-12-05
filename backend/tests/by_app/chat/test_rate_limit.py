"""공개 챗 메시지 한도의 연결(#714) — 규칙 수치, 429 응답, 키(visitor·tenant·클라이언트 IP).

창 세기 자체는 키트(kit_usage)가 시험한다.
"""
import pytest

from tests.usage_rows import set_limit


def _session(tenant, visitor_id):
    from apps.chat.models import ChatSession

    return ChatSession.objects.create(tenant_id=tenant.id, visitor_id=visitor_id)


def _send(client, session, **extra):
    return client.post(
        "/api/chat/message",
        {"session_id": str(session.id), "content": "hi"},
        content_type="application/json",
        **extra,
    )


def test_default_chat_limits(settings):
    """방문자 20 · 테넌트 300 · (테넌트, IP) 60, 모두 분당."""
    rules = {r["key"]: (r["limit"], r["scope"], r["window"]) for r in settings.SANDCORP_KIT["USAGE"]["RULES"]
             if r["key"].startswith("chat.")}

    assert rules == {
        "chat.visitor": (20, "key:visitor", "minute"),
        "chat.tenant": (300, "tenant", "minute"),
        "chat.ip": (60, "key:ip", "minute"),
    }


@pytest.mark.django_db
def test_message_over_rate_limit_returns_429_and_not_processed(client, tenant_with_key, settings):
    """방문자 한도 초과 메시지는 429로 거부되고 처리되지 않는다."""
    from apps.chat.models import ChatMessage

    set_limit(settings, "chat.visitor", 1)
    session = _session(tenant_with_key[0], "v-rl-int")

    assert _send(client, session).status_code == 202
    assert _send(client, session).status_code == 429
    assert ChatMessage.objects.filter(session=session, role=ChatMessage.ROLE_USER).count() == 1


@pytest.mark.django_db
def test_tenant_cap_counts_across_visitors(client, tenant_with_key, settings):
    set_limit(settings, "chat.tenant", 1)
    tenant, _ = tenant_with_key

    assert _send(client, _session(tenant, "v-t-1"), REMOTE_ADDR="203.0.113.1").status_code == 202
    assert _send(client, _session(tenant, "v-t-2"), REMOTE_ADDR="203.0.113.2").status_code == 429


@pytest.mark.django_db
def test_message_api_limits_by_forwarded_client_ip(client, tenant_with_key, settings):
    """세션(visitor)이 달라도 프록시 뒤 같은 클라이언트 IP(XFF 끝에서 신뢰 프록시 수)면 429(#696). 맨 왼쪽(위조 가능) 값은 믿지 않는다."""
    set_limit(settings, "chat.ip", 1)
    settings.TRUSTED_PROXY_COUNT = 1
    tenant, _ = tenant_with_key
    s1, s2, s3 = (_session(tenant, f"v-ip-{i}") for i in (1, 2, 3))

    def send(session, xff):
        return _send(client, session, HTTP_X_FORWARDED_FOR=xff)

    assert send(s1, "6.6.6.6, 203.0.113.50").status_code == 202
    assert send(s2, "7.7.7.7, 203.0.113.50").status_code == 429  # 왼쪽 값을 바꿔도 같은 IP
    assert send(s3, "6.6.6.6, 203.0.113.51").status_code == 202  # 끝 값이 다르면 다른 IP
