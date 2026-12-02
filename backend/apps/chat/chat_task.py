"""chat 1턴 taskiq 태스크 + dispatch 어댑터 (issue 194, ADR-0024). 한 턴은 흐름 실행기로 돈다(#72, ADR-0027).

기존 Celery run_chat_agent_task의 async 대응. 세션 직렬화(락)·하드 timeout·at-most-once·예외 시
publish_error는 여기서, graceful/백프레셔는 taskiq가 제공. 뷰는 dispatch_chat만 안다(전송·큐 구현
교체가 국소적).
"""
import asyncio

from config.taskiq_broker import broker

CHAT_HARD_TIMEOUT = 120  # session_lock TTL과 정렬


@broker.task
async def chat_task(session_id: str, user_message: str, message_id: str = "") -> None:
    from asgiref.sync import sync_to_async

    from apps.chat.models import ChatSession
    from apps.chat.session_lock import aacquire, arelease
    from apps.flows.chat_turn import run_chat_turn_async
    from apps.chat.sse import apublish_error

    if not await aacquire(session_id):
        return  # 같은 세션이 이미 실행 중(직렬화) — 드롭. at-most-once.
    try:
        session = await sync_to_async(ChatSession.objects.get)(id=session_id)
        if session.ended_at is not None or session.is_hitl:
            # 큐에서 기다리는 사이 상담이 끝났거나 사람이 넘겨받았다(#488) — 늦게 시작한 AI 턴은 버린다.
            if session.is_hitl and session.ended_at is None:
                # 보낸 순간엔 AI 상담이라 콘솔 실시간으로 안 갔다 — 버리는 대신 콘솔에 방문자 말을 낸다(#528).
                from apps.chat.sse import publish_visitor_message

                await sync_to_async(publish_visitor_message)(
                    str(session.tenant_id), session_id, user_message, message_id
                )
            return
        if not await sync_to_async(_admit_turn)(session):
            await _pause_politely(session)
            return
        await asyncio.wait_for(run_chat_turn_async(session, user_message), timeout=CHAT_HARD_TIMEOUT)
    except Exception:  # noqa: BLE001 — 비멱등 스트리밍이라 재시도 안 함, 사용자에게 알리고 재전송 유도
        await apublish_error(session_id, "응답 생성 중 오류가 발생했습니다. 다시 시도해 주세요.")
    finally:
        await arelease(session_id)


def _admit_turn(session) -> bool:
    """체험 한도(#41): 플랫폼 키로 도는 테넌트면 이 턴을 1 차감한다. 남은 턴·키가 없으면 False."""
    from apps.tenants.models import TenantConfig
    from apps.tenants.trial import admit_turn

    return admit_turn(TenantConfig.objects.get(tenant_id=session.tenant_id))


async def _pause_politely(session) -> None:
    """들이지 못한 턴 — 방문자에게는 내부 사정(한도·키) 없이 정중한 답 하나만 보낸다."""
    from apps.chat.models import ChatMessage
    from apps.chat.sse import apublish_done, apublish_token
    from apps.tenants.trial import VISITOR_PAUSED_MESSAGE

    await ChatMessage.objects.acreate(
        session=session, role=ChatMessage.ROLE_ASSISTANT, content=VISITOR_PAUSED_MESSAGE
    )
    sid = str(session.id)
    await apublish_token(sid, VISITOR_PAUSED_MESSAGE)
    await apublish_done(sid)


async def dispatch_chat(session_id: str, user_message: str, message_id: str = "") -> None:
    """뷰가 호출하는 dispatch 어댑터 — chat 1턴을 taskiq 워커로 enqueue한다.

    ``message_id`` 는 저장한 방문자 말의 id — 턴이 버려져도 콘솔이 같은 id 로 합친다(#528)."""
    await chat_task.kiq(session_id, user_message, message_id)
