"""넘김 상태 전이(#370) — 전이표(순수 함수)와 message·resolve API 가드."""
import uuid

import pytest

from apps.escalation.transitions import (
    ALREADY_CLAIMED,
    ALREADY_ESCALATED,
    ADMIN_ONLY,
    ALREADY_RESOLVED,
    CLAIMED_BY_OTHER,
    NOT_ASSIGNEE,
    NOT_CLAIMED,
    NOT_FOUND,
    decide,
)

OK = None

# 전이표(#370, #382) — 행동 × 상태(없음·pending·claimed·resolved) × 누구(맡은 사람·Admin·다른 멤버).
# ai_handoff·takeover 의 상태는 세션의 활성 넘김(resolved = 활성 없음), 나머지는 그 넘김의 상태.
# 열: 없음, pending, claimed, resolved
WHO = {"assignee": (True, False), "admin": (False, True), "other": (False, False)}
STATUSES = (None, "pending", "claimed", "resolved")
TABLE = {
    "ai_handoff": {
        "assignee": (OK, ALREADY_ESCALATED, ALREADY_ESCALATED, OK),
        "admin":    (OK, ALREADY_ESCALATED, ALREADY_ESCALATED, OK),
        "other":    (OK, ALREADY_ESCALATED, ALREADY_ESCALATED, OK),
    },
    "takeover": {
        "assignee": (OK, OK, OK, OK),
        "admin":    (OK, OK, CLAIMED_BY_OTHER, OK),
        "other":    (OK, OK, CLAIMED_BY_OTHER, OK),
    },
    "claim": {
        "assignee": (NOT_FOUND, OK, ALREADY_CLAIMED, ALREADY_RESOLVED),
        "admin":    (NOT_FOUND, OK, ALREADY_CLAIMED, ALREADY_RESOLVED),
        "other":    (NOT_FOUND, OK, ALREADY_CLAIMED, ALREADY_RESOLVED),
    },
    "message": {
        "assignee": (NOT_FOUND, NOT_CLAIMED, OK, ALREADY_RESOLVED),
        "admin":    (NOT_FOUND, NOT_CLAIMED, NOT_ASSIGNEE, ALREADY_RESOLVED),
        "other":    (NOT_FOUND, NOT_CLAIMED, NOT_ASSIGNEE, ALREADY_RESOLVED),
    },
    "typing": {
        "assignee": (NOT_FOUND, NOT_CLAIMED, OK, ALREADY_RESOLVED),
        "admin":    (NOT_FOUND, NOT_CLAIMED, NOT_ASSIGNEE, ALREADY_RESOLVED),
        "other":    (NOT_FOUND, NOT_CLAIMED, NOT_ASSIGNEE, ALREADY_RESOLVED),
    },
    "resolve": {
        "assignee": (NOT_FOUND, NOT_CLAIMED, OK, ALREADY_RESOLVED),
        "admin":    (NOT_FOUND, NOT_CLAIMED, OK, ALREADY_RESOLVED),
        "other":    (NOT_FOUND, NOT_CLAIMED, NOT_ASSIGNEE, ALREADY_RESOLVED),
    },
    # 대화 끝내기(#471): resolve 와 같되, pending 은 Admin 만 수락 없이 끝낼 수 있다.
    "close": {
        "assignee": (NOT_FOUND, ADMIN_ONLY, OK, ALREADY_RESOLVED),
        "admin":    (NOT_FOUND, OK, OK, ALREADY_RESOLVED),
        "other":    (NOT_FOUND, ADMIN_ONLY, NOT_ASSIGNEE, ALREADY_RESOLVED),
    },
}
CASES = [
    (action, status, who, row[i])
    for action, rows in TABLE.items()
    for who, row in rows.items()
    for i, status in enumerate(STATUSES)
]


@pytest.mark.parametrize("action,status,who,expected", CASES, ids=[f"{a}-{s}-{w}" for a, s, w, _ in CASES])
def test_transition_table(action, status, who, expected):
    is_assignee, is_admin = WHO[who]
    assert decide(action, status, is_assignee=is_assignee, is_admin=is_admin) == expected


