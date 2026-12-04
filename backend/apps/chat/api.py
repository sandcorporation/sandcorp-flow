from typing import TYPE_CHECKING, Any
from django.core.exceptions import ValidationError as DjangoValidationError
from ninja import Router, Schema
from django.http import HttpResponse, StreamingHttpResponse
from apps.chat.models import ChatSession, ChatMessage
from apps.tenants.auth import tenant_key_auth

if TYPE_CHECKING:
    from apps.flows.models import Flow
    from apps.tenants.models import Tenant

chat_router = Router(tags=["chat"])


class MessageIn(Schema):
    session_id: str
    content: str


class IdentityIn(Schema):
    visitor_id: str


@chat_router.post("/identity", auth=tenant_key_auth)
def issue_identity_hash(request, body: IdentityIn):
    """TENANT_KEY 인증으로 visitor_id의 검증 해시를 발급한다(유저당 1회, 캐시 가능)."""
    from apps.chat.identity import compute_identity_hash

    tenant = request.auth
    return {
        "visitor_id": body.visitor_id,
        "hash": compute_identity_hash(str(tenant.id), body.visitor_id),
    }


def _widget_flow(slug: str, flow: str) -> "tuple[Tenant, Flow | None] | None":
    """위젯 주소를 (테넌트, 흐름)으로 푼다(sync). ``flow``(embed_key)가 없으면 기본 흐름(없을 수 있다).

    slug가 없거나, 키가 없거나·임베드 꺼짐·보관·미배포·다른 테넌트 키면 모두 None — 부르는 쪽은 같은 404를 낸다(ADR-0034).
    """
    from apps.flows.models import Flow
    from apps.tenants.models import Tenant

    tenant = Tenant.resolve_slug(slug)
    if not tenant:
        return None
    if not flow:
        return tenant, Flow.default_for(tenant.id)
    keyed = Flow.open_by_key(tenant.id, flow)
    return (tenant, keyed) if keyed else None


@chat_router.get("/stream")
async def stream(request, slug: str, visitor_id: str = "", hash: str = "", flow: str = ""):
    from asgiref.sync import sync_to_async
    from apps.chat.sse import asse_event_stream

    resolved = await sync_to_async(_widget_flow)(slug, flow)
    if not resolved:
        return StreamingHttpResponse(status=404)
    tenant, chat_flow = resolved
    if not visitor_id:
        return StreamingHttpResponse(status=400)

    # 신원검증 토글이 켜진 Tenant는 유효한 HMAC 해시가 있어야 visitor_id 위조를 막는다.
    config = await sync_to_async(lambda: getattr(tenant, "config", None))()
    if config and config.require_identity_verification:
        from apps.chat.identity import verify_identity
        if not verify_identity(str(tenant.id), visitor_id, hash):
            return StreamingHttpResponse(status=401)

    # 세션 재사용 키는 (tenant, visitor, flow) — 같은 방문자라도 흐름마다 대화가 따로다(ADR-0034).
    # 동시 첫 연결은 부분 유일 제약(chat_session_one_open_per_visitor_flow)이 둘째 INSERT 를 막고, get_or_create 가
    # 그 IntegrityError 를 받아 첫째 세션을 다시 조회한다(#416). 조회 키와 제약의 칸·조건을 함께 바꾼다.
    session, _ = await ChatSession.objects.aget_or_create(
        tenant_id=tenant.id,
        visitor_id=visitor_id,
        flow=chat_flow,
        ended_at=None,
        is_test=False,
        defaults={"opened_by_key": bool(flow)},
    )

    existing = await sync_to_async(_timeline)(session)
    welcome = config.welcome_message if config else ""
    stream_kwargs: dict[str, Any]
    # 메시지가 없어도 사람이 맡은 상담이면 그 상태를 싣는다(#585) — 위젯은 history(빈 목록 포함)가 있는 connected 에서 읽는다.
    if existing or session.is_hitl:
        # 환영 인사는 저장하지 않는다 — history 맨 앞에 붙여야 다시 붙거나 새로고침한 화면에도 남는다(#612).
        greeting = [{"role": "assistant", "content": welcome}] if welcome else []
        stream_kwargs = {"history": greeting + existing, "is_hitl": session.is_hitl}
        if session.is_hitl:
            stream_kwargs["agent_joined"] = await sync_to_async(_agent_joined)(session)
    else:
        stream_kwargs = {"welcome_message": welcome}
    if config and config.brand_name:
        stream_kwargs["brand_name"] = config.brand_name
    # presence: 이 SSE 연결을 어드민 콘솔 활성 계층에 반영(issue 138).
    stream_kwargs["tenant_id"] = str(tenant.id)

    response = StreamingHttpResponse(
        asse_event_stream(str(session.id), **stream_kwargs),  # pyright: ignore[reportArgumentType]
        content_type="text/event-stream",
    )
    response["Cache-Control"] = "no-cache"
    response["X-Accel-Buffering"] = "no"
    response["X-Session-Id"] = str(session.id)
    return response


