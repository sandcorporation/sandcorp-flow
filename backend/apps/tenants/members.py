"""고객(일반 사용자) 멤버십·초대·테넌트 선택 — deep module (#40, ADR-0028 「고객 토큰 검증」).

- `member_user(iss, sub, identity)`      : 일반 사용자 `User(iss, sub)`를 찾거나 만들고 프로필 캐시를 갱신한다.
- `owner_operator(iss, sub, identity)`   : 대표 `User(iss, sub)`와 거기 이은 `Operator`를 찾거나 만든다(#21).
- `owner_member_user(iss, sub, identity)`: 고객 진입으로 온 대표의 기존 `User`(없으면 None, 합친 계정 #350).
- `active_memberships(user)`             : 지금 세션을 열 수 있는 멤버십(멤버십·Tenant 모두 활성).
- `create_invite(tenant, role, by)`      : 초대 링크 발급 → (초대 행, 원문 토큰). 원문은 이때 한 번만 나온다.
- `accept_invite(user, raw)`             : 초대를 써서 멤버십을 만든다. 만료·재사용·폐기·없음은 `InviteRejected`.
- `issue_member_ticket(user)` / `read_member_ticket(raw)`
                                         : 콜백 뒤 「테넌트 선택」·「온보딩」(#41)을 잇는 10분짜리 서명 표.
- `forget_user(iss, sub)`                : sub로 일반 사용자를 잊는다(멤버십·테넌트 세션까지). 탈퇴 웹훅(#55)이 부른다.

이메일은 식별에 쓰지 않는다 — 사용자는 언제나 `(iss, sub)`다.
"""

from __future__ import annotations

import hashlib
import secrets
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import timedelta
from typing import TYPE_CHECKING, Literal

from django.core import signing
from django.db import transaction
from django.utils import timezone

from apps.tenants.models import Membership, Operator, Tenant, TenantInvite, User
from apps.tenants.permissions import AGENTS_MANAGE, has_permission
from apps.tenants.refresh_tokens import revoke_all

if TYPE_CHECKING:
    from sandcorp_authkit.login import IdentityClaims

INVITE_LIFETIME = timedelta(days=7)
TICKET_MAX_AGE_SECONDS = 600
_TICKET_SALT = "flow.member-login.ticket"

InviteRejectReason = Literal["invite_invalid", "invite_revoked", "invite_expired", "invite_used"]


class InviteRejected(Exception):
    def __init__(self, reason: InviteRejectReason) -> None:
        super().__init__(reason)
        self.reason: InviteRejectReason = reason


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def member_user(iss: str, sub: str, identity: IdentityClaims | None = None) -> User:
    with transaction.atomic():
        user, _ = User.objects.get_or_create(iss=iss, sub=sub, defaults={"acct": User.Acct.MEMBER})
        if identity is not None:
            user.name = identity.get("name")
            user.email = identity.get("email")
            user.email_verified = identity.get("email_verified")
            user.save(update_fields=["name", "email", "email_verified", "updated_at"])
    return user


LoginThen = Literal["try_claim"]
"""고객 로그인 뒤 이어서 할 일 — ``try_claim``: 체험 사본 옮기기(#42). 콜백이 표(ticket)를 주고 옮기기 화면으로 보낸다."""


@dataclass(frozen=True)
class MemberLogin:
    """검증을 통과한 일반 사용자. `invite`는 초대 링크로 시작한 로그인의 원문 토큰."""

    user: User
    invite: str | None
    then: LoginThen | None = None


def owner_member_user(iss: str, sub: str, identity: IdentityClaims | None = None) -> User | None:
    """고객 진입으로 들어온 대표(#350). 이미 있는 대표 `User`만 돌려준다(새로 만들지 않는다), 없으면 None.

    합치기(`user.merged`)로 회원 계정의 멤버십을 받은 대표가 소셜 세션(admin 없음)으로 테넌트에 들어오는 길이다.
    """
    with transaction.atomic():
        user = User.objects.filter(iss=iss, sub=sub, acct=User.Acct.OWNER).first()
        if user is not None and identity is not None:
            user.name = identity.get("name")
            user.email = identity.get("email")
            user.email_verified = identity.get("email_verified")
            user.save(update_fields=["name", "email", "email_verified", "updated_at"])
    return user


def owner_operator(iss: str, sub: str, identity: IdentityClaims | None = None) -> Operator:
    """대표 `User(iss, sub)`를 찾거나 만들고(프로필 캐시 갱신), 거기 이은 Operator를 돌려준다."""
    with transaction.atomic():
        user, _ = User.objects.get_or_create(
            iss=iss, sub=sub, defaults={"acct": User.Acct.OWNER}
        )
        if identity is not None:
            user.name = identity.get("name")
            user.email = identity.get("email")
            user.email_verified = identity.get("email_verified")
            user.save(update_fields=["name", "email", "email_verified", "updated_at"])
        operator = Operator.objects.filter(user=user).first()
        if operator is None:
            operator, op_created = Operator.objects.get_or_create(username=sub)
            fields = ["user"]  # 행 전체를 덮어쓰지 않는다(#534) — 바꾼 열만 저장한다.
            if op_created:
                operator.set_unusable_password()
                fields.append("password")
            operator.user = user
            operator.save(update_fields=fields)
    return operator