def test_table_covers_every_action():
    from typing import get_args

    from apps.escalation.transitions import Action

    assert set(TABLE) == set(get_args(Action))
    assert len(CASES) == 7 * 4 * 3


def test_denied_codes():
    assert NOT_ASSIGNEE.code == 403
    assert ADMIN_ONLY.code == 403
    assert NOT_FOUND.code == 404
    assert {d.code for d in (ALREADY_CLAIMED, ALREADY_RESOLVED, ALREADY_ESCALATED, NOT_CLAIMED, CLAIMED_BY_OTHER)} == {409}


# ── API ────────────────────────────────────────────────────────────────


def _escalation(tenant, status="pending", claimed_by=None):
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation, EscalationClaim

    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id=f"v-370-{uuid.uuid4().hex[:8]}", is_hitl=True)  # #416
    esc = Escalation.objects.create(session=session, trigger_type=Escalation.TRIGGER_AI, status=status)
    if claimed_by is not None:
        EscalationClaim.objects.create(escalation=esc, claimed_by=claimed_by)
    return esc


def _members(tenant):
    from tests.utils import make_membership, member_token

    a = make_membership(tenant, "member", name="맡은멤버")
    b = make_membership(tenant, "member", name="남멤버")
    admin = make_membership(tenant, "admin", name="관리자")
    return (a, member_token(a)), (b, member_token(b)), (admin, member_token(admin))


def _post(client, token, esc, verb, content="x"):
    kw = {"content_type": "application/json", "data": {"content": content}} if verb == "message" else {}
    return client.post(f"/api/tenant/escalations/{esc.id}/{verb}", HTTP_AUTHORIZATION=f"Bearer {token}", **kw)


@pytest.mark.django_db
def test_message_by_non_assignee_is_403_and_saves_nothing(client, tenant_with_key):
    from apps.chat.models import ChatMessage

    tenant, _ = tenant_with_key
    (a, _), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    resp = _post(client, b_tok, esc, "message")

    assert resp.status_code == 403
    assert resp.json() == {"detail": "Not the assigned agent"}
    assert not ChatMessage.objects.filter(session=esc.session).exists()


@pytest.mark.django_db
def test_message_on_pending_is_409(client, tenant_with_key):
    tenant, _ = tenant_with_key
    (_, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "pending")

    assert _post(client, a_tok, esc, "message").status_code == 409


