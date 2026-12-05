"""flow 테넌트 ↔ kit_usage 다리(#714).

kit_usage 의 행은 키트 테넌트(``kit_core.Tenant``)에 붙는다. flow 는 키트 테넌시를 쓰지 않으므로
flow 테넌트마다 slug ``t-<uuid hex>`` 인 키트 테넌트를 처음 쓸 때 만든다. 체험 전체의 하루 비용은
테넌트를 가로지르므로 공용 slug ``flow-try`` 하나에 센다.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager

from sandcorp_kit.core.context import with_tenant
from sandcorp_kit.core.models import Tenant as KitTenant
from sandcorp_kit.core.principal import Principal
from sandcorp_kit.usage.models import (
    UsageBucket,
    UsageCounter,
    UsageLimit,
    UsageMigration,
    UsageReservation,
)

TENANT_PREFIX = "t-"
TRY_SLUG = "flow-try"


def tenant_slug(tenant_id) -> str:
    return TENANT_PREFIX + uuid.UUID(str(tenant_id)).hex


def flow_tenant_id(slug: str) -> uuid.UUID:
    return uuid.UUID(hex=slug.removeprefix(TENANT_PREFIX))


def find_tenant(tenant_id) -> KitTenant | None:
    """읽기 길 — 아직 아무것도 세지 않은 테넌트면 만들지 않고 None."""
    return KitTenant.objects.filter(slug=tenant_slug(tenant_id)).first()


@contextmanager
def _counting_in(slug: str) -> Iterator[Principal]:
    tenant, _ = KitTenant.objects.get_or_create(slug=slug, defaults={"name": slug})
    with with_tenant(tenant):
        yield Principal(iss="flow", sub="usage", kind="system", via="api", tenant_id=tenant.pk)


def in_tenant(tenant_id):
    """flow 테넌트의 키트 문맥에서 세고, 그때 쓸 주체를 준다."""
    return _counting_in(tenant_slug(tenant_id))


def forget_tenant(tenant_id) -> None:
    """지우는 테넌트의 kit_usage 행과 키트 테넌트를 지운다(PROTECT 라 행이 먼저). 체험 하루 비용(``flow-try``)은 남는다."""
    tenant = find_tenant(tenant_id)
    if tenant is None:
        return
    for model in (UsageBucket, UsageCounter, UsageReservation, UsageLimit, UsageMigration):
        model._base_manager.filter(tenant=tenant).delete()
    tenant.delete()


def in_try_pool():
    """체험 전체가 나눠 쓰는 문맥(하루 비용 한도)."""
    return _counting_in(TRY_SLUG)
