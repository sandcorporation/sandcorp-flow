"""kit_usage 에 쌓인 flow 테넌트의 일 버킷 읽기와, 시험에서 한도 규칙 하나의 수치 바꾸기(#714)."""
from django.db.models import F, QuerySet
from sandcorp_kit.usage.models import UsageBucket

from apps.usage.kit import TRY_SLUG, tenant_slug


def buckets(tenant_id) -> QuerySet:
    """flow 테넌트의 일 버킷. ``total_tokens``·``request_count`` 는 사용량 화면과 같은 셈."""
    return _of(tenant_slug(tenant_id))


def try_pool_buckets() -> QuerySet:
    """체험 하루 비용 한도가 세는 공용 버킷."""
    return _of(TRY_SLUG)


def _of(slug: str) -> QuerySet:
    return (
        UsageBucket._base_manager.filter(tenant__slug=slug)
        .annotate(total_tokens=F("input_tokens") + F("output_tokens") + F("cached_tokens"), request_count=F("requests"))
        .order_by("call_type", "model")
    )


def set_limit(settings, key: str, limit: int) -> None:
    """``USAGE["RULES"]`` 의 규칙 하나만 수치를 바꾼다(pytest-django ``settings`` 픽스처)."""
    usage = settings.SANDCORP_KIT["USAGE"]
    assert any(rule["key"] == key for rule in usage["RULES"]), key
    rules = [{**rule, "limit": limit} if rule["key"] == key else rule for rule in usage["RULES"]]
    settings.SANDCORP_KIT = {**settings.SANDCORP_KIT, "USAGE": {**usage, "RULES": rules}}