@pytest.mark.django_db
def test_assignee_message_200(client, tenant_with_key):
    from apps.chat.models import ChatMessage

    tenant, _ = tenant_with_key
    (a, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    assert _post(client, a_tok, esc, "message", "안녕하세요").status_code == 200
    assert ChatMessage.objects.filter(session=esc.session, role=ChatMessage.ROLE_HUMAN_AGENT).count() == 1


@pytest.mark.django_db
def test_resolve_on_pending_is_409_and_keeps_hitl(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    _, _, (_, admin_tok) = _members(tenant)
    esc = _escalation(tenant, "pending")

    assert _post(client, admin_tok, esc, "resolve").status_code == 409
    esc.refresh_from_db()
    esc.session.refresh_from_db()
    assert esc.status == Escalation.STATUS_PENDING
    assert esc.session.is_hitl is True


@pytest.mark.django_db
def test_resolve_by_non_assignee_member_is_403(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, _), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    assert _post(client, b_tok, esc, "resolve").status_code == 403
    esc.refresh_from_db()
    assert esc.status == Escalation.STATUS_CLAIMED


@pytest.mark.django_db
def test_assignee_resolve_then_resolve_and_message_are_409(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    assert _post(client, a_tok, esc, "resolve").status_code == 200
    esc.refresh_from_db()
    assert esc.status == Escalation.STATUS_RESOLVED

    again = _post(client, a_tok, esc, "resolve")
    assert again.status_code == 409
    assert again.json() == {"detail": "Already resolved"}
    assert _post(client, a_tok, esc, "message").status_code == 409


@pytest.mark.django_db
def test_admin_can_resolve_orphaned_claim(client, tenant_with_key):
    """맡은 멤버가 떠나 claimed_by가 비면(#40 SET_NULL) Admin이 닫는다."""
    from apps.escalation.models import Escalation, EscalationClaim

    tenant, _ = tenant_with_key
    (a, _), _, (_, admin_tok) = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)
    EscalationClaim.objects.filter(escalation=esc).update(claimed_by=None)

    assert _post(client, admin_tok, esc, "resolve").status_code == 200
    esc.refresh_from_db()
    assert esc.status == Escalation.STATUS_RESOLVED


@pytest.mark.django_db
def test_claim_on_resolved_is_409(client, tenant_with_key):
    tenant, _ = tenant_with_key
    (_, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "resolved")

    resp = _post(client, a_tok, esc, "claim")
    assert resp.status_code == 409
    assert resp.json() == {"detail": "Already resolved"}


# ── #382: AI 넘김 중복·takeover 경쟁·입력 중 ─────────────────────────────


def _handoff_state(esc):
    return {
        "session_id": str(esc.session_id), "tenant_id": str(esc.session.tenant_id),
        "user_message": "상담원 연결해 주세요", "assistant_response": "상담원에게 연결해 드릴게요.",
        "hitl_reason": "요청",
    }


@pytest.mark.django_db
def test_ai_handoff_after_takeover_does_not_create_second_escalation(tenant_with_key):
    """AI 턴 도중 상담원이 넘겨받은 뒤(claimed) AI 가 handoff 에 닿아도 활성 넘김은 하나."""
    from apps.agent.nodes import _create_escalation_sync
    from apps.chat.models import ChatMessage
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, _), _, _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    _create_escalation_sync(_handoff_state(esc))

    assert list(Escalation.objects.filter(session=esc.session).values_list("id", flat=True)) == [esc.id]
    esc.refresh_from_db()
    esc.session.refresh_from_db()
    assert esc.status == Escalation.STATUS_CLAIMED
    assert esc.session.is_hitl is True
    # 방문자에게 간 AI 답은 대화에 남는다
    assert ChatMessage.objects.filter(session=esc.session, role=ChatMessage.ROLE_ASSISTANT).count() == 1


@pytest.mark.django_db
def test_ai_handoff_on_pending_does_not_create_second_escalation(tenant_with_key):
    from apps.agent.nodes import _create_escalation_sync
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    esc = _escalation(tenant, "pending")

    _create_escalation_sync(_handoff_state(esc))

    assert Escalation.objects.filter(session=esc.session).count() == 1


@pytest.mark.django_db
def test_ai_handoff_after_resolved_creates_new_pending(tenant_with_key):
    from apps.agent.nodes import _create_escalation_sync
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    esc = _escalation(tenant, "resolved")
    esc.session.is_hitl = False
    esc.session.save(update_fields=["is_hitl"])

    _create_escalation_sync(_handoff_state(esc))

    active = Escalation.objects.filter(session=esc.session, status__in=["pending", "claimed"])
    assert active.count() == 1
    assert active.get().status == Escalation.STATUS_PENDING
    esc.session.refresh_from_db()
    assert esc.session.is_hitl is True


def _takeover(client, token, session):
    return client.post(f"/api/tenant/sessions/{session.id}/takeover", HTTP_AUTHORIZATION=f"Bearer {token}")


def _overlapping(monkeypatch, *calls):
    """각 호출이 전이 판정(``decide``)을 마친 **뒤에** 모두 모였다가 함께 쓰기로 간다 — 잠금이 없으면 모두 같은 옛 상태를
    보고 쓰고, 잠금이 있으면 뒤 호출은 앞 호출이 끝나길 기다린 채(DB 락 대기도 「모임」으로 센다) 다시 읽은 상태로 판정한다.
    순차 호출은 잠금을 없애도 통과하므로(#401) 이렇게 실제로 겹친다."""
    from apps.escalation import transitions
    from tests.race_helpers import Rendezvous, run_together

    meet = Rendezvous(len(calls))
    real = transitions.decide

    def decide_then_meet(*args, **kwargs):
        verdict = real(*args, **kwargs)
        meet.arrive()
        return verdict

    monkeypatch.setattr("apps.escalation.transitions.decide", decide_then_meet)  # takeover·AI 넘김은 함수 안에서 가져다 쓴다
    monkeypatch.setattr("apps.escalation.api.decide", decide_then_meet)  # 수락 등은 모듈 첫머리에서 가져온다
    workers = run_together(*calls)
    for w in workers:
        assert w.error is None, w.error
    return [w.result for w in workers]


def _http(method, path, token):
    from django.test import Client

    return lambda: getattr(Client(raise_request_exception=False), method)(path, HTTP_AUTHORIZATION=f"Bearer {token}")


@pytest.mark.django_db(transaction=True)
def test_takeover_and_claim_at_once_one_wins_the_other_is_409(tenant_with_key, monkeypatch):
    """수락과 takeover 가 겹치면 한쪽만 맡고(200) 다른 쪽은 409 — 맡은 사람(claim)은 하나."""
    from apps.escalation.models import Escalation, EscalationClaim

    tenant, _ = tenant_with_key
    (_, a_tok), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "pending")

    claim, takeover = _overlapping(
        monkeypatch,
        _http("post", f"/api/tenant/escalations/{esc.id}/claim", a_tok),
        _http("post", f"/api/tenant/sessions/{esc.session_id}/takeover", b_tok),
    )

    assert sorted([claim.status_code, takeover.status_code]) == [200, 409]
    loser = claim if claim.status_code == 409 else takeover
    assert loser.json()["detail"] in {"Already claimed", "Already claimed by another agent"}
    assert EscalationClaim.objects.filter(escalation__session=esc.session).count() == 1
    assert Escalation.objects.filter(session=esc.session).count() == 1


