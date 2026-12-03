from typing import List
from django.utils import timezone
from ninja import Router, Schema
from django.http import StreamingHttpResponse

from apps.tenants.auth import member_auth
from apps.tenants.members import member_label
from apps.chat.sse import publish_hitl_message
from apps.events.store import record_event
from apps.events.types import ESCALATION_CLAIMED, ESCALATION_RESOLVED
from apps.escalation.transitions import Action, decide

escalation_router = Router(tags=["escalations"], auth=member_auth)


class MessageIn(Schema):
    content: str


class EscalationOut(Schema):
    id: str
    session_id: str
    trigger_type: str
    reason: str
    status: str
    created_at: str
    flow_id: str | None = None    # session.flow — 옛 세션은 null
    flow_name: str | None = None
    claimed_by_me: bool = False   # 내가 맡은 진행 중 상담 — 화면이 입력·입력 중 알림을 이것으로 연다(#382)
    visitor_id: str = ""          # 카드 이름 — 기계 id 대신 방문자를 보인다(#472). 읽기 전용
    claimed_by_name: str | None = None  # 맡은 사람(이름 → 이메일 → 「계정 …」) — 맡은 사람이 없으면 null. 같은 조직 팀원 모두에게 보인다(#472)


class EscalationMessageOut(Schema):
    id: str
    role: str
    content: str
    created_at: str


class ActionOut(Schema):
    status: str


class MessageSentOut(Schema):
    status: str
    message_id: str  # 저장한 메시지 id — 대화 재조회 응답의 id 와 같다(#490)


class DetailOut(Schema):
    detail: str


def _is_admin(membership) -> bool:
    from apps.tenants.models import Membership
    return membership.role == Membership.ROLE_ADMIN


def _locked_for(request, escalation_id: str, action: Action):
    """세션 → 넘김 순서로 잠가 다시 읽고 전이 판정을 붙인다(#382) → (esc|None, Denied|None)."""
    from apps.escalation.locks import assignee_id, lock_escalation

    esc = lock_escalation(escalation_id, tenant_id=request.auth.tenant.id)
    if esc is None:
        return None, None
    mine = assignee_id(esc)
    is_assignee = mine is not None and mine == request.auth.id
    return esc, decide(action, esc.status, is_assignee=is_assignee, is_admin=_is_admin(request.auth))


def _claimer_name(esc, viewer) -> str | None:
    """맡은 사람 이름 — 팀원 화면과 같은 규칙: 이름 → 이메일(관리자·본인에게만) → 「계정 …sub 끝 6자」(#472·#626)."""
    from django.core.exceptions import ObjectDoesNotExist

    try:
        membership = esc.claim.claimed_by
    except ObjectDoesNotExist:  # 아직 수락 전
        return None
    if membership is None:  # 멤버십이 지워진 뒤
        return None
    return member_label(membership.user, viewer)


def _claimed_by(esc):
    from django.core.exceptions import ObjectDoesNotExist

    try:
        return esc.claim.claimed_by_id
    except ObjectDoesNotExist:  # 아직 수락 전
        return None


@escalation_router.get("/", response=List[EscalationOut])
def list_escalations(request, flow_id: str | None = None):
    from apps.escalation.models import Escalation
    from apps.memory.services import parse_flow_id

    tenant = request.auth.tenant
    escalations = (
        Escalation.objects.filter(
            session__tenant_id=tenant.id,
            session__is_test=False,  # 시험 한 턴 세션은 넘김 콘솔에 섞지 않는다(#460)
            status__in=[Escalation.STATUS_PENDING, Escalation.STATUS_CLAIMED],
        )
        .select_related("session__flow", "claim__claimed_by__user")
        .order_by("-created_at")
    )
    if flow_id:
        flow_uuid = parse_flow_id(flow_id)
        if flow_uuid is None:
            return []
        escalations = escalations.filter(session__flow_id=flow_uuid)

    return [
        {
            "id": str(e.id),
            "session_id": str(e.session_id),
            "trigger_type": e.trigger_type,
            "reason": e.reason,
            "status": e.status,
            "created_at": e.created_at.isoformat(),
            "flow_id": str(e.session.flow_id) if e.session.flow_id else None,
            "flow_name": e.session.flow.name if e.session.flow else None,
            "claimed_by_me": _claimed_by(e) == request.auth.id,
            "visitor_id": e.session.visitor_id,
            "claimed_by_name": _claimer_name(e, request.auth),
        }
        for e in escalations
    ]