def active_memberships(user: User) -> list[Membership]:
    from apps.tenants.try_tenant import HIDDEN_KINDS

    return list(
        Membership.objects.select_related("tenant", "user")
        .filter(user=user, is_active=True, tenant__is_active=True)
        .exclude(tenant__kind__in=HIDDEN_KINDS)  # 체험·도서관 테넌트는 고를 수 없다(#134)
        .order_by("created_at")
    )


def has_suspended_membership(user: User) -> bool:
    """활성 멤버십이 정지된 조직에 걸려 있는가(#527). 체험·도서관 조직은 사람이 고르는 조직이 아니라 세지 않는다."""
    from apps.tenants.try_tenant import HIDDEN_KINDS

    return (
        Membership.objects.filter(user=user, is_active=True, tenant__is_active=False)
        .exclude(tenant__kind__in=HIDDEN_KINDS)
        .exists()
    )


def create_invite(
    tenant: Tenant, role: str, created_by: Membership | None = None
) -> tuple[TenantInvite, str]:
    if role not in (Membership.ROLE_ADMIN, Membership.ROLE_MEMBER):
        raise ValueError(f"알 수 없는 역할: {role!r}")
    raw = secrets.token_urlsafe(32)  # 256비트 — 추측 불가
    invite = TenantInvite.objects.create(
        tenant=tenant,
        role=role,
        token_hash=_hash(raw),
        created_by=created_by,
        expires_at=timezone.now() + INVITE_LIFETIME,
    )
    return invite, raw


def pending_invites(tenant: Tenant) -> list[TenantInvite]:
    """아직 쓸 수 있는 초대(안 쓰고, 안 폐기하고, 안 만료)."""
    return list(
        TenantInvite.objects.filter(
            tenant=tenant, used_at__isnull=True, revoked=False, expires_at__gt=timezone.now()
        ).order_by("-created_at")
    )


def accept_invite(user: User, raw: str) -> Membership:
    """초대 1회 사용. 이미 활성 멤버면 그대로 두고(역할을 바꾸지 않는다), 비활성 멤버면 초대 역할로 되살린다."""
    with transaction.atomic():
        invite = (
            TenantInvite.objects.select_for_update()
            .select_related("tenant")
            .filter(token_hash=_hash(raw))
            .first()
        )
        if invite is None or not invite.tenant.is_active:
            raise InviteRejected("invite_invalid")
        if invite.revoked:
            raise InviteRejected("invite_revoked")
        if invite.used_at is not None:
            raise InviteRejected("invite_used")
        if timezone.now() >= invite.expires_at:
            raise InviteRejected("invite_expired")
        membership, created = Membership.objects.get_or_create(
            user=user, tenant=invite.tenant, defaults={"role": invite.role}
        )
        if not created and not membership.is_active:
            membership.is_active = True
            membership.role = invite.role
            membership.save(update_fields=["is_active", "role"])
        invite.used_at = timezone.now()
        invite.used_by = user
        invite.save(update_fields=["used_at", "used_by"])
    return membership


def issue_member_ticket(user: User, *, claim: bool = False) -> str:
    """콜백 뒤 표. ``claim=True`` 는 「이 흐름으로 가입」(체험 흐름 옮기기) 로그인에서 받은 표다 — 새 조직을 시드 없이 만든다(#494)."""
    payload: dict[str, object] = {"u": str(user.id)}
    if claim:
        payload["c"] = 1
    return signing.dumps(payload, salt=_TICKET_SALT)


def _ticket_payload(raw: str | None) -> dict | None:
    if not raw:
        return None
    try:
        payload = signing.loads(raw, salt=_TICKET_SALT, max_age=TICKET_MAX_AGE_SECONDS)
    except signing.BadSignature:  # 만료(SignatureExpired)도 여기로 온다
        return None
    return payload if isinstance(payload, dict) else None


def member_ticket_is_for_claim(raw: str | None) -> bool:
    """이 표가 체험 흐름 옮기기 로그인에서 나왔는가(#494). 서명된 표라 위조할 수 없다."""
    payload = _ticket_payload(raw)
    return bool(payload and payload.get("c") == 1)


def read_member_ticket(raw: str | None) -> User | None:
    payload = _ticket_payload(raw)
    if payload is None:
        return None
    user_id = payload.get("u")
    if not isinstance(user_id, str):
        return None
    # 대표도 받는다 — 합쳐진 회원 계정의 멤버십으로 고객 진입을 한다(#350).
    return User.objects.filter(id=user_id).first()