@chat_router.get("/resolve", response={200: dict, 404: dict}, auth=None)
def resolve_widget(request, slug: str, flow: str = ""):
    """공개 위젯 진입 가드 — 위젯 주소가 열려 있으면 200(+공개 브랜드·흐름 이름), 아니면 404.

    위젯이 렌더 전에 호출해, 유효하지 않은 주소면 챗 셸 대신 안내를 띄운다(EventSource는 HTTP
    상태를 못 읽어 404와 일시 오류를 구분 못 하므로, 사전 검증이 필요하다). ``flow``는 키 주소의 embed_key다.
    없는 slug·닫힌 키는 모두 같은 404 몸통이다.
    """
    resolved = _widget_flow(slug, flow)
    if not resolved:
        return 404, {"detail": "열려 있지 않은 상담 주소입니다.", "code": "widget_not_found"}
    tenant, chat_flow = resolved
    config = getattr(tenant, "config", None)
    return 200, {
        "brand_name": (config.brand_name if config else ""),
        "flow_name": chat_flow.name if chat_flow else "",
        # 배포한 버전이 없는 기본 흐름이면 false — 위젯은 플랫폼 기본 흐름으로 답하지 않고 「아직 준비 중」으로 닫는다(#463).
        "ready": _flow_ready(chat_flow),
        # 신원 확인을 쓰는 조직인가 — 위젯은 첫 연결이 실패했을 때 이 값이 true 일 때만 「?hash=값 이 필요합니다」를 보인다(#529).
        "identity_required": bool(config and config.require_identity_verification),
    }


def _flow_ready(flow: "Flow | None") -> bool:
    """답할 배포 버전이 있는가. 흐름이 아예 없는 옛 조직은 늘 플랫폼 기본 흐름으로 답하므로 준비된 것으로 본다."""
    return flow is None or flow.deployed_version_id is not None


def _agent_joined(session: ChatSession) -> bool:
    """활성 넘김을 상담원이 수락했는가(claimed — 넘겨받기로 만든 넘김도 claimed). 다시 붙은 위젯이 수락 상태를 잇는다(#529)."""
    from apps.escalation.models import Escalation

    return Escalation.objects.filter(session=session, status=Escalation.STATUS_CLAIMED).exists()


def _timeline(session: ChatSession) -> list[dict[str, str]]:
    """대화 말과 상담 사건(요청·입장·AI 에게 넘김)을 일어난 시각 순서로(#670). 사건은 ``role: system`` + ``kind`` 이고
    문구는 위젯이 고른다. 상담원이 먼저 넘겨받은 상담에는 요청 사건이 없다. 사람이 대화를 마친 세션은 다시 붙지 않는다(#471).
    """
    from apps.escalation.models import Escalation

    entries = [
        (m.created_at, {"role": m.role, "content": m.content})
        for m in ChatMessage.objects.filter(session=session).order_by("created_at")
    ]
    for esc in Escalation.objects.filter(session=session).select_related("claim"):
        claim = getattr(esc, "claim", None)  # 수락 전·수락 없이 끝낸 상담에는 없다
        events = (
            ("hitl_waiting", esc.created_at if esc.trigger_type != Escalation.TRIGGER_AGENT else None),
            ("hitl_joined", claim.claimed_at if claim else None),
            ("hitl_ended", esc.resolved_at),
        )
        entries += [(at, {"role": "system", "kind": kind}) for kind, at in events if at]
    entries.sort(key=lambda entry: entry[0])
    return [item for _, item in entries]