@escalation_router.post("/{escalation_id}/claim", response={200: ActionOut, 404: DetailOut, 409: DetailOut})
def claim_escalation(request, escalation_id: str):
    """대기 넘김을 수락한다 — 세션 → 넘김 순서로 잠가 takeover·AI 넘김과 직렬화한다(#382)."""
    from apps.escalation.models import Escalation, EscalationClaim
    from django.db import transaction

    tenant = request.auth.tenant
    with transaction.atomic():
        esc, denied = _locked_for(request, escalation_id, "claim")
        if esc is None:
            return 404, {"detail": "Not found"}
        if denied is not None:
            return denied.code, {"detail": denied.detail}
        EscalationClaim.objects.create(escalation=esc, claimed_by=request.auth)
        esc.status = Escalation.STATUS_CLAIMED
        esc.save(update_fields=["status"])
        # 콘솔 델타는 EscalationClaimed 이벤트의 console-bridge 소비자가 발행한다(issue 151).
        record_event(
            ESCALATION_CLAIMED, aggregate_id=str(esc.session_id), tenant_id=str(tenant.id),
            payload={"escalation_id": str(esc.id), "claimed_by": str(request.auth.id)},
        )

    return {"status": "claimed"}


@escalation_router.post(
    "/{escalation_id}/message", response={200: MessageSentOut, 403: DetailOut, 404: DetailOut, 409: DetailOut}
)
def send_message(request, escalation_id: str, body: MessageIn):
    """맡은 사람만, 진행 중(claimed)일 때만 보낸다(#370 — 전이 규칙은 transitions.decide)."""
    from django.db import transaction
    from apps.chat.models import ChatMessage
    from apps.tenants.models import TenantConfig

    with transaction.atomic():
        esc, denied = _locked_for(request, escalation_id, "message")
        if esc is None:
            return 404, {"detail": "Not found"}
        if denied is not None:
            return denied.code, {"detail": denied.detail}
        config = TenantConfig.objects.get(tenant_id=esc.session.tenant_id)
        saved = ChatMessage.objects.create(
            session=esc.session,
            role=ChatMessage.ROLE_HUMAN_AGENT,
            content=body.content,
        )
    publish_hitl_message(str(esc.session_id), body.content, config.agent_display_name)

    return {"status": "sent", "message_id": str(saved.id)}


@escalation_router.get("/{escalation_id}/messages", response={200: List[EscalationMessageOut], 404: DetailOut})
def get_escalation_messages(request, escalation_id: str):
    from apps.escalation.models import Escalation
    from apps.chat.models import ChatMessage

    tenant = request.auth.tenant
    try:
        esc = Escalation.objects.select_related("session").get(
            id=escalation_id, session__tenant_id=tenant.id
        )
    except Escalation.DoesNotExist:
        return 404, {"detail": "Not found"}

    messages = ChatMessage.objects.filter(session=esc.session).order_by("created_at")
    return 200, [
        {
            "id": str(m.id),
            "role": m.role,
            "content": m.content,
            "created_at": m.created_at.isoformat(),
        }
        for m in messages
    ]


@escalation_router.post(
    "/{escalation_id}/typing", response={200: ActionOut, 403: DetailOut, 404: DetailOut, 409: DetailOut}
)
def send_typing_indicator(request, escalation_id: str):
    """「상담원 입력 중」 — message 와 같은 판정(claimed + 맡은 사람, #382). 거절이면 방문자에게 안 간다."""
    from django.db import transaction
    from apps.chat.sse import get_redis_client
    import json

    with transaction.atomic():
        esc, denied = _locked_for(request, escalation_id, "typing")
        if esc is None:
            return 404, {"detail": "Not found"}
        if denied is not None:
            return denied.code, {"detail": denied.detail}

    r = get_redis_client()
    r.publish(
        f"session:{esc.session_id}",
        json.dumps({"type": "typing", "actor": "human_agent"}),
    )
    return 200, {"status": "ok"}


