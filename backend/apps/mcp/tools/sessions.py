"""상담 세션 읽기 도구(#77, 스펙 #74 결정 6·7) — ``list_sessions``·``get_session``.

세션 콘솔과 같은 서비스(``apps/memory/services.py``)를 쓴다. 시험 한 차례 세션(``is_test``)은 나오지 않는다.
방문자 식별값(``visitor_id``)은 조직 화면과 같은 값만 — 그 밖의 개인정보는 싣지 않는다.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Literal

from asgiref.sync import sync_to_async
from pydantic import Field

from apps.flows import trace_query
from apps.mcp.access import TenantArgs
from apps.mcp.pagination import decode_cursor, encode_cursor
from apps.mcp.registry import JSONObject, ToolContext, ToolError, register
from apps.memory import services

DEFAULT_WINDOW_DAYS = 7
MAX_MESSAGE_CHARS = 2000
MAX_TRACE_TURNS = 20


class ListSessionsArgs(TenantArgs):
    since: datetime | None = Field(default=None, description="이 시각(ISO 8601) 이후 시작한 세션만. 기본: 최근 7일.")
    until: datetime | None = Field(default=None, description="이 시각(ISO 8601) 전에 시작한 세션만.")
    status: Literal["all", "escalated", "active"] = Field(
        default="all", description="all | escalated(사람 넘김 대기·처리 중) | active(연결 중)"
    )
    flow_id: str | None = Field(default=None, description="이 흐름의 세션만(list_flows로 확인). 잘못된 id·남의 흐름은 빈 목록.")
    limit: int = Field(default=50, ge=1, le=100, description="한 쪽 건수(최대 100)")
    cursor: str | None = Field(default=None, description="앞 결과의 next_cursor")


class GetSessionArgs(TenantArgs):
    session_id: str = Field(description="세션 id(list_sessions로 확인)")
    limit: int = Field(default=50, ge=1, le=200, description="한 번에 읽을 메시지 수(최대 200)")
    cursor: str | None = Field(default=None, description="앞 결과의 next_cursor(이어 읽기)")


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


@register(
    "list_sessions",
    "상담 세션 목록(시험 세션 제외): 사람 넘김 대기→처리 중→연결 중→나머지 순, 같은 순위는 최근 활동순. "
    "각 행: session_id·visitor_id·is_hitl·escalation_status(''|pending|claimed)·active·created_at·last_activity·flow_id·flow_name(옛 세션은 null). "
    "인자: since?(기본 7일 전)·until?·status?(all|escalated|active)·flow_id?·limit?·cursor?. 다음 쪽이 있으면 next_cursor.",
    ListSessionsArgs,
    scope="flow.read",
    permission=None,
    idempotent=True,
)
async def list_sessions(ctx: ToolContext, args: ListSessionsArgs) -> JSONObject:
    tenant_id = ctx.require_membership().tenant.id
    offset = decode_cursor(args.cursor)
    since = _aware(args.since) if args.since else datetime.now(timezone.utc) - timedelta(days=DEFAULT_WINDOW_DAYS)
    until = _aware(args.until) if args.until else None
    rows = await sync_to_async(services.list_session_rows)(
        tenant_id, since=since, until=until, pin_live=False, status=args.status, flow_id=args.flow_id
    )
    page = rows[offset : offset + args.limit]
    return {
        "sessions": [
            {
                "session_id": r.session_id,
                "visitor_id": r.visitor_id,
                "is_hitl": r.is_hitl,
                "escalation_status": r.escalation_status,
                "active": r.active,
                "created_at": r.created_at.isoformat(),
                "last_activity": r.last_activity.isoformat(),
                "flow_id": r.flow_id,
                "flow_name": r.flow_name,
            }
            for r in page
        ],
        "next_cursor": encode_cursor(offset + args.limit) if len(rows) > offset + args.limit else None,
    }


@register(
    "get_session",
    "상담 세션 하나: 방문자·메시지(오래된 것부터, role=user|assistant|human_agent)·사람 넘김 이력(trigger·reason·"
    "status·시각)·대화가 속한 흐름(flow={id, name}, 옛 세션은 null)·고정된 흐름 버전(flow_version={flow, number}, 없으면 null). 최근 20차례의 판단 기록 합계(decision_traces: turn·토큰·비용 USD(아는 호출의 합)·unpriced_models(단가 모름 모델, 비면 전부 포함)·걸린 시간)·긴 대화는 limit개씩 자르고 "
    "has_more=true면 next_cursor로 이어 읽는다. 메시지 하나가 2000자를 넘으면 잘라 truncated=true. "
    "인자: session_id, limit?, cursor?. 실패: session_not_found(없거나 남의 조직·시험 세션).",
    GetSessionArgs,
    scope="flow.read",
    permission=None,
    idempotent=True,
)
async def get_session(ctx: ToolContext, args: GetSessionArgs) -> JSONObject:
    tenant_id = ctx.require_membership().tenant.id
    offset = decode_cursor(args.cursor)

    def load():
        session = services.get_session(tenant_id, args.session_id)
        if session is None:
            return None
        messages = services.session_messages(session, offset=offset, limit=args.limit + 1)
        return session, messages, services.session_escalations(session)

    loaded = await sync_to_async(load)()
    if loaded is None:
        raise ToolError("session_not_found", "그런 상담 세션이 없습니다(list_sessions로 id를 확인하세요).")
    session, messages, escalations = loaded
    # 판단 기록: 최근 차례의 합계만(단계별 상세는 시험 한 차례 test_turn 결과와 세션 화면 API) — 응답 크기 상한
    traces = await sync_to_async(trace_query.session_turns)(
        tenant_id, args.session_id, entries=False, limit=MAX_TRACE_TURNS
    )
    page = messages[: args.limit]
    version = session.flow_version
    has_more = len(messages) > args.limit
    return {
        "session_id": str(session.id),
        "visitor_id": session.visitor_id,
        "is_hitl": session.is_hitl,
        "is_test": session.is_test,
        "created_at": session.created_at.isoformat(),
        "ended_at": session.ended_at.isoformat() if session.ended_at else None,
        "flow": {"id": str(session.flow_id), "name": session.flow.name} if session.flow else None,
        "flow_version": {"flow": version.flow.name, "number": version.number} if version else None,
        "messages": [
            {
                "role": m.role,
                "content": m.content[:MAX_MESSAGE_CHARS],
                "truncated": len(m.content) > MAX_MESSAGE_CHARS,
                "created_at": m.created_at.isoformat(),
            }
            for m in page
        ],
        "decision_traces": traces or [],
        "has_more": has_more,
        "next_cursor": encode_cursor(offset + args.limit) if has_more else None,
        "escalations": [
            {
                "trigger": e.trigger_type,
                "reason": e.reason,
                "status": e.status,
                "created_at": e.created_at.isoformat(),
                "resolved_at": e.resolved_at.isoformat() if e.resolved_at else None,
            }
            for e in escalations
        ],
    }


class GetSessionTraceArgs(TenantArgs):
    session_id: str = Field(description="세션 id(list_sessions로 확인)")
    limit: int = Field(default=5, ge=1, le=20, description="한 쪽 차례 수(최대 20, 차례마다 단계별 상세가 있어 작게 시작)")
    cursor: str | None = Field(default=None, description="앞 결과의 next_cursor(이어 읽기)")


@register(
    "get_session_trace",
    "세션의 차례별 판단 기록(오래된 차례부터)과 검색 근거: decision_traces[{turn·토큰·비용 USD(아는 호출의 합, 전부 모르면 null)·unpriced_models(단가 모름 모델)·걸린 시간·"
    "entries(단계별 기록)}], retrievals[{user_message·chunks(검색된 조각)·chunk_count·nodes(실행 단계 순서)}]. "
    "HTTP /sessions/{id}/decision-traces·retrievals와 같은 정보. 차례 limit개씩 자르고 next_cursor로 이어 읽는다. "
    "인자: session_id, tenant?, limit?, cursor?. 실패: session_not_found(없거나 남의 조직), invalid_cursor.",
    GetSessionTraceArgs,
    scope="flow.read",
    permission=None,
    idempotent=True,
)
async def get_session_trace(ctx: ToolContext, args: GetSessionTraceArgs) -> JSONObject:
    from django.core.exceptions import ValidationError

    from apps.agent.graph import session_retrievals
    from apps.mcp.tools.tenant_reads import jsonable

    tenant_id = ctx.require_membership().tenant_id
    offset = decode_cursor(args.cursor)

    def load():
        try:
            traces = trace_query.session_turns(tenant_id, args.session_id)
        except (ValidationError, ValueError):
            return None
        if traces is None:
            return None
        return traces, session_retrievals(args.session_id)

    loaded = await sync_to_async(load)()
    if loaded is None:
        raise ToolError("session_not_found", "그런 상담 세션이 없습니다(list_sessions로 id를 확인하세요).")
    traces, retrievals = loaded
    end = offset + args.limit
    has_more = len(traces) > end or len(retrievals) > end
    return {
        "session_id": args.session_id,
        "decision_traces": traces[offset:end],
        "retrievals": jsonable(retrievals[offset:end]),  # 체크포인트 값 — HTTP와 같은 인코더로
        "next_cursor": encode_cursor(end) if has_more else None,
    }
