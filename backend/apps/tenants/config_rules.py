"""테넌트 설정 저장 규칙 — HTTP ``PATCH /api/tenant/config/``와 MCP ``update_settings``가 같이 쓴다(#212)."""

from __future__ import annotations

import uuid

from apps.tenants.members import active_admin_user_ids, lock_orgs
from apps.tenants.models import TenantConfig

APPROVAL_NEEDS_SECOND_ADMIN = "승인할 다른 관리자가 없습니다. 관리자를 한 명 더 초대한 뒤에 켤 수 있습니다."
APPROVAL_NEEDS_SECOND_ADMIN_CODE = "approval_needs_second_admin"


def topic_scope_error(config: TenantConfig, enabled: bool | None, description: str | None) -> str | None:
    """주제범위 제어를 켜려면 범위 설명이 있어야 한다(빈 채로 켜면 판정 기준이 없어 fail-open으로 무력화됨, issue 199).

    ``enabled``·``description``은 이번에 바꾸려는 값(None = 안 바꿈 → 저장된 값을 본다). 막아야 하면 사용자에게 보일 문구.
    """
    eff_enabled = enabled if enabled is not None else config.topic_scope_enabled
    eff_description = description if description is not None else config.scope_description
    if eff_enabled and not (eff_description or "").strip():
        return "주제범위 제어를 켜려면 응대 범위 설명을 입력해야 합니다."
    return None


def hours_changes_error(
    timezone: object = None, schedule: object = None, holidays: object = None
) -> str | None:
    """이번에 바꾸려는 상담 시간 칸(None = 안 바꿈)의 형식 검사. 규칙은 ``business_hours.hours_error`` 하나."""
    from apps.tenants.business_hours import hours_error

    return hours_error(
        "" if timezone is None else timezone,
        {} if schedule is None else schedule,
        [] if holidays is None else holidays,
    )


def deploy_approval_error(tenant_id: uuid.UUID, enabled: bool | None) -> str | None:
    """「배포에 관리자 승인 필요」를 새로 켜려면 승인할 다른 활성 관리자가 있어야 한다(#610).

    본인이 올린 요청은 본인이 승인할 수 없다(``self_approval``) — 활성 관리자가 한 명뿐이면 켜는 순간 배포가 막다른 길이 된다.
    ``enabled``는 이번에 바꾸려는 값(None = 안 바꿈). 이미 켜진 것을 그대로 되돌려 보내는 저장(관리 화면의 전체 저장)은 막지 않는다.

    켤 때는 조직 잠금을 잡는다(#627) — 부른 쪽은 같은 ``transaction.atomic`` 안에서 저장해야 관리자 감소와 겹치지 않는다.
    """
    if enabled is not True:
        return None
    lock_orgs([tenant_id])
    if TenantConfig.objects.filter(tenant_id=tenant_id, deploy_requires_approval=True).exists():
        return None
    return APPROVAL_NEEDS_SECOND_ADMIN if len(active_admin_user_ids(tenant_id)) < 2 else None


def deploy_approver_shortage(config: TenantConfig) -> bool:
    """승인 필요가 켜져 있는데 활성 관리자가 두 명이 안 된다(켠 뒤 줄어든 경우, #627) — 요청자 말고 승인할 사람이 없다."""
    return config.deploy_requires_approval and len(active_admin_user_ids(config.tenant_id)) < 2