def forget_user(iss: str, sub: str) -> bool:
    """일반 사용자를 지운다 — 멤버십·테넌트 세션(Refresh Family)은 CASCADE, 상담 기록의 담당자는 비운다.

    대표(`acct="owner"`)는 지우지 않는다(Operator가 함께 사라진다). 지운 게 있으면 True.
    마지막 Admin이 떠난 Tenant는 TENANT_KEY로 Admin 초대 링크를 다시 발급해 복구한다(ADR-0025 D).
    """
    from apps.tenants.trial_history import remember_withdrawal

    with transaction.atomic():
        users = list(User.objects.select_for_update().filter(iss=iss, sub=sub, acct=User.Acct.MEMBER))
        lock_orgs(Membership.objects.filter(user__in=users).values_list("tenant_id", flat=True))
        for user in users:
            remember_withdrawal(user)  # 무료 대화를 받은 계정이면 이메일 해시를 이력으로 남긴다(#600)
        deleted, _ = User.objects.filter(pk__in=[u.pk for u in users]).delete()
    return deleted > 0


def member_label(user: User, viewer: Membership | Tenant | None) -> str:
    """``viewer`` 에게 보이는 이름 — 이름 → 이메일 → 「계정 …sub 끝 6자리」(팀원 화면 ``AgentsTab`` 과 같은 규칙, #460).

    이메일은 팀원 목록과 같이 팀원 관리 권한이 있는 사람과 본인에게만 보인다(#593·#626). 나머지와 보는 사람이 없는 응답은 계정 꼬리표.
    """
    own = isinstance(viewer, Membership) and viewer.user_id == user.pk
    email = user.email if own or has_permission(viewer, AGENTS_MANAGE) else None
    return user.name or email or f"계정 …{user.sub[-6:]}"


class MemberRuleError(Exception):
    """멤버 관리 규칙 위반. `status`는 HTTP 핸들러가 그대로 쓰는 코드(400 잘못된 값·409 충돌)."""

    def __init__(self, code: str, message: str, status: int) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def is_last_active_admin(member: Membership) -> bool:
    """이 멤버가 조직의 마지막 활성 Admin인지 — 비활성화·강등 차단용(lockout 방지, ADR-0025 D)."""
    if member.role != Membership.ROLE_ADMIN or not member.is_active:
        return False
    return not Membership.objects.filter(
        tenant_id=member.tenant_id, role=Membership.ROLE_ADMIN, is_active=True
    ).exclude(id=member.id).exists()


def check_deactivate(member: Membership) -> None:
    if is_last_active_admin(member):
        raise MemberRuleError("last_admin", "마지막 관리자는 비활성화할 수 없습니다.", 409)


def check_role_change(member: Membership, role: str) -> None:
    if role not in (Membership.ROLE_ADMIN, Membership.ROLE_MEMBER):
        raise MemberRuleError("invalid_role", "유효하지 않은 역할입니다.", 400)
    if role == Membership.ROLE_MEMBER and is_last_active_admin(member):
        raise MemberRuleError("last_admin", "마지막 관리자는 팀원으로 바꿀 수 없습니다.", 409)


def lock_orgs(tenant_ids: Iterable[uuid.UUID]) -> None:
    """활성 관리자 수를 보거나 줄이는 일을 조직마다 한 줄로 세운다(#457·#627) — ``transaction.atomic`` 안에서 부른다.

    「마지막 Admin」 검사, 「배포에 승인 필요」 켜기, 강등·비활성화·탈퇴·계정 합치기가 같은 잠금을 쓴다. 잠금을 기다리던
    쪽은 앞 쪽이 끝난 뒤의 행으로 판정한다. 하위 행 삽입은 막지 않고(NO KEY UPDATE), 여러 조직은 id 순으로 잠근다.
    """
    list(Tenant.objects.select_for_update(no_key=True).filter(id__in=list(tenant_ids)).order_by("id").values_list("id", flat=True))


def active_admin_user_ids(tenant_id: uuid.UUID) -> frozenset[uuid.UUID]:
    """지금 승인·관리를 할 수 있는 사람들(활성 Admin 멤버십의 User id)."""
    admins = Membership.objects.filter(tenant_id=tenant_id, role=Membership.ROLE_ADMIN, is_active=True)
    return frozenset(admins.values_list("user_id", flat=True))


def _lock_member(member: Membership) -> None:
    """이 멤버의 조직을 잠그고 멤버를 다시 읽는다 — 검사와 쓰기를 이 잠금 안에서 한다."""
    lock_orgs([member.tenant_id])
    member.refresh_from_db(fields=["role", "is_active"])


def deactivate_member(member: Membership) -> None:
    """멤버를 비활성화하고 열린 테넌트 세션(refresh)을 닫는다. 액세스 토큰·MCP는 요청마다 `is_active`를 본다."""
    with transaction.atomic():
        _lock_member(member)
        check_deactivate(member)
        member.is_active = False
        member.save(update_fields=["is_active"])
        revoke_all(member)


def change_member_role(member: Membership, role: str) -> None:
    with transaction.atomic():
        _lock_member(member)
        check_role_change(member, role)
        member.role = role
        member.save(update_fields=["role"])


def revoke_invite(invite: TenantInvite) -> None:
    invite.revoked = True
    invite.save(update_fields=["revoked"])
