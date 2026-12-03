"""Refresh Token Service — Session Family 발급·회전·폐기 (ADR-0013, issue 97).

deep module: 해시·family 추적·회전·재사용 감지·절대 캡·폐기를 작은 인터페이스 뒤에 둔다.
- issue_session(subject, client) -> raw_refresh : 새 Family 시작(최초 로그인). `client`는 그 브라우저의 기기 식별값
- rotate(raw_refresh, client) -> (subject, raw) : 회전. 재사용/만료/폐기/미존재 시 RefreshRejected
- revoke_family(family_id)                     : 한 기기 세션 폐기
- revoke_all(subject)                          : 주체의 전 기기 세션 폐기
- revoke_memberships(memberships)              : 여러 멤버십의 전 기기 세션 폐기(계정 합치기)

폐기는 모두 `_revoke` 를 거친다 — 다른 모듈에서 `RefreshToken` 을 직접 `update(revoked=True)` 하지 않는다(회전의 새 토큰이 남는다, #569).
"""
import hashlib
import secrets
import uuid
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from apps.tenants.models import Membership, Operator, RefreshToken

REFRESH_ABSOLUTE_LIFETIME = timedelta(days=14)
# 소비된 토큰이 이 시간 안에 다시 오면 도난이 아니라 겹친 정상 요청(탭 둘 동시 새로고침)으로 본다(#592).
REUSE_GRACE = timedelta(seconds=10)


class RefreshRejected(Exception):
    """refresh 토큰이 미존재·만료·폐기·재사용되어 거부됨."""


