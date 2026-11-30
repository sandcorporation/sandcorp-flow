"""넘김(Escalation) 상태 전이 규칙 — 누가 어느 상태에서 무엇을 할 수 있나(#370).

순수 함수 ``decide`` 하나가 판정한다(DB·요청 없음). API는 넘김·맡은 사람을 읽어 이 함수에 묻고,
``Denied`` 면 그 코드·문구로 돌려준다.

상태: pending(대기) → claimed(진행 중) → resolved(완료). 다시 열기는 없다 — 끝난 세션은
takeover가 새 넘김을 만든다(active 넘김이 없을 때 ``status=None``).

- claim: pending 만. claimed 409, resolved 409.
- message: claimed 이고 맡은 사람만. 남이 맡음 403, pending·resolved 409.
- resolve(AI에게 넘기기): claimed 이고 맡은 사람 — 또는 Admin(맡은 사람이 떠나 claimed_by가 비었거나
  자리를 비운 상담을 닫는 길). 남이 맡음 403, pending·resolved 409.
- takeover: active 넘김 없음·pending 이면 맡고, 내가 맡은 claimed 는 멱등, 남이 맡은 claimed 409.
"""
from dataclasses import dataclass
from typing import Literal

Action = Literal["claim", "message", "resolve", "takeover"]

PENDING = "pending"
CLAIMED = "claimed"
RESOLVED = "resolved"


@dataclass(frozen=True)
class Denied:
    code: Literal[403, 409]
    detail: str


ALREADY_CLAIMED = Denied(409, "Already claimed")
ALREADY_RESOLVED = Denied(409, "Already resolved")
NOT_CLAIMED = Denied(409, "Not claimed yet")
NOT_ASSIGNEE = Denied(403, "Not the assigned agent")
CLAIMED_BY_OTHER = Denied(409, "Already claimed by another agent")


def decide(action: Action, status: str | None, *, is_assignee: bool, is_admin: bool) -> Denied | None:
    """허용이면 None, 거절이면 Denied. ``status=None`` 은 active 넘김이 없음(takeover만 뜻이 있다)."""
    if action == "takeover":
        if status is None or status == PENDING:
            return None
        if status == CLAIMED:
            return None if is_assignee else CLAIMED_BY_OTHER
        return None  # resolved 는 active 가 아니다 — 새 넘김을 만든다

    if status == RESOLVED:
        return ALREADY_RESOLVED
    if action == "claim":
        return None if status == PENDING else ALREADY_CLAIMED
    if status != CLAIMED:
        return NOT_CLAIMED
    if is_assignee:
        return None
    if action == "resolve" and is_admin:
        return None
    return NOT_ASSIGNEE