@pytest.mark.django_db(transaction=True)
def test_two_takeovers_at_once_one_wins_the_other_is_409(tenant_with_key, monkeypatch):
    """활성 넘김이 없는 세션을 두 상담원이 동시에 넘겨받으면 한쪽만 되고(200) 넘김·claim 은 하나다."""
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation, EscalationClaim

    tenant, _ = tenant_with_key
    (_, a_tok), (_, b_tok), _ = _members(tenant)
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-401-takeovers")
    path = f"/api/tenant/sessions/{session.id}/takeover"

    first, second = _overlapping(monkeypatch, _http("post", path, a_tok), _http("post", path, b_tok))

    assert sorted([first.status_code, second.status_code]) == [200, 409]
    assert Escalation.objects.filter(session=session).count() == 1
    assert EscalationClaim.objects.filter(escalation__session=session).count() == 1


@pytest.mark.django_db(transaction=True)
def test_takeover_and_ai_handoff_at_once_keep_one_active_escalation(tenant_with_key, monkeypatch):
    """takeover 와 AI 넘김이 동시에 닿아도 활성 넘김은 하나다(AI 가 먼저면 pending 을 이어받고, 나중이면 건너뛴다)."""
    from apps.agent.nodes import _create_escalation_sync
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (_, a_tok), _, _ = _members(tenant)
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-401-ai")
    state = {
        "session_id": str(session.id), "tenant_id": str(tenant.id), "user_message": "상담원 연결해 주세요",
        "assistant_response": "상담원에게 연결해 드릴게요.", "hitl_reason": "요청",
    }

    takeover, _ai = _overlapping(
        monkeypatch,
        _http("post", f"/api/tenant/sessions/{session.id}/takeover", a_tok),
        lambda: _create_escalation_sync(state),
    )

    assert takeover.status_code == 200
    assert Escalation.objects.filter(session=session).count() == 1
    assert Escalation.objects.filter(session=session, status__in=["pending", "claimed"]).count() == 1


@pytest.mark.django_db
def test_takeover_after_other_claim_is_409_not_500(client, tenant_with_key):
    """(순차) 수락이 먼저 저장된 뒤 takeover 가 오면 409 — 다시 읽은 상태가 「남이 맡음」. 겹침은 위 시험들이 본다."""
    from apps.escalation.models import Escalation, EscalationClaim

    tenant, _ = tenant_with_key
    (_, a_tok), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "pending")

    assert _post(client, a_tok, esc, "claim").status_code == 200
    resp = _takeover(client, b_tok, esc.session)

    assert resp.status_code == 409
    assert resp.json() == {"detail": "Already claimed by another agent"}
    assert EscalationClaim.objects.filter(escalation__session=esc.session).count() == 1
    assert Escalation.objects.filter(session=esc.session).count() == 1


