"""#714 — usage.0004: TokenUsage 일 버킷을 kit_usage 로 복사하고, 되돌리면 복사한 버킷만 지운다."""
import datetime as dt
import uuid
from decimal import Decimal

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from apps.usage.models import TokenUsage
from apps.usage.recording import record_usage
from tests.usage_rows import buckets

BEFORE = [("usage", "0003_unpriced_requests")]
AFTER = [("usage", "0004_copy_token_usage_to_kit")]


def _migrate(targets) -> None:
    MigrationExecutor(connection).migrate(targets)


@pytest.mark.django_db(transaction=True)
def test_copy_runs_forward_and_back():
    tid, day = uuid.uuid4(), dt.date(2026, 11, 1)
    _migrate(BEFORE)
    try:
        TokenUsage.objects.create(
            tenant_id=tid, call_type="chat", model="gpt-4o-mini-2024-07-18", date=day, input_tokens=1000,
            output_tokens=200, total_tokens=1200, request_count=3, cost_usd=Decimal("0.000270"))
        TokenUsage.objects.create(
            tenant_id=tid, call_type="chat", model="mystery", date=day, input_tokens=5, total_tokens=5,
            request_count=1, unpriced_requests=1)

        _migrate(AFTER)

        copied = [(r.date, r.model, r.input_tokens, r.output_tokens, r.request_count, r.cost_usd,
                   r.unpriced_requests, r.source) for r in buckets(tid)]
        assert copied == [
            (day, "gpt-4o-mini-2024-07-18", 1000, 200, 3, Decimal("0.000270"), 0, "import"),
            (day, "mystery", 5, 0, 1, Decimal("0"), 1, "import"),
        ]
        assert TokenUsage.objects.count() == 2  # 옛 행은 남는다

        record_usage(tid, "ocr", "gpt-4o-mini", input_tokens=1)  # 적용 뒤의 새 기록
        _migrate(BEFORE)

        assert [r.call_type for r in buckets(tid)] == ["ocr"]
        assert TokenUsage.objects.count() == 2
    finally:
        _migrate(AFTER)
