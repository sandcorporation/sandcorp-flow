"""visitor-bridge 소비자 핸들러 (issue 147).

HITL 라이프사이클 내구 이벤트를 소비해 방문자에게 실시간 신호를 발행한다 — 방문자 SSE의 단일
원천. Escalated/TakenOver → hitl_start, Claimed/TakenOver → hitl_joined(#490, 상담원이 함께함), Resolved → hitl_end (기존 위젯 계약 그대로), Resolved(closed, #471) → hitl_closed.
"""
from apps.events.consumer import register_handler
from apps.events.types import (
    GROUP_VISITOR_BRIDGE, SESSION_ESCALATED, SESSION_TAKEN_OVER, ESCALATION_RESOLVED, ESCALATION_CLAIMED,
)


def handle(envelope: dict) -> None:
    from apps.chat.sse import (
        publish_hitl_start, publish_hitl_end, publish_hitl_closed, publish_hitl_joined,
    )

    session_id = envelope["aggregate_id"]
    event_type = envelope.get("type")
    if event_type in (SESSION_ESCALATED, SESSION_TAKEN_OVER):
        # 넘겨받음은 곧 상담원이 함께하는 것 — 수락 단계가 따로 없어, 손님이 요청하지 않은 기다림 안내가 먼저 가지 않게
        # hitl_start 에 agent_joined 를 싣는다(#529).
        taken_over = event_type == SESSION_TAKEN_OVER
        publish_hitl_start(session_id, agent_joined=taken_over)
        if taken_over:
            publish_hitl_joined(session_id)
    elif event_type == ESCALATION_CLAIMED:
        publish_hitl_joined(session_id)
    elif event_type == ESCALATION_RESOLVED:
        # 종료 사유(#471): 사람이 대화를 마쳤으면(closed) 「마쳤습니다」, 아니면 AI 에게 넘김(옛 이벤트는 payload 에 없다 = handoff).
        if (envelope.get("payload") or {}).get("resolution") == "closed":
            publish_hitl_closed(session_id)
        else:
            publish_hitl_end(session_id)


register_handler(GROUP_VISITOR_BRIDGE, handle)