@pytest.mark.django_db
def test_claim_after_other_takeover_is_409(client, tenant_with_key):
    """(순차) takeover 가 먼저 저장된 뒤 수락이 오면 409 「Already claimed」."""
    from apps.escalation.models import EscalationClaim

    tenant, _ = tenant_with_key
    (a, a_tok), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "pending")

    assert _takeover(client, a_tok, esc.session).status_code == 200
    resp = _post(client, b_tok, esc, "claim")

    assert resp.status_code == 409
    assert resp.json() == {"detail": "Already claimed"}
    assert EscalationClaim.objects.get(escalation=esc).claimed_by_id == a.id


@pytest.mark.django_db
def test_takeover_then_ai_handoff_keeps_one_active(client, tenant_with_key):
    """활성 넘김 없음 → takeover(claimed 생김) → AI handoff: 새로 안 만든다. 끝내면 활성 0, is_hitl False."""
    from apps.agent.nodes import _create_escalation_sync
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (_, a_tok), _, _ = _members(tenant)
    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-382")

    esc_id = _takeover(client, a_tok, session).json()["escalation_id"]
    esc = Escalation.objects.get(id=esc_id)
    _create_escalation_sync(_handoff_state(esc))

    assert Escalation.objects.filter(session=session, status__in=["pending", "claimed"]).count() == 1
    assert _post(client, a_tok, esc, "resolve").status_code == 200
    assert not Escalation.objects.filter(session=session, status__in=["pending", "claimed"]).exists()
    session.refresh_from_db()
    assert session.is_hitl is False


def _typing_denied_then_sentinel(client, token, esc, redis_subscribe):
    """거절된 typing 뒤 표지 메시지를 직접 발행 — 먼저 읽히는 것이 표지면 typing 은 방문자에게 안 갔다."""
    import json

    from apps.chat.sse import get_redis_client
    from utils import get_redis_message

    pubsub = redis_subscribe(f"session:{esc.session_id}")
    resp = _post(client, token, esc, "typing")
    get_redis_client().publish(f"session:{esc.session_id}", json.dumps({"type": "sentinel"}))
    return resp, get_redis_message(pubsub)


@pytest.mark.django_db
@pytest.mark.parametrize("status,who,code", [
    ("claimed", "other", 403),
    ("claimed", "admin", 403),
    ("pending", "assignee", 409),
    ("resolved", "assignee", 409),
])
def test_typing_is_rejected_and_not_published(client, tenant_with_key, redis_subscribe, status, who, code):
    tenant, _ = tenant_with_key
    (a, a_tok), (_, b_tok), (_, admin_tok) = _members(tenant)
    esc = _escalation(tenant, status, claimed_by=a if status != "pending" else None)
    token = {"assignee": a_tok, "other": b_tok, "admin": admin_tok}[who]

    resp, first = _typing_denied_then_sentinel(client, token, esc, redis_subscribe)

    assert resp.status_code == code
    assert first == {"type": "sentinel"}


@pytest.mark.django_db
def test_list_marks_claimed_by_me(client, tenant_with_key):
    tenant, _ = tenant_with_key
    (a, a_tok), (_, b_tok), _ = _members(tenant)
    mine = _escalation(tenant, "claimed", claimed_by=a)
    waiting = _escalation(tenant, "pending")

    def flags(token):
        rows = client.get("/api/tenant/escalations/", HTTP_AUTHORIZATION=f"Bearer {token}").json()
        return {r["id"]: r["claimed_by_me"] for r in rows}

    assert flags(a_tok) == {str(mine.id): True, str(waiting.id): False}
    assert flags(b_tok) == {str(mine.id): False, str(waiting.id): False}


# ── 대화 끝내기(#471) ────────────────────────────────────────────────────


