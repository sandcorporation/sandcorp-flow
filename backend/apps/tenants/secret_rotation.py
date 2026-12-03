"""테넌트 비밀 암호화 키 회전(#439, F11) — 모든 암호문 행을 쓰기 키로 다시 암호화한다.

대상: `TenantConfig.llm_api_key`·`embed_api_key`·`ocr_api_key`, `TenantSecret.ciphertext`. 빈 칸은 건드리지 않는다.
- **복호화 실패가 하나라도 있으면 아무것도 쓰지 않는다**(재암호화는 되돌리기 어렵다). dry-run 도 같은 보고를 한다.
- 쓸 때는 `queryset.update`라 `updated_at`을 건드리지 않고, 읽은 암호문과 같은 행만 바꾼다(그 사이 사용자가 바꾼 행은 건너뛰고 다시 돌리면 된다).
- 두 번 돌려도 안전하다: 이미 쓰기 키로 봉인된 행은 건너뛴다.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from django.db import transaction

from apps.tenants import crypto

CONFIG_FIELDS = ("llm_api_key", "embed_api_key", "ocr_api_key")


@dataclass
class RotationReport:
    scanned: int = 0
    current: int = 0  # 이미 쓰기 키 — 건너뜀
    to_rotate: int = 0
    rotated: int = 0
    skipped_changed: int = 0  # 읽은 뒤 다른 곳에서 바뀐 행
    failed: list[str] = field(default_factory=list)  # 「표.열#id」 — 암호문·평문은 담지 않는다


def _rows():
    from apps.tenants.models import TenantConfig, TenantSecret

    for pk, *values in TenantConfig.objects.values_list("pk", *CONFIG_FIELDS).iterator():
        for name, value in zip(CONFIG_FIELDS, values):
            if value:
                yield TenantConfig, name, pk, value
    for pk, value in TenantSecret.objects.values_list("pk", "ciphertext").iterator():
        if value:
            yield TenantSecret, "ciphertext", pk, value


def rotate_all(*, dry_run: bool = False) -> RotationReport:
    report = RotationReport()
    work: list[tuple[type, str, object, str, str]] = []
    for model, column, pk, value in _rows():
        report.scanned += 1
        label = f"{model._meta.db_table}.{column}#{pk}"
        try:
            if crypto.write_key_decrypts(value):
                report.current += 1
                continue
            work.append((model, column, pk, value, crypto.rewrap_secret(value)))
        except crypto.InvalidToken:
            report.failed.append(label)
    report.to_rotate = len(work)
    if report.failed or dry_run:
        return report
    with transaction.atomic():
        for model, column, pk, old, new in work:
            if model._default_manager.filter(pk=pk, **{column: old}).update(**{column: new}):
                report.rotated += 1
            else:
                report.skipped_changed += 1
    return report
