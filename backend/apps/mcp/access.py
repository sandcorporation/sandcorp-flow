"""MCP 호출자의 테넌트·역할 판정(#74 결정 1·4·5).

- `caller_memberships(token, issuer)` : 토큰 `(iss, sub)` → User → 활성 멤버십(멤버십·테넌트 모두 활성).
                                        대표(acct 없음)도 같다 — Operator 권한은 MCP에 없다.
- `resolve_membership(memberships, slug)` : `tenant` 인자(slug 또는 tenant id) 해석. 하나면 생략 가능, 없거나 남의 테넌트면 `ToolError`.
- `can_edit(membership)` : 흐름 편집 비트(FLOW_EDIT)가 있나 — `list_tenants`의 표시용.
- `require_tool_permission(membership, permission)` : 도구에 등록된 권한 비트를 `has_permission` 한 곳에서 본다(#208).
"""

from __future__ import annotations

import logging

from asgiref.sync import sync_to_async
from pydantic import BaseModel, Field

from apps.mcp.registry import ToolError
from apps.tenants.members import active_memberships
from apps.tenants.permissions import FLOW_EDIT, has_permission
from apps.tenants.models import Membership, User
from sandcorp_authkit.tokens import AccessToken


logger = logging.getLogger(__name__)


class TenantArgs(BaseModel):
    """테넌트를 다루는 도구 입력의 바탕. 디스패처가 `tenant`를 멤버십으로 푼다."""

    tenant: str | None = Field(
        default=None,
        description="조직 slug 또는 id(list_tenants로 확인; slug 없는 조직은 id로). 소속이 하나면 생략한다.",
    )


async def caller_memberships(token: AccessToken, issuer: str) -> list[Membership]:
    user = await User.objects.filter(iss=issuer, sub=token.sub).afirst()
    if user is None:  # MCP는 사용자를 만들지 않는다 — 처음 보는 sub면 멤버십이 없다
        return []
    return await sync_to_async(active_memberships)(user)


def caller_memberships_sync(token: AccessToken, issuer: str) -> list[Membership]:
    user = User.objects.filter(iss=issuer, sub=token.sub).first()
    return active_memberships(user) if user is not None else []


def membership_or_none_sync(token: AccessToken, issuer: str, tenant: object) -> Membership | None:
    """감사 기록용 — 스코프에서 막힌 호출도 어느 테넌트였는지 남긴다. 못 풀면 None(사유는 묻지 않는다)."""
    try:
        return resolve_membership(caller_memberships_sync(token, issuer), tenant if isinstance(tenant, str) else None)
    except ToolError:
        return None


async def membership_or_none(token: AccessToken, issuer: str, tenant: object) -> Membership | None:
    return await sync_to_async(membership_or_none_sync)(token, issuer, tenant)


def resolve_membership(memberships: list[Membership], slug: str | None) -> Membership:
    if not memberships:
        raise ToolError("no_membership", "이 계정은 활성 멤버십이 있는 Flow 조직이 없습니다.")
    if slug is None:
        if len(memberships) == 1:
            return memberships[0]
        names = ", ".join(m.tenant.slug or f"(slug 없음, id {m.tenant_id})" for m in memberships)
        raise ToolError(
            "tenant_required",
            f"소속 조직이 여럿입니다. tenant 인자로 하나를 고르세요(slug가 없는 조직은 id로): {names}",
        )
    wanted = slug.strip().lower()
    for membership in memberships:  # slug 또는 id(UUID) — 둘 다 내 멤버십 안에서만 찾는다
        if wanted in ((membership.tenant.slug or "").lower(), str(membership.tenant_id).lower()):
            return membership
    # 없는 테넌트와 남의 테넌트를 구분하지 않는다(존재 여부를 흘리지 않음).
    raise ToolError("tenant_not_found", f"'{slug}'는 내가 속한 조직이 아닙니다. list_tenants로 확인하세요.")


def can_edit(membership: Membership) -> bool:
    return has_permission(membership, FLOW_EDIT)  # 판정은 권한 비트 한 곳(HTTP 흐름 API와 같은 규칙)


_ROLE_NAMES = {"admin": "관리자", "member": "팀원"}


def require_tool_permission(membership: Membership, permission: str | None) -> None:
    """비트가 없으면 거부. 지금 Member에게 없는 비트는 모두 Admin 전용(ADMIN_ONLY)이라 코드는 `admin_required`로 둔다
    (#74부터 클라이언트·시험이 읽는 코드). 멤버별 비트 세분화가 오면 이름을 다시 본다."""
    if permission is not None and not has_permission(membership, permission):
        # 어느 권한 비트였는지는 로그에만 — 사람이 읽는 문구에는 역할만 낸다(#566)
        logger.info("mcp tool denied: permission=%s role=%s tenant=%s", permission, membership.role, membership.tenant_id)
        raise ToolError(
            "admin_required",
            f"관리자만 쓸 수 있는 도구입니다. 내 역할: {_ROLE_NAMES.get(membership.role, membership.role)}",
        )