@pytest.mark.django_db
def test_assignee_close_ends_session_and_records_closed(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    resp = _post(client, a_tok, esc, "close")

    assert resp.status_code == 200
    assert resp.json() == {"status": "closed"}
    esc.refresh_from_db()
    esc.session.refresh_from_db()
    assert esc.status == Escalation.STATUS_RESOLVED
    assert esc.resolution == Escalation.RESOLUTION_CLOSED
    assert esc.resolved_at is not None
    assert esc.session.ended_at is not None
    assert esc.session.is_hitl is False
    # 끝난 세션이라 두 번째는 409, 방문자의 다음 메시지는 받지 않는다(404)
    assert _post(client, a_tok, esc, "close").status_code == 409


@pytest.mark.django_db
def test_resolve_records_handoff_and_keeps_session_open(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    assert _post(client, a_tok, esc, "resolve").status_code == 200
    esc.refresh_from_db()
    esc.session.refresh_from_db()
    assert esc.resolution == Escalation.RESOLUTION_HANDOFF
    assert esc.session.ended_at is None


@pytest.mark.django_db
def test_close_by_non_assignee_member_is_403_and_changes_nothing(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, _), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    assert _post(client, b_tok, esc, "close").status_code == 403
    esc.refresh_from_db()
    esc.session.refresh_from_db()
    assert esc.status == Escalation.STATUS_CLAIMED
    assert esc.resolution is None
    assert esc.session.ended_at is None and esc.session.is_hitl is True


@pytest.mark.django_db
def test_admin_can_close_pending_without_claiming(client, tenant_with_key):
    from apps.escalation.models import Escalation, EscalationClaim

    tenant, _ = tenant_with_key
    _, _, (_, admin_tok) = _members(tenant)
    esc = _escalation(tenant, "pending")

    assert _post(client, admin_tok, esc, "close").status_code == 200
    esc.refresh_from_db()
    esc.session.refresh_from_db()
    assert esc.status == Escalation.STATUS_RESOLVED
    assert esc.resolution == Escalation.RESOLUTION_CLOSED
    assert esc.session.ended_at is not None
    assert not EscalationClaim.objects.filter(escalation=esc).exists()


@pytest.mark.django_db
def test_member_cannot_close_pending(client, tenant_with_key):
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (_, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "pending")

    resp = _post(client, a_tok, esc, "close")

    assert resp.status_code == 403
    esc.refresh_from_db()
    assert esc.status == Escalation.STATUS_PENDING and esc.resolution is None


@pytest.mark.django_db
def test_admin_can_close_another_agents_claim(client, tenant_with_key):
    tenant, _ = tenant_with_key
    (a, _), _, (_, admin_tok) = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)

    assert _post(client, admin_tok, esc, "close").status_code == 200


@pytest.mark.django_db
def test_close_unknown_is_404(client, tenant_with_key):
    from types import SimpleNamespace

    tenant, _ = tenant_with_key
    _, _, (_, admin_tok) = _members(tenant)

    assert _post(client, admin_tok, SimpleNamespace(id=uuid.uuid4()), "close").status_code == 404


@pytest.mark.django_db
def test_visitor_message_after_close_is_rejected(client, tenant_with_key):
    """끝난 세션에는 방문자가 더 보낼 수 없다(404) — 위젯은 입력을 막고 새로고침하면 새 세션이다."""
    tenant, _ = tenant_with_key
    (a, a_tok), _, _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)
    assert _post(client, a_tok, esc, "close").status_code == 200

    resp = client.post(
        "/api/chat/message", data={"session_id": str(esc.session_id), "content": "아직 있어요"}, content_type="application/json",
    )

    assert resp.status_code == 404


@pytest.mark.django_db
def test_takeover_of_closed_session_is_410_and_creates_nothing(client, tenant_with_key):
    """사람이 마친 세션은 다시 잡을 수 없다(#471) — 방문자가 보낼 길이 없다."""
    from apps.escalation.models import Escalation

    tenant, _ = tenant_with_key
    (a, a_tok), (_, b_tok), _ = _members(tenant)
    esc = _escalation(tenant, "claimed", claimed_by=a)
    assert _post(client, a_tok, esc, "close").status_code == 200

    resp = _takeover(client, b_tok, esc.session)

    assert resp.status_code == 410
    assert Escalation.objects.filter(session=esc.session).count() == 1
