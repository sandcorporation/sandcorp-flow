"""넘김(Escalation) 상태 전이 규칙 — 누가 어느 상태에서 무엇을 할 수 있나(#370, #382).

순수 함수 ``decide`` 하나가 판정한다(DB·요청 없음). 쓰기 경로(AI 넘김·takeover·수락·메시지·
입력 중·끝내기)는 모두 같은 순서로 잠근다 — ``ChatSession select_for_update`` 먼저, 그다음 넘김.
잠근 뒤 다시 읽은 상태를 이 함수에 묻고, ``Denied`` 면 그 코드·문구로 돌려준다.

상태: pending(대기) → claimed(진행 중) → resolved(완료). 다시 열기는 없다.
한 세션의 활성 넘김(pending·claimed)은 언제나 하나다.

- ai_handoff·takeover 의 ``status`` 는 그 세션의 **활성 넘김** 상태다(없으면 ``None``; resolved 도 없음과 같다).
- claim·message·typing·resolve 의 ``status`` 는 **그 넘김** 상태다(``None`` = 없음 → 404).

- ai_handoff: 활성 넘김 없음이면 새로 만든다. 이미 있으면 만들지 않는다(409 — 호출자는 건너뜀).
- takeover: 활성 넘김 없음·pending 이면 맡고, 내가 맡은 claimed 는 멱등, 남이 맡은 claimed 409.
- claim: pending 만. claimed 409, resolved 409.
- message·typing: claimed 이고 맡은 사람만. 남이 맡음 403, pending·resolved 409.
- resolve(AI에게 넘기기): claimed 이고 맡은 사람 — 또는 Admin(맡은 사람이 떠나 claimed_by가 비었거나
  자리를 비운 상담을 닫는 길). 남이 맡음 403, pending·resolved 409.
- close(대화 끝내기, #471): resolve 와 같은 권한(claimed 의 맡은 사람 또는 Admin)에 더해, **pending 도 Admin 만** 수락 없이
  끝낼 수 있다(방문자가 떠난 대기 카드). 그 밖의 멤버는 pending 에서 403, 남이 맡은 claimed 403, resolved 409.
  끝난 방식은 ``Escalation.resolution``(handoff|closed) 이고, closed 면 세션도 끝난다.
"""
from dataclasses import dataclass
from typing import Literal

Action = Literal["ai_handoff", "takeover", "claim", "message", "typing", "resolve", "close"]

PENDING = "pending"
CLAIMED = "claimed"
RESOLVED = "resolved"


@dataclass(frozen=True)
class Denied:
    code: Literal[403, 404, 409]
    detail: str


NOT_FOUND = Denied(404, "Not found")
ALREADY_CLAIMED = Denied(409, "Already claimed")
ALREADY_RESOLVED = Denied(409, "Already resolved")
ALREADY_ESCALATED = Denied(409, "Already escalated")
NOT_CLAIMED = Denied(409, "Not claimed yet")
NOT_ASSIGNEE = Denied(403, "Not the assigned agent")
CLAIMED_BY_OTHER = Denied(409, "Already claimed by another agent")
ADMIN_ONLY = Denied(403, "Only an admin can close a pending escalation")


def decide(action: Action, status: str | None, *, is_assignee: bool, is_admin: bool) -> Denied | None:
    """허용이면 None, 거절이면 Denied."""
    if action in ("ai_handoff", "takeover"):
        if status is None or status == RESOLVED:
            return None  # 활성 넘김 없음 → 새로 만든다
        if action == "ai_handoff":
            return ALREADY_ESCALATED
        if status == PENDING:
            return None
        return None if is_assignee else CLAIMED_BY_OTHER

    if status is None:
        return NOT_FOUND
    if status == RESOLVED:
        return ALREADY_RESOLVED
    if action == "claim":
        return None if status == PENDING else ALREADY_CLAIMED
    if action == "close" and status == PENDING:
        return None if is_admin else ADMIN_ONLY
    if status != CLAIMED:
        return NOT_CLAIMED
    if is_assignee:
        return None
    if action in ("resolve", "close") and is_admin:
        return None
    return NOT_ASSIGNEE
