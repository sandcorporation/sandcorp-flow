"""유예 창(#592)은 로그인한 그 브라우저의 요청에만 열린다(#629, ADR-0013 「갱신(#629)」).

로그인 때 refresh 쿠키와 함께 기기 식별 쿠키를 심는다. 탭 둘은 두 쿠키를 함께 보내 로그인이 유지되고,
refresh 원문만 가진 다른 클라이언트의 유예 안 재사용은 계보를 폐기한다. 실제 DB·HTTP, auth 서버만 대역.
"""

from __future__ import annotations

import pytest
from django.test import Client
from tests.by_app.tenants.test_member_login import login, member_home, new_tenant  # noqa: F401 — 픽스처 재사용
from tests.by_app.tenants.test_operator_login import callback, clock, flow_client, server, signer, start  # noqa: F401 — 픽스처 재사용

from tests.authkit_fakes import MEMBER_SUB
from tests.utils import expire_refresh_grace, make_membership

MEMBER = ("/api/tenant/members/auth/refresh", "member_refresh", "member_client")
OPERATOR = ("/api/operator/auth/refresh", "op_refresh", "op_client")


def _signed_in(kind, server) -> Client:
    client = Client()
    if kind is MEMBER:
        make_membership(new_tenant("Solo Co"), "member", sub=MEMBER_SUB)
        login(client, server)
    else:
        callback(client, server.approve(start(client)))
    return client


def _tab(kind, source: Client, *, client_cookie: bool = True) -> Client:
    """``source`` 가 지금 쥔 쿠키를 복사한 요청자. ``client_cookie=False`` 는 refresh 원문만 가진 다른 클라이언트."""
    _, refresh, binding = kind
    other = Client()
    other.cookies[refresh] = source.cookies[refresh].value
    if client_cookie:
        other.cookies[binding] = source.cookies[binding].value
    return other


def _refresh(kind, client: Client) -> int:
    return client.post(kind[0]).status_code


@pytest.mark.parametrize("kind", [MEMBER, OPERATOR], ids=["member", "operator"])
@pytest.mark.django_db
def test_login_sets_a_client_cookie_next_to_the_refresh_cookie(kind, server):
    client = _signed_in(kind, server)

    binding = client.cookies[kind[2]]

    assert binding.value and binding["httponly"] and binding["samesite"] == "Strict"
    assert binding["path"] == client.cookies[kind[1]]["path"]


@pytest.mark.parametrize("kind", [MEMBER, OPERATOR], ids=["member", "operator"])
@pytest.mark.django_db
def test_two_tabs_of_the_same_browser_both_stay_signed_in(kind, server):
    browser = _signed_in(kind, server)
    second_tab = _tab(kind, browser)  # 첫 탭의 응답이 오기 전에 같은 쿠키로 보낸다

    assert _refresh(kind, browser) == 200
    assert _refresh(kind, second_tab) == 200
    assert _refresh(kind, browser) == 200 and _refresh(kind, second_tab) == 200


@pytest.mark.parametrize("cookie", [None, "someone-else"], ids=["없음", "다른 값"])
@pytest.mark.parametrize("kind", [MEMBER, OPERATOR], ids=["member", "operator"])
@pytest.mark.django_db
def test_reuse_inside_the_grace_from_another_client_revokes_the_family(kind, cookie, server):
    browser = _signed_in(kind, server)
    thief = _tab(kind, browser, client_cookie=False)
    if cookie:
        thief.cookies[kind[2]] = cookie
    assert _refresh(kind, browser) == 200

    assert _refresh(kind, thief) == 401
    assert _refresh(kind, browser) == 401  # 계보 폐기 — 정상 발급된 새 토큰도 죽는다


@pytest.mark.parametrize("cookie", [None, "someone-else"], ids=["없음", "다른 값"])
@pytest.mark.parametrize("kind", [MEMBER, OPERATOR], ids=["member", "operator"])
@pytest.mark.django_db
def test_a_token_taken_over_first_cuts_both_when_the_owner_returns_inside_the_grace(kind, cookie, server):
    """다른 클라이언트가 소비한 토큰은 주인의 브라우저에도 유예가 없다(#657) — 주인과 가져간 쪽 모두 끊긴다."""
    browser = _signed_in(kind, server)
    thief = _tab(kind, browser, client_cookie=False)
    if cookie:
        thief.cookies[kind[2]] = cookie
    assert _refresh(kind, thief) == 200

    assert _refresh(kind, browser) == 401
    assert _refresh(kind, thief) == 401


@pytest.mark.django_db
def test_a_token_taken_over_first_is_detected_when_the_owner_returns(server):
    """다른 클라이언트가 먼저 회전해도 계보는 주인의 브라우저에 묶여 있다 — 주인이 옛 토큰으로 오면 함께 끊긴다."""
    browser = _signed_in(MEMBER, server)
    thief = _tab(MEMBER, browser, client_cookie=False)
    assert _refresh(MEMBER, thief) == 200
    expire_refresh_grace()

    assert _refresh(MEMBER, browser) == 401
    assert _refresh(MEMBER, thief) == 401


@pytest.mark.django_db
def test_the_taken_over_branch_gets_no_grace(server):
    browser = _signed_in(MEMBER, server)
    thief = _tab(MEMBER, browser, client_cookie=False)
    assert _refresh(MEMBER, thief) == 200
    again = _tab(MEMBER, thief, client_cookie=False)
    assert _refresh(MEMBER, thief) == 200

    assert _refresh(MEMBER, again) == 401


@pytest.mark.django_db
def test_the_same_browser_after_the_grace_is_still_revoked(server):
    browser = _signed_in(MEMBER, server)
    old_tab = _tab(MEMBER, browser)
    assert _refresh(MEMBER, browser) == 200
    expire_refresh_grace()

    assert _refresh(MEMBER, old_tab) == 401
    assert _refresh(MEMBER, browser) == 401


@pytest.mark.django_db
def test_logout_clears_the_client_cookie(server):
    browser = _signed_in(MEMBER, server)

    response = browser.post("/api/tenant/members/auth/logout")

    assert response.cookies["member_client"].value == ""


@pytest.mark.django_db
def test_a_family_issued_without_a_client_keeps_the_old_grace_rule():
    """묶기 전(#629)에 발급된 계보는 다른 식별값의 유예 안 재사용도 받는다."""
    from apps.tenants.models import Operator
    from apps.tenants.refresh_tokens import issue_session, rotate

    raw = issue_session(Operator.objects.create(username="unbound-op"))
    _, first = rotate(raw, client="one-browser")

    _, second = rotate(raw, client="other-browser")

    rotate(first, client="one-browser")
    rotate(second, client="other-browser")


@pytest.mark.django_db
def test_a_family_issued_without_a_client_still_ends_at_the_absolute_cap():
    from django.utils import timezone

    from apps.tenants.models import Operator, RefreshToken
    from apps.tenants.refresh_tokens import RefreshRejected, issue_session, rotate

    op = Operator.objects.create(username="unbound-op")
    raw = issue_session(op)
    _, current = rotate(raw)
    RefreshToken.objects.filter(operator=op).update(family_expires_at=timezone.now())

    for token in (raw, current):
        with pytest.raises(RefreshRejected):
            rotate(token, client="other-browser")
