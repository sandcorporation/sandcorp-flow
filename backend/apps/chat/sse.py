import asyncio
import json
import logging
from typing import Any

import redis
from django.conf import settings

logger = logging.getLogger(__name__)


def get_redis_client() -> redis.Redis:
    return redis.from_url(settings.REDIS_URL)


def publish_token(session_id: str, content: str) -> None:
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({"type": "token", "content": content}))


def publish_done(session_id: str) -> None:
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({"type": "done"}))


def publish_error(session_id: str, message: str) -> None:
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({"type": "error", "message": message}))


def publish_hitl_start(session_id: str, agent_joined: bool = False) -> None:
    r = get_redis_client()
    payload: dict[str, Any] = {"type": "hitl_start"}
    if agent_joined:
        payload["agent_joined"] = True  # 상담원이 먼저 넘겨받았다 — 위젯은 「연결 중」 기다림 안내를 건너뛴다(#529)
    r.publish(f"session:{session_id}", json.dumps(payload))


def publish_hitl_joined(session_id: str) -> None:
    """상담원이 수락·넘겨받았다(#490) — 위젯은 「상담원 연결 중」을 「상담원이 함께합니다」로 바꾼다."""
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({"type": "hitl_joined"}))


def publish_hitl_message(session_id: str, content: str, agent_display_name: str = "상담원") -> None:
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({
        "type": "hitl_message",
        "content": content,
        "agent_display_name": agent_display_name,
    }))


def publish_hitl_end(session_id: str) -> None:
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({"type": "hitl_end"}))


def publish_hitl_closed(session_id: str) -> None:
    """사람이 대화를 마쳤다(#471) — 위젯은 「대화를 마쳤습니다」를 보이고 입력을 막는다."""
    r = get_redis_client()
    r.publish(f"session:{session_id}", json.dumps({"type": "hitl_closed"}))


# ── async 포트 (issue 193) — taskiq chat 워커·ASGI SSE가 쓴다. 채널·payload는 sync와 동일. ──
def get_async_redis_client():
    import redis.asyncio as aioredis

    return aioredis.from_url(settings.REDIS_URL)


async def apublish_token(session_id: str, content: str) -> None:
    r = get_async_redis_client()
    try:
        await r.publish(f"session:{session_id}", json.dumps({"type": "token", "content": content}))
    finally:
        await r.aclose()


async def apublish_done(session_id: str) -> None:
    r = get_async_redis_client()
    try:
        await r.publish(f"session:{session_id}", json.dumps({"type": "done"}))
    finally:
        await r.aclose()


async def apublish_error(session_id: str, message: str) -> None:
    r = get_async_redis_client()
    try:
        await r.publish(f"session:{session_id}", json.dumps({"type": "error", "message": message}))
    finally:
        await r.aclose()


# ── AI 스트림 세대(#568) ──
# 상담원이 넘겨받거나 상담이 끝나면 세대를 올린다(``ChatSession.save``). 돌고 있는 AI 턴의 발행은 상태를 조회한 때의
# 세대가 그대로일 때만 나간다 — 비교와 발행이 Redis 안에서 한 번에 일어나 그 사이에 끼어들 틈이 없다.
_AI_EPOCH_TTL_SECONDS = 24 * 60 * 60  # 한 AI 턴보다 훨씬 길면 된다
_PUBLISH_IF_CURRENT = (
    "if (redis.call('get', KEYS[1]) or '0') ~= ARGV[1] then return 0 end "
    "redis.call('publish', KEYS[2], ARGV[2]) return 1"
)


def _ai_epoch_key(session_id: str) -> str:
    return f"session:{session_id}:ai-epoch"


def close_ai_stream(session_id: str) -> None:
    """이미 돌고 있는 AI 턴의 발행을 끊는다. Redis 가 안 닿으면 발행도 안 되므로 기록만 하고 넘긴다."""
    try:
        with get_redis_client().pipeline() as pipe:
            pipe.incr(_ai_epoch_key(session_id))
            pipe.expire(_ai_epoch_key(session_id), _AI_EPOCH_TTL_SECONDS)
            pipe.execute()
    except redis.RedisError:
        logger.warning("AI 스트림 세대를 올리지 못했습니다(session=%s)", session_id, exc_info=True)


async def aai_stream_epoch(session_id: str) -> str:
    r = get_async_redis_client()
    try:
        value = await r.get(_ai_epoch_key(session_id))
        return value.decode() if value else "0"
    finally:
        await r.aclose()


