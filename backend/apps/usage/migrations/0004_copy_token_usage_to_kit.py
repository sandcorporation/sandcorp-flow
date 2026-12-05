"""TokenUsage 일 버킷을 kit_usage 일 버킷으로 **복사**한다(#714).

옮기는 규칙:
- flow 테넌트 id 마다 키트 테넌트 slug ``t-<uuid hex>`` 를 만든다(``apps.usage.kit`` 과 같은 규칙, 이 시점 것을 옮겨 둔다).
- 행 하나 → 버킷 하나: date·call_type·model·input/output 토큰·cost_usd·unpriced_requests 그대로,
  request_count → requests, subject 없음, cached 0, source="import"(``kit_usage recompute`` 는 건너뛴다).
- 모델 이름이 빈 행은 ``unknown``(같은 키가 되면 더한다).
- 같은 키의 버킷이 이미 있으면 건드리지 않는다(다시 적용할 때 두 번 세지 않게).
- TokenUsage 행은 지우지 않는다(읽지도 쓰지도 않는 보존본 — 롤백하면 옛 코드가 그대로 쓴다).

되돌리기: source="import" 버킷을 지운다. 적용 뒤 같은 날·같은 키에 더해진 새 기록도 그 버킷과 함께 지워진다.
"""
import uuid

from django.db import migrations

_COLUMNS = ("requests", "input_tokens", "output_tokens", "cost_usd", "unpriced_requests")


def _slug(tenant_id) -> str:
    return "t-" + uuid.UUID(str(tenant_id)).hex


def copy_rows(apps, schema_editor):
    TokenUsage = apps.get_model("usage", "TokenUsage")
    KitTenant = apps.get_model("kit_core", "Tenant")
    Bucket = apps.get_model("kit_usage", "UsageBucket")

    rows = 0
    buckets: dict[tuple, dict] = {}
    for row in TokenUsage.objects.order_by("id").iterator():
        rows += 1
        key = (row.tenant_id, row.date, row.call_type, row.model or "unknown")
        values = buckets.setdefault(key, dict.fromkeys(_COLUMNS, 0))
        values["requests"] += row.request_count
        values["input_tokens"] += row.input_tokens
        values["output_tokens"] += row.output_tokens
        values["cost_usd"] += row.cost_usd
        values["unpriced_requests"] += row.unpriced_requests
    if not rows:
        return

    tenants = {}
    created = 0
    for (tenant_id, date, call_type, model), values in buckets.items():
        if tenant_id not in tenants:
            slug = _slug(tenant_id)
            tenants[tenant_id], _ = KitTenant.objects.get_or_create(slug=slug, defaults={"name": slug})
        _, is_new = Bucket._base_manager.get_or_create(
            tenant=tenants[tenant_id], date=date, subject="", call_type=call_type, model=model,
            defaults={**values, "source": "import"},
        )
        created += is_new
    print(f"\n  token_usage {rows}행 → kit_usage 버킷 {created}개(이미 있어 건너뜀 {len(buckets) - created}개)")


def delete_copied(apps, schema_editor):
    apps.get_model("kit_usage", "UsageBucket")._base_manager.filter(source="import").delete()


class Migration(migrations.Migration):

    dependencies = [
        ("usage", "0003_unpriced_requests"),
        ("kit_usage", "0001_initial"),
    ]

    operations = [migrations.RunPython(copy_rows, delete_copied)]