class SubjectRefused(Exception):
    """토큰은 멀쩡하나 주체(조직·멤버십)가 막혀 있어 회전하지 않는다. 토큰은 소비되지 않는다(#527)."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _subject_kwargs(subject):
    if isinstance(subject, Operator):
        return {"operator": subject}
    if isinstance(subject, Membership):
        return {"membership": subject}
    raise TypeError(f"지원하지 않는 subject 타입: {type(subject)!r}")


def _issue_in_family(subject_kwargs, family_id, family_expires_at, client_hash: str) -> str:
    raw = secrets.token_urlsafe(32)
    RefreshToken.objects.create(
        family_id=family_id,
        token_hash=_hash(raw),
        family_expires_at=family_expires_at,
        client_hash=client_hash,
        **subject_kwargs,
    )
    return raw


def _client_hash(client: str) -> str:
    return _hash(client) if client else ""


def issue_session(subject, client: str = "") -> str:
    return _issue_in_family(
        _subject_kwargs(subject),
        family_id=uuid.uuid4(),
        family_expires_at=timezone.now() + REFRESH_ABSOLUTE_LIFETIME,
        client_hash=_client_hash(client),
    )


def _same_client(row: RefreshToken, client: str) -> bool:
    """처음 소비한 요청과 지금 요청이 모두 계보의 기기여야 한다 — 다른 쪽이 먼저 회전한 토큰은 주인에게도 유예가 없다(#657).

    묶기 전에 발급된 계보(빈 값)는 절대 캡(14일)이 지날 때까지 옛 규칙대로다.
    """
    return not row.client_hash or all(
        secrets.compare_digest(row.client_hash, h) for h in (row.used_by_client, _client_hash(client))
    )


def rotate(raw: str, *, client: str = "", check=None):
    """회전. `check(subject) -> 거절 code | None` 을 주면 토큰을 소비하기 **전에** 주체 상태를 본다.

    거절이면 토큰을 `used` 로 만들지 않고 SubjectRefused(code) 를 던진다 — 정지 조직에서 새로고침을
    되풀이해도 「재사용(도난 정황)」으로 family 가 폐기되지 않고 같은 사유가 계속 나온다.

    검사·소비·발급은 토큰 행을 잠근 한 트랜잭션이다(#569) — 같은 토큰의 겹친 요청은 앞 것이 끝난 뒤 「이미 씀」을 읽는다.
    이미 쓴 토큰이 유예(`REUSE_GRACE`) 안에 다시 왔고 처음 소비한 요청과 이번 요청이 모두 **계보의 기기 식별값**(`client`)이면
    겹친 정상 요청(탭 둘)이므로 계보를 지키고 같은 계보에 새 토큰을 하나 더 발급한다(#592·#629·#657). 유예 밖 재사용과 어느
    한쪽이 다른 클라이언트인 재사용은 도난 정황이다.
    """
    with transaction.atomic():
        row = (RefreshToken.objects.select_related("operator", "membership__tenant")
               .select_for_update(of=("self",)).filter(token_hash=_hash(raw)).first())
        if row is None or row.revoked:
            raise RefreshRejected()
        if not row.used:
            return _consume_and_issue(row, check, consumed_by=_client_hash(client))
        if row.used_at is not None and timezone.now() - row.used_at <= REUSE_GRACE and _same_client(row, client):
            return _consume_and_issue(row, check)
    # 이미 회전된 토큰이 다시 왔다 = 도난 정황 → family 전체 폐기. 위 트랜잭션 밖에서 한다(폐기가 예외에 되돌려지지 않고,
    # 이 행 잠금을 쥔 채 family 를 잠가 다른 재사용 요청과 맞물리지 않게).
    revoke_family(row.family_id)
    raise RefreshRejected()


def _consume_and_issue(row: RefreshToken, check, *, consumed_by: str | None = None):
    """``consumed_by`` 를 주면 이 요청이 토큰을 소비한다. 유예 재발급(None)은 처음 소비 기록을 남겨 둔다."""
    if timezone.now() > row.family_expires_at:
        # 절대 14일 캡 경과 — 회전이 이 시계를 밀지 않으므로 탈취자도 여기서 멈춘다
        raise RefreshRejected()
    subject = row.operator or row.membership
    if check is not None and (code := check(subject)):
        raise SubjectRefused(code)
    if consumed_by is not None:
        row.used = True
        row.used_at = timezone.now()
        row.used_by_client = consumed_by
        row.save(update_fields=["used", "used_at", "used_by_client"])
    subject_kwargs = {"operator": row.operator} if row.operator_id else {"membership": row.membership}
    new_raw = _issue_in_family(subject_kwargs, row.family_id, row.family_expires_at, row.client_hash)
    return subject, new_raw


def _revoke(**which) -> None:
    """살아 있는 행을 먼저 잠근 뒤 **다시 읽어** 폐기한다 — 회전이 도는 중이면 끝나길 기다려 그 새 토큰까지 지운다(#569).
    잠그는 순서는 pk 로 고정한다(폐기끼리 맞물리지 않게).
    """
    live = RefreshToken.objects.filter(revoked=False, **which)
    with transaction.atomic():
        list(live.select_for_update().order_by("pk").values_list("pk", flat=True))
        live.update(revoked=True)


def revoke_family(family_id) -> None:
    _revoke(family_id=family_id)


def revoke_all(subject) -> None:
    _revoke(**_subject_kwargs(subject))


def revoke_memberships(memberships) -> None:
    _revoke(membership__in=memberships)


def revoke_session(raw: str) -> None:
    """주어진 refresh 원문이 속한 Family(=이 기기 세션)를 폐기한다. 미존재면 무시."""
    row = RefreshToken.objects.filter(token_hash=_hash(raw)).first()
    if row:
        revoke_family(row.family_id)


def prune_refresh_tokens() -> int:
    """만료(절대 캡 경과)·폐기 RefreshToken row를 삭제하고 삭제 건수를 반환한다.

    동시 Family 수 상한이 없으므로 이 정리가 유일한 GC 경로(주기 작업으로 호출).
    """
    from django.db.models import Q

    qs = RefreshToken.objects.filter(
        Q(revoked=True) | Q(family_expires_at__lt=timezone.now())
    )
    deleted, _ = qs.delete()
    return deleted