async def apublish_if_current(session_id: str, epoch: str, payload: dict[str, str]) -> bool:
    """세대가 ``epoch`` 그대로면 발행하고 True. 올라갔으면(넘겨받음·끝남) 아무것도 내지 않고 False."""
    r = get_async_redis_client()
    try:
        sent = await r.eval(  # pyright: ignore[reportGeneralTypeIssues]
            _PUBLISH_IF_CURRENT, 2, _ai_epoch_key(session_id), f"session:{session_id}", epoch, json.dumps(payload))
        return bool(sent)
    finally:
        await r.aclose()


async def asubscribe(session_id: str):
    """session 채널을 async 구독해 메시지(dict)를 yield한다(ASGI SSE generator용)."""
    r = get_async_redis_client()
    pubsub = r.pubsub()
    await pubsub.subscribe(f"session:{session_id}")
    try:
        async for message in pubsub.listen():
            if message.get("type") == "message":
                yield json.loads(message["data"])
    finally:
        await pubsub.unsubscribe(f"session:{session_id}")
        await pubsub.aclose()
        await r.aclose()


def publish_hitl_new(tenant_id: str, session_id: str, reason: str = "") -> None:
    r = get_redis_client()
    r.publish(f"hitl:{tenant_id}", json.dumps({"type": "hitl_new", "session_id": session_id, "reason": reason}))


def publish_visitor_message(tenant_id: str, session_id: str, content: str, message_id: str = "") -> None:
    """방문자 말을 콘솔(hitl 채널)에 낸다. ``message_id`` 는 대화 재조회 응답의 id 와 같다 — 콘솔이 id 로 합친다(#490)."""
    r = get_redis_client()
    r.publish(f"hitl:{tenant_id}", json.dumps({
        "type": "visitor_message",
        "session_id": session_id,
        "content": content,
        "message_id": message_id,
    }))


def publish_console_delta(tenant_id: str, delta_type: str, session_id: str) -> None:
    """어드민 세션 콘솔의 라이브 갱신 델타를 발행한다(console-bridge 소비자용 — issue 148).

    HitlTab이 이미 구독하는 hitl_new/hitl_claimed/hitl_resolved 형태라 목록을 재정렬·갱신한다.
    """
    r = get_redis_client()
    r.publish(f"hitl:{tenant_id}", json.dumps({"type": delta_type, "session_id": session_id}))


def publish_session_connected(tenant_id: str, session_id: str) -> None:
    """방문자 SSE 연결 시작을 어드민 콘솔에 알린다(presence 실시간 push — issue 138)."""
    r = get_redis_client()
    r.publish(f"hitl:{tenant_id}", json.dumps({"type": "session_connected", "session_id": session_id}))


def publish_session_disconnected(tenant_id: str, session_id: str) -> None:
    """방문자 SSE 연결 종료를 어드민 콘솔에 알린다(presence 실시간 push — issue 138)."""
    r = get_redis_client()
    r.publish(f"hitl:{tenant_id}", json.dumps({"type": "session_disconnected", "session_id": session_id}))


