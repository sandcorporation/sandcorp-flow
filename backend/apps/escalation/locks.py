"""넘김 쓰기 경로의 잠금 순서(#382) — ChatSession 먼저, 그다음 넘김.

AI 넘김·takeover·수락·메시지·입력 중·끝내기가 모두 이 순서로 잠가, 한 세션의 전이가 직렬화된다.
호출자는 ``transaction.atomic()`` 안에서 부른다. 판정은 ``transitions.decide``.
"""
from apps.chat.models import ChatSession
from apps.escalation.models import Escalation, EscalationClaim

ACTIVE = (Escalation.STATUS_PENDING, Escalation.STATUS_CLAIMED)


def lock_session(session_id, *, tenant_id=None) -> ChatSession | None:
    qs = ChatSession.objects.select_for_update()
    if tenant_id is not None:
        qs = qs.filter(tenant_id=tenant_id)
    return qs.filter(id=session_id).first()


def transition_marker(session_id) -> str:
    """그 세션의 넘김 전이 상태 표지 — 마지막(만든 차례) 넘김의 ``id:status``, 넘김이 없으면 빈 문자열.

    AI 턴이 시작할 때 이 표지를 state 에 담고 넘김을 만들 때(세션 잠금 뒤) 다시 읽어 견준다 — 턴이 도는 사이
    takeover → 「AI에게 넘기기」 가 지나갔으면 표지가 달라져 늦은 AI 턴의 넘김을 버린다(#457). 새 칼럼 없이 기존 행으로 만든다.
    """
    row = Escalation.objects.filter(session_id=session_id).order_by("-created_at", "-id").values_list("id", "status").first()
    return f"{row[0]}:{row[1]}" if row else ""


def active_escalation(session: ChatSession) -> Escalation | None:
    """잠근 세션의 활성 넘김(pending·claimed). 하나만 있어야 한다."""
    return (
        Escalation.objects.select_for_update()
        .filter(session=session, status__in=ACTIVE).order_by("created_at").first()
    )


def lock_escalation(escalation_id, *, tenant_id) -> Escalation | None:
    """테넌트의 넘김을 세션 → 넘김 순서로 잠가 다시 읽는다. 없으면 None."""
    session_id = (
        Escalation.objects.filter(id=escalation_id, session__tenant_id=tenant_id)
        .values_list("session_id", flat=True).first()
    )
    if session_id is None:
        return None
    session = lock_session(session_id)
    if session is None:
        return None
    esc = Escalation.objects.select_for_update().filter(id=escalation_id).first()
    if esc is not None:
        esc.session = session
    return esc


def assignee_id(esc: Escalation):
    """맡은 멤버 id — claim 이 없거나 맡은 사람이 떠났으면 None."""
    return EscalationClaim.objects.filter(escalation=esc).values_list("claimed_by_id", flat=True).first()
