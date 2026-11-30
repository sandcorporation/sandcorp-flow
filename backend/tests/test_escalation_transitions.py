"""넘김 상태 전이(#370) — 전이표(순수 함수)와 message·resolve API 가드."""
import pytest

from apps.escalation.transitions import (
    ALREADY_CLAIMED,
    ALREADY_RESOLVED,
    CLAIMED_BY_OTHER,
    NOT_ASSIGNEE,
    NOT_CLAIMED,
    decide,
)

OK = None

# (action, status, is_assignee, is_admin) → 기대
TABLE = [
    # claim
    ("claim", "pending", False, False, OK),
    ("claim", "pending", False, True, OK),
    ("claim", "claimed", False, False, ALREADY_CLAIMED),
    ("claim", "claimed", True, False, ALREADY_CLAIMED),
    ("claim", "resolved", False, True, ALREADY_RESOLVED),
    # message
    ("message", "claimed", True, False, OK),
    ("message", "claimed", False, False, NOT_ASSIGNEE),
    ("message", "claimed", False, True, NOT_ASSIGNEE),
    ("message", "pending", False, False, NOT_CLAIMED),
    ("message", "pending", False, True, NOT_CLAIMED),
    ("message", "resolved", True, False, ALREADY_RESOLVED),
    ("message", "resolved", False, True, ALREADY_RESOLVED),
    # resolve (AI에게 넘기기)
    ("resolve", "claimed", True, False, OK),
    ("resolve", "claimed", False, True, OK),
    ("resolve", "claimed", False, False, NOT_ASSIGNEE),
    ("resolve", "pending", False, False, NOT_CLAIMED),
    ("resolve", "pending", False, True, NOT_CLAIMED),
    ("resolve", "resolved", True, False, ALREADY_RESOLVED),
    ("resolve", "resolved", False, True, ALREADY_RESOLVED),
    # takeover
    ("takeover", None, False, False, OK),
    ("takeover", "pending", False, False, OK),
    ("takeover", "claimed", True, False, OK),
    ("takeover", "claimed", False, False, CLAIMED_BY_OTHER),
    ("takeover", "claimed", False, True, CLAIMED_BY_OTHER),
]


@pytest.mark.parametrize("action,status,is_assignee,is_admin,expected", TABLE)
def test_transition_table(action, status, is_assignee, is_admin, expected):
    assert decide(action, status, is_assignee=is_assignee, is_admin=is_admin) == expected


def test_denied_codes():
    assert NOT_ASSIGNEE.code == 403
    assert {d.code for d in (ALREADY_CLAIMED, ALREADY_RESOLVED, NOT_CLAIMED, CLAIMED_BY_OTHER)} == {409}


# ── API ────────────────────────────────────────────────────────────────


def _escalation(tenant, status="pending", claimed_by=None):
    from apps.chat.models import ChatSession
    from apps.escalation.models import Escalation, EscalationClaim

    session = ChatSession.objects.create(tenant_id=tenant.id, visitor_id="v-370", is_hitl=True)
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