def _flow_closed(session: ChatSession) -> bool:
    """키 주소로 연 세션의 흐름이 닫혔는가(임베드 꺼짐·보관). 기본 흐름 주소로 연 세션은 막지 않는다."""
    from apps.flows.models import Flow

    if not session.opened_by_key or session.flow_id is None:
        return False
    flow = Flow.objects.filter(pk=session.flow_id).first()
    return flow is None or not flow.embeddable


def _flow_not_ready(session: ChatSession) -> bool:
    """아직 배포한 버전이 없는 흐름의 세션인가(#463). 이미 버전에 고정된 대화·시험 세션은 막지 않는다."""
    from apps.flows.models import Flow

    if session.flow_version_id is not None or session.is_test:
        return False
    flow = (
        Flow.objects.filter(pk=session.flow_id).first()
        if session.flow_id is not None
        else Flow.default_for(session.tenant_id)
    )
    return not _flow_ready(flow)


@chat_router.post("/message", response={202: dict, 403: dict, 404: dict, 429: dict})
async def send_message(request, body: MessageIn, response: HttpResponse):
    from django.conf import settings
    from asgiref.sync import sync_to_async
    from apps.chat.rate_limit import allow_message, retry_after
    from apps.core.retry import retry_message

    try:
        # 시험 한 턴(is_test)은 이 공개 경로로 받지 않는다 — 체험 하루 비용 누적을 비켜 가지 못하게. 세션 없음과 같은 응답(#460).
        session = await ChatSession.objects.aget(id=body.session_id, ended_at=None, is_test=False)
    except (ChatSession.DoesNotExist, DjangoValidationError, ValueError):  # 비었거나 UUID 모양이 아닌 id 도 「세션 없음」(#459)
        return 404, {"detail": "상담 세션을 찾을 수 없습니다. 새로고침한 뒤 다시 시도해 주세요.", "code": "session_not_found"}
    if await sync_to_async(_flow_closed)(session):
        # 위젯은 「지금 열려 있지 않은 상담입니다」를 보이고 입력을 막는다. 사유 코드는 문구와 따로 굳는다(#491).
        return 403, {"detail": "지금 열려 있지 않은 상담입니다.", "code": "flow_not_open"}
    if await sync_to_async(_flow_not_ready)(session):
        return 403, {"detail": "아직 준비 중인 상담입니다.", "code": "flow_not_ready"}  # 배포 전 흐름 — 위젯은 「아직 준비 중입니다」를 보이고 입력을 막는다(#463)

    from apps.tenants.onboarding import client_ip

    limits = dict(
        per_visitor=settings.CHAT_RATE_LIMIT_PER_VISITOR,
        per_tenant=settings.CHAT_RATE_LIMIT_PER_TENANT,
        per_ip=settings.CHAT_RATE_LIMIT_PER_IP,
        ip=client_ip(request),  # visitor_id 는 클라이언트가 정한다 — 프록시 뒤 실제 IP 로도 센다(#696)
    )
    if not await sync_to_async(allow_message)(str(session.tenant_id), session.visitor_id, **limits):
        wait = await sync_to_async(retry_after)(str(session.tenant_id), session.visitor_id, **limits)
        response["Retry-After"] = str(wait)
        return 429, {"detail": retry_message(wait, "메시지를 너무 빨리 보내고 있어요.")}

    saved = await ChatMessage.objects.acreate(
        session=session,
        role=ChatMessage.ROLE_USER,
        content=body.content,
    )

    if session.is_hitl:
        from apps.chat.sse import publish_visitor_message
        await sync_to_async(publish_visitor_message)(
            str(session.tenant_id), str(session.id), body.content, str(saved.id)
        )
    else:
        from apps.chat.chat_task import dispatch_chat
        await dispatch_chat(str(session.id), body.content, str(saved.id))  # taskiq 워커로 1턴 enqueue(issue 194/195)

    return 202, {"status": "processing"}