def sse_event_stream(session_id: str, welcome_message: str = "", history=None, is_hitl: bool = False, brand_name: str = "", tenant_id: str = "", agent_joined: bool = False):
    import uuid
    from apps.chat import presence

    r = get_redis_client()
    pubsub = r.pubsub()
    pubsub.subscribe(f"session:{session_id}")
    connected_payload: dict[str, Any]
    # presence: 이 연결을 참조 계수로 등록(직접 ZADD = 하트비트, 진실원천). VisitorConnected는
    # 세션의 '첫' 연결(0→1)에서만 발행한다 — 새로고침으로 옛/새 연결이 겹쳐도 콘솔이 유휴로
    # 뒤집히지 않게(EventBus ephemeral → presence-bridge가 콘솔 델타로 — issue 150).
    conn_id = uuid.uuid4().hex
    if tenant_id:
        from apps.events.signals import publish_presence
        from apps.events.types import VISITOR_CONNECTED

        if presence.register_connection(tenant_id, session_id, conn_id):
            publish_presence(VISITOR_CONNECTED, tenant_id, session_id)
    connected_payload = {"session_id": session_id}
    # 브랜드 텍스트는 신규/재연결 무관하게 항상 헤더에 표시한다.
    if brand_name:
        connected_payload["brand_name"] = brand_name
    if history is not None:
        connected_payload["history"] = history
        if is_hitl:
            connected_payload["is_hitl"] = True
            if agent_joined:
                connected_payload["agent_joined"] = True  # 다시 붙어도 「상담원 연결 중」으로 돌아가지 않게(#529)
    elif welcome_message:
        connected_payload["welcome_message"] = welcome_message
    try:
        yield f"event: connected\ndata: {json.dumps(connected_payload)}\n\n"
        while True:
            message = pubsub.get_message(timeout=1.0)
            if message is None:
                # keepalive: SSE comment (ignored by clients). If client disconnected,
                # this yield raises BrokenPipeError, freeing the gunicorn worker.
                if tenant_id:
                    presence.touch_connection(tenant_id, session_id, conn_id)  # 하트비트 + 연결 TTL 갱신
                yield ": keepalive\n\n"
                continue
            if message["type"] != "message":
                continue
            data = json.loads(message["data"])
            event_type = data.get("type", "token")
            yield f"event: {event_type}\ndata: {json.dumps(data)}\n\n"
    except (GeneratorExit, BrokenPipeError, OSError):
        pass
    finally:
        pubsub.unsubscribe(f"session:{session_id}")
        pubsub.close()
        if tenant_id:
            from apps.events.signals import publish_presence
            from apps.events.types import VISITOR_DISCONNECTED

            # 세션의 '마지막' 연결(1→0)에서만 disconnect를 낸다 — 새로고침으로 옛 연결이
            # 늦게 닫혀도 새 연결이 살아있으면 콘솔을 유휴로 뒤집지 않는다.
            if presence.unregister_connection(tenant_id, session_id, conn_id):
                publish_presence(VISITOR_DISCONNECTED, tenant_id, session_id)


async def asse_event_stream(session_id: str, welcome_message: str = "", history=None, is_hitl: bool = False, brand_name: str = "", tenant_id: str = "", agent_joined: bool = False):
    """ASGI용 async SSE generator (issue 195) — sse_event_stream의 async 대응.

    pubsub은 async redis, presence·publish_presence(sync)는 sync_to_async로. uvicorn 이벤트루프를
    막지 않고 토큰을 흘린다. 클라이언트 disconnect는 GeneratorExit/CancelledError로 정리된다.
    """
    import uuid
    from asgiref.sync import sync_to_async
    from apps.chat import presence

    r = get_async_redis_client()
    pubsub = r.pubsub()
    await pubsub.subscribe(f"session:{session_id}")
    conn_id = uuid.uuid4().hex
    if tenant_id:
        from apps.events.signals import publish_presence
        from apps.events.types import VISITOR_CONNECTED
        if await sync_to_async(presence.register_connection)(tenant_id, session_id, conn_id):
            await sync_to_async(publish_presence)(VISITOR_CONNECTED, tenant_id, session_id)

    connected_payload: dict[str, Any] = {"session_id": session_id}
    if brand_name:
        connected_payload["brand_name"] = brand_name
    if history is not None:
        connected_payload["history"] = history
        if is_hitl:
            connected_payload["is_hitl"] = True
            if agent_joined:
                connected_payload["agent_joined"] = True  # 다시 붙어도 「상담원 연결 중」으로 돌아가지 않게(#529)
    elif welcome_message:
        connected_payload["welcome_message"] = welcome_message
    try:
        yield f"event: connected\ndata: {json.dumps(connected_payload)}\n\n"
        while True:
            message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
            if message is None:
                if tenant_id:
                    await sync_to_async(presence.touch_connection)(tenant_id, session_id, conn_id)
                yield ": keepalive\n\n"
                continue
            data = json.loads(message["data"])
            event_type = data.get("type", "token")
            yield f"event: {event_type}\ndata: {json.dumps(data)}\n\n"
    except (GeneratorExit, asyncio.CancelledError):
        pass
    finally:
        await pubsub.unsubscribe(f"session:{session_id}")
        await pubsub.aclose()
        await r.aclose()
        if tenant_id:
            from apps.events.signals import publish_presence
            from apps.events.types import VISITOR_DISCONNECTED
            if await sync_to_async(presence.unregister_connection)(tenant_id, session_id, conn_id):
                await sync_to_async(publish_presence)(VISITOR_DISCONNECTED, tenant_id, session_id)
