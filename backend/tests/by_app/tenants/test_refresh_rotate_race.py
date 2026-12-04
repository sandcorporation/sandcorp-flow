"""같은 refresh 토큰의 겹친 회전·폐기는 행 잠금으로 직렬화된다(#569). 진짜 스레드·DB 로 겹친다."""
from __future__ import annotations

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.tenants.models import Tenant

from tests.utils import expire_refresh_grace
from tests.race_helpers import Checkpoint, Rendezvous, Worker, run_together, wait_blocked_or_done


def _session(client: str = "") -> tuple:
    from apps.tenants.models import Operator
    from apps.tenants.refresh_tokens import issue_session

    op = Operator.objects.create(username="race-op")
    return op, issue_session(op, client)


def _alive(operator) -> int:
    from apps.tenants.models import RefreshToken

    return RefreshToken.objects.filter(operator=operator, revoked=False, used=False).count()


@pytest.mark.django_db
def test_rotate_locks_the_row_before_it_consumes_it():
    from apps.tenants.refresh_tokens import rotate

    _, raw = _session()
    with CaptureQueriesContext(connection) as queries:
        rotate(raw)

    sql = [q["sql"] for q in queries.captured_queries]
    locked = next(i for i, s in enumerate(sql) if "FOR UPDATE" in s)
    consumed = next(i for i, s in enumerate(sql) if s.startswith('UPDATE "refresh_tokens'))
    issued = next(i for i, s in enumerate(sql) if s.startswith("INSERT INTO"))
    assert locked < consumed and locked < issued


@pytest.mark.parametrize("client", ["this-browser", ""], ids=["묶인 계보", "옛 계보"])
@pytest.mark.django_db(transaction=True)
def test_two_rotations_of_the_same_token_at_once_both_succeed_and_keep_the_family(client):
    """탭 둘이 같은 refresh 로 동시에 새로고침해도 둘 다 성공하고 계보가 유지된다(#592, #569 회귀)."""
    from apps.tenants.models import RefreshToken
    from apps.tenants.refresh_tokens import rotate

    op, raw = _session(client)
    both = Rendezvous(2)  # 검사와 소비 사이에서 만난다 — 잠금이 없으면 둘 다 안 쓴 토큰을 본다

    def attempt():
        return rotate(raw, client=client, check=lambda subject: both.arrive())

    workers = run_together(attempt, attempt)

    assert [w.error for w in workers] == [None, None]
    new_tokens = [w.result[1] for w in workers]
    assert new_tokens[0] != new_tokens[1]
    assert _alive(op) == 2 and not RefreshToken.objects.filter(operator=op, revoked=True).exists()
    for token in new_tokens:  # 두 새 토큰 모두 회전 가능하다
        rotate(token, client=client)


@pytest.mark.django_db(transaction=True)
def test_a_reuse_outside_the_grace_still_revokes_the_family_after_a_rotation_race():
    from apps.tenants.refresh_tokens import RefreshRejected, rotate
    from tests.utils import expire_refresh_grace

    op, raw = _session()
    _, winner = rotate(raw)
    expire_refresh_grace()

    with pytest.raises(RefreshRejected):
        rotate(raw)
    assert _alive(op) == 0
    with pytest.raises(RefreshRejected):
        rotate(winner)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("revoker", ["logout", "reuse_of_an_older_token", "revoke_all"])
def test_a_revocation_during_a_rotation_also_revokes_the_new_token(revoker):
    """회전이 새 토큰을 쓰는 중에 폐기가 들어오면 폐기는 회전이 끝나길 기다려 새 토큰까지 지운다."""
    from apps.tenants import refresh_tokens

    op, first = _session()
    _, current = refresh_tokens.rotate(first)
    expire_refresh_grace()  # first 의 재사용은 유예 밖 — 도난 정황(#592)
    revoke = {
        "logout": lambda: refresh_tokens.revoke_session(current),
        "reuse_of_an_older_token": lambda: _rejected(first),
        "revoke_all": lambda: refresh_tokens.revoke_all(op),
    }[revoker]
    paused = Checkpoint()

    rotating = Worker(lambda: refresh_tokens.rotate(current, check=lambda subject: paused.reach())).start()
    paused.wait_reached()
    revoking = Worker(revoke).start()
    wait_blocked_or_done(revoking)
    paused.release()
    rotating.join()
    revoking.join()

    assert _alive(op) == 0


def _rejected(raw: str) -> None:
    from apps.tenants.refresh_tokens import RefreshRejected, rotate

    with pytest.raises(RefreshRejected):
        rotate(raw)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("target_exists", [False, True], ids=["renamed", "moved"])
def test_an_account_merge_during_a_rotation_also_revokes_the_new_token(settings, target_exists):
    """계정 합치기의 폐기도 회전이 끝나길 기다린다 — 옮겨 간 멤버십에 살아 있는 refresh 가 남지 않는다."""
    from apps.tenants.merge import merge_auth_user
    from apps.tenants.models import RefreshToken, User
    from apps.tenants.refresh_tokens import issue_session, rotate
    from tests.utils import make_membership

    iss = "https://issuer.test"
    settings.AUTH_OWNER_SUB = "m_owner"
    tenant = Tenant.objects.create_with_key(name="합치기", raw_key="merge-race-key")
    membership = make_membership(tenant, "admin", name="합칠 사람")
    User.objects.filter(pk=membership.user_id).update(iss=iss, sub="m_from")
    if target_exists:
        User.objects.create(iss=iss, sub="m_to")
    current = issue_session(membership)
    paused = Checkpoint()

    rotating = Worker(lambda: rotate(current, check=lambda subject: paused.reach())).start()
    paused.wait_reached()
    merging = Worker(lambda: merge_auth_user(iss, "m_from", "m_to")).start()
    wait_blocked_or_done(merging)
    paused.release()
    _, new_raw = rotating.join()
    assert merging.join().outcome == ("moved" if target_exists else "renamed")

    assert not RefreshToken.objects.filter(membership=membership, revoked=False).exists()
    _rejected(new_raw)
