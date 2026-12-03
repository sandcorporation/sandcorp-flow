"""상담 세션 읽기 서비스 — 세션 콘솔 API와 MCP 읽기 도구가 같은 쿼리를 쓴다(#77).

시험 한 턴 세션(``is_test``)은 어느 쪽에도 나오지 않는다. 모든 함수 첫 인자는 ``tenant_id``.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from django.core.exceptions import ValidationError
from django.db.models import Max, Min, OuterRef, Q, Subquery
from django.db.models.functions import Left

from apps.chat import presence
from apps.chat.models import ChatMessage, ChatSession
from apps.escalation.models import Escalation


@dataclass(frozen=True)
class SessionRow:
    session_id: str
    visitor_id: str
    is_hitl: bool
    escalation_status: str  # "" | pending | claimed (활성 escalation이 있으면 그 상태)
    active: bool  # presence(SSE 연결됨)
    created_at: datetime
    last_activity: datetime
    tier: int  # 0 대기 escalation → 1 처리 중 → 2 활성 → 3 나머지
    flow_id: str | None = None  # ChatSession.flow — 옛 세션은 None
    flow_name: str | None = None
    ended_at: datetime | None = None  # 대화가 끝난 시각 — 다른 상담원이 끝낸 것도 목록이 안다(#576)
    first_message: str = ""  # 손님의 첫 말(앞 40자) — 같은 손님의 두 줄을 가른다(#576)


FIRST_MESSAGE_CHARS = 40
FIRST_MESSAGE_FETCH_CHARS = 120  # DB 에서 이만큼만 가져와 공백을 접은 뒤 40자로 자른다 — 긴 첫 말 전체를 끌어오지 않는다(#597)


def parse_flow_id(value: str | None) -> uuid.UUID | None:
    """흐름 필터 인자 → UUID. 비었거나 UUID가 아니면 None."""
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


def list_session_rows(
    tenant_id: uuid.UUID | str,
    *,
    since: datetime,
    until: datetime | None = None,
    pin_live: bool = True,
    status: str = "all",
    flow_id: str | None = None,
) -> list[SessionRow]:
    """세션 목록 — 계층(대기→처리 중→활성→나머지) 우선, 같은 계층 안에서는 최근 활동순.

    ``pin_live``면 escalation·활성 세션은 기간 밖이라도 포함한다(콘솔 기본, issue 139).
    ``status``: ``all`` | ``escalated``(대기·처리 중 escalation) | ``active``(연결 중).
    ``flow_id``: 그 흐름의 세션만. 잘못된 id·남의 흐름 id는 빈 목록(존재 여부를 흘리지 않는다).
    """
    flow_filter = parse_flow_id(flow_id)
    if flow_id and flow_filter is None:
        return []
    esc_map = {
        str(sid): st
        for sid, st in Escalation.objects.filter(
            session__tenant_id=tenant_id,
            status__in=[Escalation.STATUS_PENDING, Escalation.STATUS_CLAIMED],
        ).values_list("session_id", "status")
    }
    active_ids = presence.active_sessions(str(tenant_id))
    window = Q(created_at__gte=since)
    if until is not None:
        window &= Q(created_at__lt=until)
    if pin_live:
        window |= Q(id__in=set(esc_map) | active_ids)
    qs = (
        ChatSession.objects.filter(tenant_id=tenant_id, is_test=False)
        .filter(window)
        .select_related("flow")
        .annotate(
            last_msg=Max("messages__created_at"),
            first_msg=Subquery(
                ChatMessage.objects.filter(session=OuterRef("pk"), role=ChatMessage.ROLE_USER).order_by("created_at", "id")
                .annotate(head=Left("content", FIRST_MESSAGE_FETCH_CHARS)).values("head")[:1]
            ),
        )
    )
    if flow_filter is not None:
        qs = qs.filter(flow_id=flow_filter)

    def tier(sid: str) -> int:
        st = esc_map.get(sid)
        if st == Escalation.STATUS_PENDING:
            return 0
        if st == Escalation.STATUS_CLAIMED:
            return 1
        return 2 if sid in active_ids else 3

    rows: list[SessionRow] = []
    for s in qs:
        sid = str(s.id)
        if status == "escalated" and sid not in esc_map:
            continue
        if status == "active" and sid not in active_ids:
            continue
        last = getattr(s, "last_msg", None) or s.created_at  # .annotate() 동적 필드
        rows.append(SessionRow(sid, s.visitor_id, s.is_hitl, esc_map.get(sid, ""), sid in active_ids, s.created_at, last, tier(sid),
                        str(s.flow_id) if s.flow_id else None, s.flow.name if s.flow else None, s.ended_at,
                        _excerpt(getattr(s, "first_msg", None))))
    rows.sort(key=lambda r: r.last_activity, reverse=True)
    rows.sort(key=lambda r: r.tier)  # stable
    return rows


def _excerpt(content: str | None) -> str:
    """첫 말 앞부분 — 공백을 접고 ``FIRST_MESSAGE_CHARS`` 까지."""
    return " ".join((content or "").split())[:FIRST_MESSAGE_CHARS]


def get_session(tenant_id: uuid.UUID | str, session_id: str) -> ChatSession | None:
    """운영 세션 하나. 다른 테넌트·시험 세션·잘못된 id는 None."""
    try:
        return ChatSession.objects.select_related("flow_version__flow", "flow").get(id=session_id, tenant_id=tenant_id, is_test=False)
    except (ChatSession.DoesNotExist, ValidationError):
        return None


def session_messages(session: ChatSession, *, offset: int = 0, limit: int | None = None) -> list[ChatMessage]:
    qs = ChatMessage.objects.filter(session=session).order_by("created_at", "id")
    return list(qs[offset:] if limit is None else qs[offset : offset + limit])


def session_escalations(session: ChatSession) -> list[Escalation]:
    """이 세션의 사람 넘김 이력(해결된 것 포함, 오래된 순)."""
    return list(Escalation.objects.filter(session=session).order_by("created_at"))


def visitor_ids(tenant_id: uuid.UUID, search: str | None = None) -> list[str]:
    """이 테넌트의 방문자 식별값(시험 세션 제외, 중복 없음). 방문자 화면 API와 MCP 읽기 도구가 같이 쓴다."""
    qs = ChatSession.objects.filter(tenant_id=tenant_id, is_test=False)
    if search:
        qs = qs.filter(visitor_id__icontains=search)
    return sorted(set(qs.values_list("visitor_id", flat=True)))


@dataclass(frozen=True)
class VisitorSummary:
    visitor_id: str
    first_seen_at: datetime  # 가장 이른 대화의 시작
    first_message: str  # 모든 대화를 통틀어 처음 한 말의 앞부분, 말이 없었으면 ""


def visitor_summaries(tenant_id: uuid.UUID, search: str | None = None) -> list[VisitorSummary]:
    """손님 목록(``visitor_ids`` 순서)에 첫 방문·첫 말을 붙인다(#639). 손님 수와 무관하게 쿼리 두 번."""
    sessions = ChatSession.objects.filter(tenant_id=tenant_id, is_test=False)
    said = ChatMessage.objects.filter(session__tenant_id=tenant_id, session__is_test=False, role=ChatMessage.ROLE_USER)
    if search:
        sessions = sessions.filter(visitor_id__icontains=search)
        said = said.filter(session__visitor_id__icontains=search)
    first_seen = dict(sessions.values_list("visitor_id").annotate(first=Min("created_at")))
    first_said = dict(
        said.order_by("session__visitor_id", "created_at", "id")
        .distinct("session__visitor_id")  # 손님마다 가장 이른 한 줄(Postgres DISTINCT ON)
        .values_list("session__visitor_id", Left("content", FIRST_MESSAGE_FETCH_CHARS))
    )
    return [VisitorSummary(vid, first_seen[vid], _excerpt(first_said.get(vid))) for vid in sorted(first_seen)]


def visitor_memories(tenant_id: uuid.UUID, visitor_id: str) -> list[dict[str, str]]:
    """방문자 기억 항목 ``{id, key, value}``. 방문자 화면 API와 MCP 읽기 도구가 같이 쓴다."""
    from apps.memory.models import VisitorMemory

    rows = VisitorMemory.objects.filter(tenant_id=tenant_id, visitor_id=visitor_id).order_by("key")
    return [{"id": str(m.id), "key": m.key, "value": m.value} for m in rows]
