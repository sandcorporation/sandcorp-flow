"""Refresh 쿠키 plumbing (ADR-0013).

set/clear가 동일한 name·path를 쓰도록 한 곳에 모은다. 경로는 각 subject의 auth
서브트리로 한정 → refresh·logout 엔드포인트에만 쿠키가 전송되어 노출면을 최소화한다.

로그인(`start_session`)은 refresh 쿠키 곁에 기기 식별 쿠키를 같은 속성으로 심는다. 회전의 유예 창은 이 값이 같은
요청에만 열린다(#629). 회전은 이 쿠키를 다시 심지 않는다 — 가져간 토큰으로 회전한 쪽에 값을 주지 않는다.
"""
import secrets

from django.conf import settings

from apps.tenants.models import Membership, Operator
from apps.tenants.refresh_tokens import REFRESH_ABSOLUTE_LIFETIME, issue_session

OPERATOR = "operator"
MEMBER = "member"

# (refresh 쿠키 이름, 기기 식별 쿠키 이름, 경로)
_COOKIE = {
    OPERATOR: ("op_refresh", "op_client", "/api/operator/auth"),
    MEMBER: ("member_refresh", "member_client", "/api/tenant/members/auth"),
}


def _kind(subject) -> str:
    if isinstance(subject, Operator):
        return OPERATOR
    if isinstance(subject, Membership):
        return MEMBER
    raise TypeError(f"지원하지 않는 subject 타입: {type(subject)!r}")


def cookie_name(kind: str) -> str:
    return _COOKIE[kind][0]


def client_of(request, kind: str) -> str:
    """요청이 보낸 기기 식별값(없으면 빈 문자열) — ``rotate(client=…)`` 에 넘긴다."""
    return request.COOKIES.get(_COOKIE[kind][1], "")


def _set(response, name: str, value: str, path: str) -> None:
    response.set_cookie(
        name,
        value,
        max_age=int(REFRESH_ABSOLUTE_LIFETIME.total_seconds()),
        httponly=True,
        secure=not settings.DEBUG,  # dev(http localhost)에선 False, prod(https)에선 True
        samesite="Strict",
        path=path,
    )


def set_refresh_cookie(response, subject, raw: str) -> None:
    name, _, path = _COOKIE[_kind(subject)]
    _set(response, name, raw, path)


def start_session(response, subject) -> None:
    """로그인 — 새 Session Family를 이 브라우저의 기기 식별값에 묶어 두 쿠키를 심는다."""
    _, client_name, path = _COOKIE[_kind(subject)]
    client = secrets.token_urlsafe(16)
    set_refresh_cookie(response, subject, issue_session(subject, client))
    _set(response, client_name, client, path)


def clear_refresh_cookie(response, kind: str) -> None:
    name, client_name, path = _COOKIE[kind]
    response.delete_cookie(name, path=path)
    response.delete_cookie(client_name, path=path)