@escalation_router.post(
    "/{escalation_id}/resolve", response={200: ActionOut, 403: DetailOut, 404: DetailOut, 409: DetailOut}
)
def resolve_escalation(request, escalation_id: str):
    """진행 중 넘김을 맡은 사람(또는 Admin)이 AI에게 돌려준다(#370 — transitions.decide)."""
    from apps.escalation.models import Escalation
    from django.db import transaction

    tenant = request.auth.tenant
    with transaction.atomic():
        esc, denied = _locked_for(request, escalation_id, "resolve")
        if esc is None:
            return 404, {"detail": "Not found"}
        if denied is not None:
            return denied.code, {"detail": denied.detail}
        _finish(esc, tenant, Escalation.RESOLUTION_HANDOFF)

    return {"status": "resolved"}


@escalation_router.post(
    "/{escalation_id}/close", response={200: ActionOut, 403: DetailOut, 404: DetailOut, 409: DetailOut}
)
def close_escalation(request, escalation_id: str):
    """사람이 대화를 마친다(#471). 맡은 사람 또는 Admin, 대기 카드는 Admin 만 수락 없이 — 세션이 끝나고 방문자는 AI 로 돌아가지 않는다."""
    from apps.escalation.models import Escalation
    from django.db import transaction

    tenant = request.auth.tenant
    with transaction.atomic():
        esc, denied = _locked_for(request, escalation_id, "close")
        if esc is None:
            return 404, {"detail": "Not found"}
        if denied is not None:
            return denied.code, {"detail": denied.detail}
        _finish(esc, tenant, Escalation.RESOLUTION_CLOSED)

    return {"status": "closed"}


def _finish(esc, tenant, resolution: str) -> None:
    """넘김을 resolved 로 닫는다(잠근 트랜잭션 안). closed 는 세션도 끝낸다(ended_at — 다음 방문 연결은 새 세션)."""
    from apps.escalation.models import Escalation

    now = timezone.now()
    esc.status = Escalation.STATUS_RESOLVED
    esc.resolved_at = now
    esc.resolution = resolution
    esc.save(update_fields=["status", "resolved_at", "resolution"])
    session = esc.session
    session.is_hitl = False
    fields = ["is_hitl"]
    if resolution == Escalation.RESOLUTION_CLOSED:
        session.ended_at = now
        fields.append("ended_at")
    session.save(update_fields=fields)
    # 방문자 hitl_end/hitl_closed는 EscalationResolved 이벤트의 visitor-bridge 소비자가 발행한다(issue 151, #471).
    record_event(
        ESCALATION_RESOLVED, aggregate_id=str(session.id), tenant_id=str(tenant.id),
        payload={"escalation_id": str(esc.id), "resolution": resolution},
    )


@escalation_router.get("/stream", auth=None)
async def escalation_stream(request, token: str):
    """상담원 콘솔 SSE — hitl:{tenant} 채널을 async 구독해 라이브 이벤트를 전달한다(issue 212).

    async 뷰 + async redis(get_async_redis_client) + async generator로 한다 — sync 블로킹 스트림은
    uvicorn ASGI에서 streaming_content가 sync라 라이브 전달이 안 됐다(chat SSE의 async 전환과 동일 처리).
    """
    import json
    import asyncio
    from asgiref.sync import sync_to_async
    from django.http import HttpResponse
    from apps.chat.sse import get_async_redis_client
    from apps.tenants.auth import active_membership_for_token

    agent = await sync_to_async(active_membership_for_token)(token)
    if agent is None:
        return HttpResponse(status=401)

    channel = f"hitl:{agent.tenant_id}"

    async def _event_generator():
        r = get_async_redis_client()
        pubsub = r.pubsub()
        await pubsub.subscribe(channel)
        try:
            while True:
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if message is None:
                    yield ": keepalive\n\n"  # 프록시 idle 타임아웃 방지(주기 하트비트)
                    continue
                data = json.loads(message["data"])
                yield f"event: {data.get('type', 'message')}\ndata: {json.dumps(data)}\n\n"
        except (GeneratorExit, asyncio.CancelledError):
            pass
        finally:
            await pubsub.unsubscribe(channel)
            await pubsub.aclose()
            await r.aclose()

    response = StreamingHttpResponse(_event_generator(), content_type="text/event-stream")  # pyright: ignore[reportArgumentType]
    response["Cache-Control"] = "no-cache"
    response["X-Accel-Buffering"] = "no"
    return response
